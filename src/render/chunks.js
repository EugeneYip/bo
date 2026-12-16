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
  // aerial perspective seen from altitude: x strength (0 off), y distance scale (m), z the haze at
  // the horizon, w the blue shift of the mid-distance haze
  // (r20: a longer ramp and a thinner far veil: the far half of an aerial frame was one milky wash)
  wfbFogAerial: { x: 1, y: 3000, z: 0.84, w: 1.2 },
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
	uniform vec4 wfbFogAerial;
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
			// aerial perspective: a bounded haze that starts at ~40 m and keeps building out to the
			// horizon in two depths (blocks a few hundred metres off lose some contrast, each farther
			// layer of the skyline sits paler again instead of all of it in one uniform wash); it thins
			// with height, so tower tops stand clearer than their bases
			float fogHd = max( length( vFogOffset ) - 40.0, 0.0 );
			float fogHz = ( 0.27 * ( 1.0 - exp( - fogHd / 260.0 ) ) + 0.46 * ( 1.0 - exp( - fogHd / 1600.0 ) ) ) * exp( - max( cameraPosition.y + vFogOffset.y * 0.5, 0.0 ) / 150.0 );
			fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - fogHz * min( fogDensity * 3000.0, 3.0 ) );
		#else
			float fogFactor = smoothstep( fogNear, fogFar, fogDist );
		#endif
		float fogMu = max( dot( fogRd, wfbFogSunDir ), 0.0 );
		float fogSun = ( pow( fogMu, 4.0 ) * 0.16 + pow( fogMu, 32.0 ) * 1.2 ) * wfbFogParams.z;
		// (the tight glow around the sun is the far air's: over a near facade it laid a grey veil on the
		// rooftops and chimneys standing against the sun)
		fogSun *= mix( 0.35, 1.0, smoothstep( 150.0, 1500.0, length( vFogOffset ) ) );
		vec3 fogCol = fogColor + wfbFogSunColor * fogSun;
		// the nearer haze is the cooler in-scattered sky blue; only the far layers take the pale
		// horizon colour they dissolve into
		fogCol *= mix( vec3( 1.0 ), vec3( 0.9, 0.97, 1.08 ), 1.0 - smoothstep( 400.0, 2600.0, length( vFogOffset ) ) );
		#ifdef FOG_EXP2
			// seen from altitude (aerial and overview cameras) the street-level model put one flat,
			// grey veil over the whole city: here the near and mid ground keep their contrast, the
			// haze builds with distance into a pale band at the horizon, blue in the middle distance
			// and lighter toward the horizon
			float fogAk = smoothstep( 60.0, 300.0, cameraPosition.y ) * wfbFogAerial.x;
			if ( fogAk > 0.0 ) {
				float fogAd = length( vFogOffset );
				// (scaled by the weather's fog density over the clear-air 0.00032: fog and haze days
				// stay thick from the air)
				float fogAw = fogDensity * 3125.0;
				// (a squared ramp: the middle distance keeps its contrast, the haze closes in over the far
				// kilometres)
				float fogAh = mix( wfbFogAerial.z, 1.0, smoothstep( 1.0, 3.0, fogAw ) ) * ( 1.0 - exp( - pow( max( fogAd - 400.0, 0.0 ) / wfbFogAerial.y, 2.0 ) * fogAw ) );
				// (past the city the land melts into the horizon haze: held at 0.84 there, the far
				// terrain stood along the horizon as a flat grey-green wall under the sky)
				fogAh = max( fogAh, 0.97 * smoothstep( 3500.0, 8000.0, fogAd ) );
				float fogAf = smoothstep( 1500.0, 6000.0, fogAd );
				vec3 fogAc = mix( fogCol * mix( vec3( 1.0 ), vec3( 0.8, 0.92, 1.16 ), wfbFogAerial.w ), fogCol * vec3( 1.1, 1.12, 1.12 ), fogAf );
				// the haze is lit: brighter and warmer on the sun's side, cooler and deeper away from it,
				// and paler again where the long sight lines graze the horizon (the sky's horizon haze and
				// the dome below it take the same far limit from altitude, skyShader.js)
				float fogAs = dot( normalize( fogRd.xz + 1e-5 ), normalize( wfbFogSunDir.xz + 1e-5 ) );
				fogAc *= 1.0 + 0.2 * fogAs * ( 0.4 + 0.6 * fogAf );
				fogAc += wfbFogSunColor * ( 0.45 * pow( fogAs * 0.5 + 0.5, 3.0 ) * fogAf );
				fogAc *= 1.0 + 0.16 * fogAf * ( 1.0 - smoothstep( 0.03, 0.22, - fogRd.y ) );
				fogFactor = mix( fogFactor, fogAh, fogAk );
				fogCol = mix( fogCol, fogAc, fogAk );
			}
		#endif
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
					float sf = getSunShadowSmooth( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
					s = mix( s, sf, farW );
				}
			#endif
			return s;
		}
	#endif
