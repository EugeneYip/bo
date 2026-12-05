import * as THREE from 'three';

// Global shader patches installed by the atmosphere system BEFORE any material compiles.
// They apply automatically to every built-in material (Standard/Physical/Lambert/Phong/Basic/...)
// and to custom ShaderMaterials that include the standard fog / shadow chunks, so other agents
// get aerial perspective and far shadows for free.
//
// 1. Fog: exponential height fog with aerial perspective. The fog colour (scene.fog.color) is the
//    sky horizon away from the sun; looking toward the sun adds a warm Mie in-scatter tint.
//    Extra uniforms are shared plain objects (UniformsUtils.clone keeps plain objects by
//    reference), so every material sees updates without per-material work.
// 2. Shadows: the sun is a three SunLight (2 cascades, crisp near the camera). A second,
//    zero-intensity DirectionalLight owned by the sky renders a coarse "far" shadow map that is
//    blended in beyond the cascades so distant buildings still cast shadows.
//    => Other agents must NOT add shadow-casting DirectionalLights (use ctx.sky.sun).

export const FOG_UNIFORMS = {
  // x: height falloff (1/m), y: reference height (m), z: sun in-scatter strength, w: max opacity
  wfbFogParams: { x: 1 / 90, y: 0, z: 1, w: 1 },
  wfbFogSunDir: { x: 0, y: 1, z: 0 },
  wfbFogSunColor: { x: 0, y: 0, z: 0 },
};

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying vec3 vFogOffset;
#endif
`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
	// world-space camera -> vertex vector (works with instancing, batching and skinning)
	vFogOffset = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
#endif
`;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying vec3 vFogOffset;
	uniform vec4 wfbFogParams;
	uniform vec3 wfbFogSunDir;
	uniform vec3 wfbFogSunColor;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	{
		float fogDist = length( vFogOffset );
		vec3 fogRd = vFogOffset / max( fogDist, 1e-4 );
		#ifdef FOG_EXP2
			float fogB = wfbFogParams.x;
			float fogOd;
			// aerial perspective ramps in with distance: crisp street level, haze beyond ~400 m
			fogDist = fogDist * fogDist / ( fogDist + 320.0 );
			if ( fogB > 0.0 ) {
				float fogH0 = max( cameraPosition.y - wfbFogParams.y, -30.0 );
				float fogK = fogB * fogRd.y * fogDist;
				float fogInt = abs( fogK ) > 1e-3 ? ( 1.0 - exp( - fogK ) ) / fogK : 1.0 - 0.5 * fogK;
				fogOd = fogDensity * exp( - fogB * fogH0 ) * fogDist * fogInt;
			} else {
				fogOd = fogDensity * fogDist;
			}
			float fogFactor = 1.0 - exp( - fogOd );
		#else
			float fogFactor = smoothstep( fogNear, fogFar, fogDist );
		#endif
		float fogMu = max( dot( fogRd, wfbFogSunDir ), 0.0 );
		float fogSun = ( pow( fogMu, 4.0 ) * 0.75 + pow( fogMu, 32.0 ) * 1.2 ) * wfbFogParams.z;
		vec3 fogCol = fogColor + wfbFogSunColor * fogSun;
		fogFactor *= ( wfbFogParams.w > 0.0 ? wfbFogParams.w : 1.0 );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
	}
#endif
`;

const FAR_SHADOW_FN = /* glsl */ `
	#if NUM_SUN_LIGHT_SHADOWS > 0
		float getSunShadow(
			#if defined( SHADOWMAP_TYPE_PCF )
				sampler2DShadow shadowMap,
			#else
				sampler2D shadowMap,
			#endif
			SunLightShadow sunLightShadow,
			int shadowIndex
		) {
			float s = getSunShadowCSM( shadowMap, sunLightShadow, shadowIndex );
			#if NUM_DIR_LIGHT_SHADOWS > 0
				float viewDepth = vSunShadowWorldPosition.w;
				float cascadeEnd = sunShadowCascade[ shadowIndex * SUN_LIGHT_CASCADES + SUN_LIGHT_CASCADES - 1 ].y;
				float farW = smoothstep( cascadeEnd * 0.8, cascadeEnd, viewDepth );
				if ( farW > 0.0 ) {
					float sf = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
					s = mix( s, sf, farW );
				}
			#endif
			return s;
		}
	#endif
`;

let installed = false;

export function installShaderChunks() {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = FOG_PARS_VERTEX;
  C.fog_vertex = FOG_VERTEX;
  C.fog_pars_fragment = FOG_PARS_FRAGMENT;
  C.fog_fragment = FOG_FRAGMENT;

  // far shadow blend: rename the CSM lookup and wrap it
  let sp = C.shadowmap_pars_fragment;
  if (sp.includes('float getSunShadow(')) {
    sp = sp.replace('float getSunShadow(', 'float getSunShadowCSM(');
    // per-cascade bias: outer cascades have larger texels, so scale normal/depth bias with the
    // cascade index (kills acne on pilasters, domes and other surfaces grazing the sun)
    sp = sp
      .replace(
        'sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition',
        'sunShadowMatrix[ cascadeOffset + i ] * vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias * ( 1.0 + float( i ) * 1.6 ), 1.0 )',
      )
      .replace('sunLightShadow.shadowBias,\n\t\t\t\t\t\tsunLightShadow.shadowRadius', 'sunLightShadow.shadowBias * ( 1.0 + float( i ) ),\n\t\t\t\t\t\tsunLightShadow.shadowRadius');
    // append before the final #endif of the USE_SHADOWMAP block
    const idx = sp.lastIndexOf('#endif');
    sp = sp.slice(0, idx) + FAR_SHADOW_FN + '\n' + sp.slice(idx);
    C.shadowmap_pars_fragment = sp;
  }

  // zero-intensity directional lights (the far-shadow carrier) skip their shadow lookups
  C.lights_pars_begin = C.lights_pars_begin.replace(
    /light\.direction = directionalLight\.direction;\s*light\.visible = true;/,
    'light.direction = directionalLight.direction;\n\t\tlight.visible = ( directionalLight.color.r + directionalLight.color.g + directionalLight.color.b ) > 0.0;',
  );

  // shared fog uniforms on every built-in shader + UniformsLib.fog (for custom ShaderMaterials)
  const targets = [THREE.UniformsLib.fog, ...Object.values(THREE.ShaderLib).map((s) => s.uniforms)];
  for (const u of targets) {
    if (!u || !('fogColor' in u)) continue;
    for (const [k, v] of Object.entries(FOG_UNIFORMS)) u[k] = { value: v };
  }
}