`;

const SUN_SMOOTH_FN = /* glsl */ `
		#if defined( SHADOWMAP_TYPE_PCF )
		float getSunShadowSmooth( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			if ( inFrustum && shadowCoord.z <= 1.0 ) {
				// 4x4 grid of hardware-bilinear taps with cubic B-spline weights (1,3,3,1)/8 per axis:
				// a smooth, fixed (temporally stable) kernel; sub-texel leaf and blade shadows resolve
				// to clean dappling instead of a stippled, dithered speckle
				vec2 d = ( shadowRadius * 0.7 ) / shadowMapSize;
				vec3 c = shadowCoord.xyz;
				shadow = 0.0;
				for ( int y = 0; y < 4; y ++ ) {
					float fy = float( y ) - 1.5;
					float wy = ( y == 0 || y == 3 ) ? 1.0 : 3.0;
					for ( int x = 0; x < 4; x ++ ) {
						float fx = float( x ) - 1.5;
						float wx = ( x == 0 || x == 3 ) ? 1.0 : 3.0;
						shadow += wx * wy * texture( shadowMap, vec3( c.xy + vec2( fx, fy ) * d, c.z ) );
					}
				}
				shadow *= 1.0 / 64.0;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
		#else
		#define getSunShadowSmooth getShadow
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
    // smooth sun filter: a 3x3 tent of hardware-bilinear taps (no rotated-disk noise, no
    // stair-steps on railings and awning edges)
    sp = sp.replace('float getSunShadow(', SUN_SMOOTH_FN + '\n\t\tfloat getSunShadowCSM(');
    sp = sp.replace('float cascadeShadow = getShadow(', 'float cascadeShadow = getSunShadowSmooth(');
    // per-cascade bias: outer cascades have larger texels, so scale normal/depth bias with the
    // cascade index (kills acne on pilasters, domes and other surfaces grazing the sun); the filter
    // radius grows a little too, so long shadows in the outer cascade get a penumbra instead of hard
    // bands (grown by 70%, column shadows on a portico 30 m off spread into wide, pale bands; the
    // kernel stays over two texels wide, so the edges do not crawl)
    sp = sp
      .replace(
        'sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition',
        'sunShadowMatrix[ cascadeOffset + i ] * vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias * ( 1.0 + float( i ) * 1.6 ), 1.0 )',
      )
      .replace('sunLightShadow.shadowBias,\n\t\t\t\t\t\tsunLightShadow.shadowRadius', 'sunLightShadow.shadowBias * ( 1.0 + float( i ) ),\n\t\t\t\t\t\tsunLightShadow.shadowRadius * ( 1.0 + float( i ) * 0.25 )');
    // append before the final #endif of the USE_SHADOWMAP block
    const idx = sp.lastIndexOf('#endif');
    sp = sp.slice(0, idx) + FAR_SHADOW_FN + '\n' + sp.slice(idx);
    C.shadowmap_pars_fragment = sp;
  }

  // highlight care on every lit material: emissive sources (lamp globes, lit windows, signs) fall
  // off toward their silhouettes instead of reading as flat discs, and any surface radiance above
  // a knee is compressed smoothly (no hard white blobs, no clipped bloom smears from a hot
  // emissive or a sun glint; the sky's sun disc is a separate shader and keeps its full range)
  C.opaque_fragment = `
#if defined( STANDARD ) || defined( PHONG ) || defined( LAMBERT ) || defined( TOON )
	outgoingLight -= totalEmissiveRadiance * ( 0.45 * ( 1.0 - sqrt( clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 ) ) ) );
	float wfbHi = max( max( outgoingLight.r, outgoingLight.g ), outgoingLight.b );
	if ( wfbHi > 3.0 ) outgoingLight *= ( 3.0 + 5.0 * ( 1.0 - exp( - ( wfbHi - 3.0 ) / 5.0 ) ) ) / wfbHi;
#endif
${C.opaque_fragment}`;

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
