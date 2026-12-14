import * as THREE from 'three';
import { loadPBR } from '../core/assets.js';
import { LIVERY, PANTO_BASE, PANTO_H0 } from './lines.js';

// Transit materials. Every material shares one uniform block (portal cut-outs, night factor,
// projection) and the same shader patches:
//   * portal cut: geometry below the street (trough, tunnel, a tram on the ramp) is only drawn where
//     the view ray enters the ground through a portal opening. While the street mesh still covers
//     the opening (layout has not cut it yet: uCutOn = 1) such fragments are written just in front of
//     the street plane, ordered by their true distance, so the trough reads as a real hole.
//   * tunnel darkness: light falls off a few metres behind the mouth.
//   * vertex PBR: roughness / metalness / emission / flags per vertex (aMat), so rails, poles,
//     railings, shelters and benches share one draw call.
//   * LRV: livery painted procedurally from body-local coordinates, sliding plug doors, pantograph
//     height, passenger occupancy, cab lights and destination display per instance, dithered
//     dissolve for spawns.

export const MAX_PORTALS = 4;
export { PANTO_BASE, PANTO_H0 };
export const DEST_ROWS = 8;
// LRV atlas layout (uv, flipY = true so v = 1 is the canvas top)
export const ATLAS = { destU0: 0, destUW: 1, destV0: 0.5, destVH: 0.5 / DEST_ROWS, numU0: 0, numUW: 0.25, numV0: 0.25, numVH: 0.25 / 8 };
// posters: bottom quarter, 4 panels of 0.25 x 0.25
export const posterUV = (i) => [i * 0.25, 0, (i + 1) * 0.25, 0.25];

const lin = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const v3 = (c) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;

const CUT_PARS_V = /* glsl */ `
varying vec3 vTWorld;
`;
const CUT_V = /* glsl */ `
{
  vec4 tw = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
  tw = instanceMatrix * tw;
  #endif
  tw = modelMatrix * tw;
  vTWorld = tw.xyz;
}
`;
const CUT_PARS_F = /* glsl */ `
varying vec3 vTWorld;
uniform float uCutOn;
uniform vec4 uPortA[${MAX_PORTALS}];
uniform vec4 uPortB[${MAX_PORTALS}];
uniform mat4 uTProj;
uniform float uTWin;
// (lift in the remapped window for surfaces mounted a centimetre proud of the one behind them,
// e.g. the destination displays on the cab: set before tPortalDepth runs)
float tLift = 0.0;
int tOpening( vec2 p ) {
  for ( int i = 0; i < ${MAX_PORTALS}; i++ ) {
    if ( uPortB[i].w < 0.5 ) continue;
    vec2 d = p - uPortA[i].xy;
    float a = dot( d, uPortA[i].zw );
    float b = dot( d, vec2( -uPortA[i].w, uPortA[i].z ) );
    if ( abs( a ) < uPortB[i].x && abs( b ) < uPortB[i].y ) return i;
  }
  return -1;
}
// height of the view ray (camera + k * rd) where, seen from above, it enters opening i
float tEntryH( int i, vec3 rd ) {
  vec2 o = cameraPosition.xz - uPortA[i].xy;
  vec2 ax = uPortA[i].zw, ay = vec2( -uPortA[i].w, uPortA[i].z );
  vec2 oc = vec2( dot( o, ax ), dot( o, ay ) ), dc = vec2( dot( rd.xz, ax ), dot( rd.xz, ay ) );
  vec2 hw = uPortB[i].xy;
  float k = 0.0;
  for ( int j = 0; j < 2; j++ ) {
    if ( abs( dc[j] ) > 1e-6 ) k = max( k, min( ( -hw[j] - oc[j] ) / dc[j], ( hw[j] - oc[j] ) / dc[j] ) );
  }
  return cameraPosition.y + rd.y * k;
}
float tTunnelLight( vec3 wp ) {
  float f = 1.0;
  for ( int i = 0; i < ${MAX_PORTALS}; i++ ) {
    if ( uPortB[i].w < 0.5 ) continue;
    vec2 d = wp.xz - uPortA[i].xy;
    float a = dot( d, uPortA[i].zw );
    float b = dot( d, vec2( -uPortA[i].w, uPortA[i].z ) );
    float inside = ( -uPortB[i].x ) - a; // metres behind the mouth
    if ( abs( b ) < uPortB[i].y + 1.5 && wp.y < -0.15 && inside > -0.5 ) {
      // daylight dies away over the first metres; deeper in, pools of light under the wall lamps
      // (every 9 m from 4 m in) keep the walls, walkways and cars readable
      float day = 0.035 + 0.965 * exp( -max( inside, 0.0 ) / 7.0 );
      float c = 0.5 + 0.5 * cos( 6.2832 * ( inside - 4.0 ) / 9.0 );
      float lamps = ( 0.06 + 0.22 * c * c * c ) * smoothstep( 1.0, 4.0, inside );
      f = min( f, max( day, lamps ) );
    }
  }
  return f;
}
void tPortalDepth() {
  float fd = gl_FragCoord.z;
  vec3 rd = vTWorld - cameraPosition;
  if ( uCutOn > 0.5 && cameraPosition.y > 0.02 && rd.y < -1e-4 ) {
    vec3 p0 = cameraPosition + rd * ( -cameraPosition.y / rd.y );
    int pi = tOpening( p0.xz );
    if ( pi < 0 ) {
      if ( vTWorld.y < -0.004 ) discard;
    } else {
      // A view ray that meets the street inside the opening: every transit surface on it below a
      // cap Hc (the trough and whatever is in it, below the street and above it) is written at the
      // depth of the same ray where it is H above the street, H = lo .. Hc falling with the true
      // drop below the cap. So it lies in front of the street and of anything painted on it (lo;
      // decals carry polygon offsets worth a few pixels of depth, which grows with distance), and
      // behind everything outside the opening: the cap stays under the ray's height where, seen
      // from above, it crosses into the opening, so a parapet, car or pedestrian it passes first is
      // still in front. Surfaces above the cap keep their true depth, those below it keep their
      // true order; the window is metres tall where the opening is seen from above, so surfaces
      // centimetres apart in the trough (sleepers on ballast, a destination display on the cab)
      // stay apart in the depth buffer instead of fighting over a fraction of a millimetre.
      float D = length( p0 - cameraPosition );
      float H0 = min( 0.1 + 0.0065 * D, 0.8 * cameraPosition.y );
      float lo = min( 0.12, 0.5 * H0 );
      float Hc = max( H0, min( min( 0.45 * cameraPosition.y, 3.0 ), tEntryH( pi, rd ) - 0.08 ) );
      if ( vTWorld.y < Hc ) {
        float H = min( lo + ( Hc - lo ) * exp( -( Hc - vTWorld.y ) / uTWin ) + tLift, Hc );
        vec3 pd = cameraPosition + rd * ( ( H - cameraPosition.y ) / rd.y );
        vec4 cl = uTProj * viewMatrix * vec4( pd, 1.0 );
        fd = clamp( 0.5 * cl.z / cl.w + 0.5, 0.0, 1.0 );
      }
    }
  }
  gl_FragDepth = fd;
}
`;

const IGN = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))';

function patch(mat, key, fn) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    fn(sh);
  };
  const pk = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${pk ? pk() : ''}|${key}`;
}

// Glazing reflects a street canyon: facades some 20 m off with their own block heights, floors and
// window bays, the street below and the sky above the roofline, Fresnel-weighted, so windscreens,
// windows and shelter screens read as glass, not dark holes. The facade coordinate adds the pane's
// own position (q: along the car, or across the screen), so neighbouring panes catch different
// bays, blocks and rooflines instead of one skyline stripe repeated on every pane. Detail finer than
// a pixel (glass seen edge-on, or from far off) averages out instead of breaking into speckle.
// (needs uNight and vTWorld; f0 = reflectance head-on, k = overall strength, sky = brightness,
// cap = most of the pane the reflection may take at grazing angles;
// mode 'glass': clear glazing, the reflection added over the view through it, which a light tint
// (the material opacity) dims; 'mix': the reflection laid over the glass colour)
const REFL_HEAD = /* glsl */ `
float gH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float gN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( gH( i ), gH( i + vec2( 1, 0 ) ), f.x ), mix( gH( i + vec2( 0, 1 ) ), gH( i + vec2( 1, 1 ) ), f.x ), f.y ); }
vec3 gEnv( vec3 Rw, float yv, float q ) {
  float up = Rw.y, hr = max( length( Rw.xz ), 0.08 );
  float te = clamp( up / hr, -8.0, 8.0 );
  const float Dc = 20.0;
  float u = atan( Rw.x, Rw.z ) * Dc + q;
  float hF = yv + te * Dc;
  float fu = min( fwidth( u ), 40.0 ), fh = min( fwidth( hF ), 40.0 );
  float bi = floor( u / 12.0 );
  float r1 = gH( vec2( bi, 3.7 ) ), r2 = gH( vec2( bi, 8.1 ) ), r3 = gH( vec2( bi, 5.3 ) );
  float blk = smoothstep( 3.0, 12.0, fu );
  float bh = mix( 8.0 + 20.0 * r1, 17.0, blk );
  // (cool and neutral: grey stone, pale concrete, blue-grey curtain wall; a brick-red block read
  // through the glass as brown, opaque panes)
  vec3 fc = r2 < 0.35 ? vec3( 0.52, 0.5, 0.48 ) : r2 < 0.75 ? vec3( 0.63, 0.64, 0.65 ) : vec3( 0.43, 0.48, 0.55 );
  fc = mix( fc * ( 0.8 + 0.4 * r3 ), vec3( 0.53, 0.55, 0.58 ), blk );
  // window bays: 2.6 m wide, floors 3.3 m, shop fronts below 4 m
  vec2 cell = vec2( u / 2.6, ( hF - 0.6 ) / 3.3 ), fr = fract( cell ), fw = fwidth( cell ) + 1e-4;
  vec2 wn = smoothstep( vec2( 0.22, 0.3 ) - fw, vec2( 0.22, 0.3 ) + fw, fr ) * ( 1.0 - smoothstep( vec2( 0.78, 0.85 ) - fw, vec2( 0.78, 0.85 ) + fw, fr ) );
  float wAA = smoothstep( 0.25, 0.6, max( fw.x, fw.y ) );
  float win = mix( wn.x * wn.y, 0.3, wAA ) * smoothstep( 3.6, 4.2, hF );
  vec3 wc = mix( vec3( 0.13, 0.16, 0.2 ), vec3( 0.56, 0.65, 0.78 ), mix( gH( floor( cell ) + bi ), 0.45, wAA ) );
  vec3 fac = mix( fc, wc, win );
  fac = mix( fac * vec3( 0.32, 0.34, 0.36 ), fac, smoothstep( 3.4, 4.0, hF ) );
  vec3 sky = mix( vec3( 1.25, 1.3, 1.36 ), vec3( 0.42, 0.62, 0.98 ), smoothstep( 0.04, 0.75, up ) );
  float se = fh + 0.25;
  vec3 c = mix( fac, sky, smoothstep( bh - se, bh + se, hF ) );
  // the street: asphalt, the pavement along the facades
  float dg = yv / max( -te, 1e-3 );
  vec3 gr = mix( vec3( 0.09, 0.09, 0.095 ), vec3( 0.27, 0.26, 0.25 ), smoothstep( Dc - 5.0, Dc - 4.0, dg ) );
  return mix( gr, c, smoothstep( -fh - 0.05, fh + 0.05, hF ) );
}`;
const REFL_MAIN = (f0n, kn, skyN = 1, { q = '( vTWorld.x + vTWorld.z )', mode = 'mix', cap = 1 } = {}) => {
  // (f0 / k / sky: numbers, or GLSL expressions)
  const g = (v) => (typeof v === 'number' ? v.toFixed(3) : `( ${v} )`);
  const f0 = g(f0n), k = g(kn), skyK = g(skyN), kMax = g(cap);
  const combine = mode === 'glass'
    ? `float a0 = diffuseColor.a, aT = 1.0 - ( 1.0 - a0 ) * ( 1.0 - Fk );
  outgoingLight = ( Fk * env + a0 * ( 1.0 - Fk ) * outgoingLight ) / max( aT, 1e-3 );
  diffuseColor.a = aT;`
    : `outgoingLight = mix( outgoingLight, env, Fk );
  diffuseColor.a = mix( diffuseColor.a, 1.0, Fk * 0.85 );`;
  return /* glsl */ `{
  vec3 V = normalize( vViewPosition );
  vec3 Rw = normalize( ( vec4( reflect( -V, normal ), 0.0 ) * viewMatrix ).xyz );
  vec3 env = gEnv( Rw, clamp( vTWorld.y, 0.5, 6.0 ), ${q} ) * ${skyK} * ( 1.0 - 0.88 * uNight );
  float F = ${f0} + ( 1.0 - ${f0} ) * pow( 1.0 - clamp( dot( normal, V ), 0.0, 1.0 ), 5.0 );
  float Fk = clamp( F * ${k}, 0.0, ${kMax} );
  ${combine}
}`;
};

/** Shared uniforms + every transit material. */
export function createTransitMaterials(ctx, { lrvAtlas, signAtlas } = {}) {
  const U = {
    uCutOn: { value: 1 },
    uPortA: { value: Array.from({ length: MAX_PORTALS }, () => new THREE.Vector4()) },
    uPortB: { value: Array.from({ length: MAX_PORTALS }, () => new THREE.Vector4()) },
    uTProj: { value: new THREE.Matrix4() },
    uTWin: { value: 5 },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1280, 720) },
    uMinPx: { value: 0.7 },
    uAtlas: { value: lrvAtlas || null },
  };

  /** Portal cut + tunnel darkness on any lit material. */
  const withCut = (mat, key) => {
    patch(mat, `tcut-${key}`, (sh) => {
      Object.assign(sh.uniforms, { uCutOn: U.uCutOn, uPortA: U.uPortA, uPortB: U.uPortB, uTProj: U.uTProj, uTWin: U.uTWin });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${CUT_PARS_V}`).replace('#include <project_vertex>', `#include <project_vertex>\n${CUT_V}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${CUT_PARS_F}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n tPortalDepth();')
        .replace('#include <opaque_fragment>', `
#if defined( STANDARD )
  { float tl = tTunnelLight( vTWorld ); outgoingLight = ( outgoingLight - totalEmissiveRadiance ) * tl + totalEmissiveRadiance; }
#endif
#include <opaque_fragment>`);
    });
    return mat;
  };

  /** Per-vertex PBR (aMat: roughness, metalness, emission, flag) for merged prop meshes. */
  const vertexPbr = (key, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: opts.env ?? 1, ...opts.params });
    patch(m, `tvpbr-${key}`, (sh) => {
      sh.uniforms.uNight = U.uNight;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aMat;\nvarying vec4 vMat;\nvarying vec3 vPw;\nvarying vec2 vPUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvPUv = uv;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 q = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nq = instanceMatrix * q;\n#endif\nvPw = ( modelMatrix * q ).xyz; }');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec4 vMat;\nvarying vec3 vPw;\nvarying vec2 vPUv;\nuniform float uNight;\nfloat tH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }\nfloat tN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( tH( i ), tH( i + vec2( 1, 0 ) ), f.x ), mix( tH( i + vec2( 0, 1 ) ), tH( i + vec2( 1, 1 ) ), f.x ), f.y ); }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.x;\n  if ( vMat.w > 6.5 && vMat.w < 7.5 ) roughnessFactor *= 0.75 + 1.1 * ( 1.0 - smoothstep( 0.25, 0.75, tN( vPw.xz * 0.11 + 2.3 ) ) );')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
        .replace('#include <color_fragment>', `#include <color_fragment>
  // flag 1: rail (running band polished, flanks rusty; varies along the rail)
  if ( vMat.w > 0.5 && vMat.w < 1.5 ) {
    float n = tN( vPw.xz * 0.9 ) * 0.6 + tN( vPw.xz * 7.0 ) * 0.4;
    diffuseColor.rgb *= 0.78 + 0.4 * n;
  }
  // flag 7: rail running band: polish varies along the rail (bright worn stretches, duller ones
  // with a brown film where fewer wheels bite), and fine streaks along the head
  if ( vMat.w > 6.5 && vMat.w < 7.5 ) {
    float n = tN( vPw.xz * 0.11 + 2.3 ) * 0.65 + tN( vPw.xz * 0.6 + 7.1 ) * 0.35;
    diffuseColor.rgb *= mix( vec3( 0.62, 0.55, 0.48 ), vec3( 1.06 ), smoothstep( 0.25, 0.75, n ) );
    diffuseColor.rgb *= 0.92 + 0.12 * tN( vPw.xz * 6.0 + 0.3 );
  }
  // flag 2: weathered paint / galvanised steel (noise mottling, darker toward the ground)
  if ( vMat.w > 1.5 && vMat.w < 2.5 ) {
    float n = tN( vPw.xz * 2.3 + vPw.y * 1.7 );
    diffuseColor.rgb *= ( 0.86 + 0.22 * n ) * ( 0.82 + 0.18 * smoothstep( 0.0, 1.2, vPw.y ) );
  }
  // flag 9: painted steel pole: dull paint mottled by the weather, rain streaks running down it,
  // small chips showing the grey primer, grime toward the foot (the streaks and chips fade to their
  // mean where they get under a pixel)
  if ( vMat.w > 8.5 && vMat.w < 9.5 ) {
    float a = ( vPw.x + vPw.z ) * 19.0;
    float fa = 1.0 - smoothstep( 0.3, 0.9, fwidth( a ) );
    float st = tN( vec2( a, vPw.y * 0.35 ) ) * 0.6 + tN( vec2( a * 2.7 + 5.0, vPw.y * 0.9 ) ) * 0.4;
    float streak = smoothstep( 0.5, 0.85, st ) * fa;
    float mott = tN( vPw.xz * 3.1 + vPw.y * 2.3 );
    float chip = smoothstep( 0.82, 0.88, tN( vec2( a * 3.1, vPw.y * 11.0 ) ) ) * fa;
    diffuseColor.rgb *= ( 0.86 + 0.24 * mott ) * ( 1.0 - 0.2 * streak - 0.04 * ( 1.0 - fa ) ) * ( 0.68 + 0.32 * smoothstep( 0.05, 1.1, vPw.y ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.09, 0.09, 0.085 ), chip * 0.5 );
  }
  // flag 3: tactile paving (truncated domes on a 5 cm grid, yellow): lit tops, a dark ring of grime
  // at each foot; faded to the mean where the grid gets under a pixel
  if ( vMat.w > 2.5 && vMat.w < 3.5 ) {
    vec2 q = vPw.xz / 0.05;
    vec2 g = fract( q ) - 0.5;
    float r = length( g );
    float fadeT = 1.0 - smoothstep( 0.25, 0.6, max( fwidth( q.x ), fwidth( q.y ) ) );
    float top = smoothstep( 0.24, 0.14, r ), foot = smoothstep( 0.2, 0.3, r ) * smoothstep( 0.42, 0.3, r );
    diffuseColor.rgb *= mix( 0.92, 0.9 + 0.16 * top - 0.3 * foot, fadeT );
  }
  // flags 5 / 6: concrete slabs 0.6 x 0.4 m / granite setts 0.2 x 0.12 m in running bond (uv in
  // metres along / across the strip): a tint per stone, dark joints and a fine speckle, each faded
  // to its mean once under a pixel
  if ( vMat.w > 4.5 && vMat.w < 6.5 ) {
    bool sett = vMat.w > 5.5;
    vec2 S = sett ? vec2( 0.2, 0.12 ) : vec2( 0.6, 0.4 );
    float jw = sett ? 0.007 : 0.004;
    vec2 m = vPUv / S;
    m.x += 0.5 * mod( floor( m.y ), 2.0 );
    vec2 id = floor( m );
    vec2 d = ( 0.5 - abs( fract( m ) - 0.5 ) ) * S;
    vec2 fwm = max( fwidth( vPUv ), vec2( 1e-5 ) );
    float fw = max( fwm.x, fwm.y );
    float joint = 1.0 - smoothstep( jw - 0.5 * fwm.x, jw + 0.5 * fwm.x, d.x ) * smoothstep( jw - 0.5 * fwm.y, jw + 0.5 * fwm.y, d.y );
    float fadeJ = 1.0 - smoothstep( 3.0 * jw, 10.0 * jw, fw );
    float tint = mix( 1.0, ( sett ? 0.82 : 0.91 ) + ( sett ? 0.34 : 0.18 ) * tH( id + 0.37 ), 1.0 - smoothstep( 0.12, 0.35, fw / S.y ) );
    float speck = mix( 1.0, 0.92 + 0.16 * tN( vPw.xz * 37.0 ), 1.0 - smoothstep( 0.006, 0.02, fw ) );
    diffuseColor.rgb *= tint * speck * mix( 1.0, sett ? 0.4 : 0.45, joint * fadeJ );
  }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if ( vMat.w > 2.5 && vMat.w < 3.5 ) {
    // dome flanks: the normal tilts outward from the dome axis (flat truncated top, flat ground)
    vec2 q = vPw.xz / 0.05;
    vec2 g = fract( q ) - 0.5;
    float r = length( g );
    float fadeT = 1.0 - smoothstep( 0.25, 0.6, max( fwidth( q.x ), fwidth( q.y ) ) );
    float k = smoothstep( 0.12, 0.2, r ) * smoothstep( 0.34, 0.27, r ) * 1.6 * fadeT;
    vec2 sl = r > 1e-3 ? g / r * k : vec2( 0.0 );
    normal = normalize( normal + ( viewMatrix * vec4( sl.x, 0.0, sl.y, 0.0 ) ).xyz );
  }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += diffuseColor.rgb * vMat.z * ( vMat.w > 3.5 ? uNight : 1.0 );`);
    });
    // (noCut: street-level overlays that must keep their polygon offset, which a written
    // gl_FragDepth would drop on some backends)
    return opts.noCut ? m : withCut(m, `vpbr-${key}`);
  };

  const pbrTex = (id, repeat, opts = {}) => {
    const set = loadPBR(id, { repeat });
    const m = new THREE.MeshStandardMaterial({ ...set, vertexColors: true, roughness: opts.roughness ?? 1, metalness: 0, normalScale: new THREE.Vector2(opts.ns ?? 1, opts.ns ?? 1), ...opts.params });
    return withCut(m, `tex-${id}`);
  };

  const ballast = pbrTex('gravel_floor', [1, 1], { ns: 0.85 }); // (stone relief: lit tops, shaded gaps)
  const sleeper = pbrTex('concrete_wall_008', [1, 1], { ns: 0.6 });
  const concrete = pbrTex('concrete_wall_008', [1, 1], { ns: 0.9 });
  const HASH = /* glsl */ `
float tH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float tV( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( tH( i ), tH( i + vec2( 1.0, 0.0 ) ), u.x ), mix( tH( i + vec2( 0.0, 1.0 ) ), tH( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}`;
  // ballast: crushed granite in a mid grey-brown (the texture's warm pebbles mostly desaturated and
  // normalised to their mean, the stone grain pushed up so single stones read close to), patches of
  // fresher and older stone; the vertex colour darkens the cribs (fines, rust) a little
  //   It is broken up at every scale so it never reads as one repeating texture: a second sample of
  // the stone, turned and rescaled, blended in by a slow noise (no visible tile); fresher grey and
  // older, slightly warmer stretches tens of metres long; metre-scale mottling; sparse weed tufts
  patch(ballast, 'tballast', (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${HASH}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec3 t2 = texture2D( map, mat2( 0.8, -0.6, 0.6, 0.8 ) * vMapUv * 0.77 + vec2( 0.37, 0.71 ) ).rgb;
    diffuseColor.rgb = mix( diffuseColor.rgb, t2, smoothstep( 0.3, 0.7, tV( vTWorld.xz * 0.21 + 3.1 ) ) );
    float l = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
    vec3 c = mix( vec3( l ), diffuseColor.rgb, 0.3 ) / 0.262;
    c = max( 1.0 + ( c - 1.0 ) * 1.45, vec3( 0.08 ) );
    // pebbles fade to their mean tone once a stone is under a few pixels (no shimmer at range)
    float far = smoothstep( 0.006, 0.04, length( fwidth( vMapUv ) ) );
    c = mix( c, vec3( 1.0 ), far );
    float n = tV( vTWorld.xz * 0.35 ) * 0.6 + tV( vTWorld.xz * 1.7 ) * 0.4 * ( 1.0 - far );
    float m1 = tV( vTWorld.xz * 0.07 + 1.3 ), m2 = tV( vTWorld.xz * 0.21 + 7.3 );
    // (the tens-of-metres stretches only a shade warmer than fresh stone: browner, they read as big
    // rust-red blotches; the metre-scale mottling keeps its full range)
    vec3 base = mix( vec3( 0.48, 0.45, 0.41 ), vec3( 0.54, 0.53, 0.51 ), smoothstep( 0.2, 0.8, m1 ) );
    diffuseColor.rgb = c * base * ( 0.88 + 0.24 * n ) * ( 0.78 + 0.44 * m2 );
    // weed tufts: a few, in patches, gone before they are under a few pixels (at range they read as
    // a dark speckle)
    float wd = smoothstep( 0.76, 0.82, tV( vTWorld.xz * 2.3 + 11.0 ) ) * smoothstep( 0.55, 0.8, tV( vTWorld.xz * 0.09 + 5.0 ) ) * ( 1.0 - smoothstep( 0.0, 0.5, far ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.17, 0.065 ) * ( 0.8 + 0.4 * tV( vTWorld.xz * 9.0 ) ), 0.8 * wd );
  }`);
  });
  // concrete sleepers: once they are packed closer than a couple of pixels along the track, their
  // tone eases toward the mean of sleeper and ballast, so they never beat against the pixel grid
  //   Close up each sleeper carries rust bled from its fastenings at the two rail seats and its own
  // grime (the tie plates, dark, are left as they are)
  patch(sleeper, 'tsleeper', (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${HASH}`).replace('#include <color_fragment>', `#include <color_fragment>
  {
    float mpp = length( fwidth( vTWorld.xz ) );
    float conc = step( 0.25, diffuseColor.g );
    float us = min( abs( vMapUv.x - 0.48 ), abs( vMapUv.x - 1.92 ) );
    float rust = ( 1.0 - smoothstep( 0.08, 0.3, us ) ) * ( 0.45 + 0.55 * tV( vTWorld.xz * 11.0 ) );
    vec3 cs = diffuseColor.rgb * ( 0.88 + 0.2 * tV( vTWorld.xz * 4.0 + 1.7 ) );
    cs = mix( cs, cs * vec3( 0.8, 0.62, 0.47 ), 0.6 * rust );
    diffuseColor.rgb = mix( diffuseColor.rgb, cs, conc * ( 1.0 - 0.6 * smoothstep( 0.03, 0.12, mpp ) ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.27, 0.25, 0.22 ), smoothstep( 0.3, 0.9, mpp ) * step( 0.25, diffuseColor.g ) );
  }`);
  });
  // cast concrete (trough walls, headwall): formwork panel joints every 6 m with a recessed
  // construction joint, run-off streaks under the coping, darker damp foot
  patch(concrete, 'tconcrete', (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${HASH}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec2 m = vMapUv * 2.0; // metres: along the wall, up from its foot
    float jx = abs( fract( m.x / 6.0 + 0.5 ) - 0.5 ) * 6.0;
    float fw = max( fwidth( m.x ), 1e-4 );
    float joint = 1.0 - smoothstep( 0.008, 0.008 + 1.2 * fw, jx );
    float tie = 1.0 - smoothstep( 0.02, 0.02 + 1.2 * max( fwidth( m.y ), 1e-4 ), abs( fract( m.y / 1.2 + 0.5 ) - 0.5 ) * 1.2 );
    float streak = smoothstep( 0.25, 0.85, tV( vec2( m.x * 1.6, 0.5 ) ) ) * tV( vec2( m.x * 7.1, m.y * 0.25 ) );
    float top = smoothstep( -3.0, 1.0, vTWorld.y );
    float damp = 1.0 - smoothstep( 0.0, 0.9, m.y );
    diffuseColor.rgb *= ( 1.0 - 0.55 * joint ) * ( 1.0 - 0.06 * tie ) * ( 1.0 - 0.45 * streak * top ) * ( 1.0 - 0.22 * damp ) * ( 0.92 + 0.16 * tV( m * vec2( 0.4, 0.9 ) ) );
  }`);
  });
  // trough slab track: cast concrete slabs with a sawn contraction joint every 5 m and faint wear
  // (uv in half metres: along the line, across the profile)
  const slab = pbrTex('concrete_wall_008', [1, 1], { ns: 0.6 });
  patch(slab, 'tslab', (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${HASH}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec2 m = vMapUv * 2.0;
    float jx = abs( fract( m.x / 5.0 + 0.5 ) - 0.5 ) * 5.0;
    float joint = 1.0 - smoothstep( 0.006, 0.006 + 1.2 * max( fwidth( m.x ), 1e-4 ), jx );
    diffuseColor.rgb *= ( 1.0 - 0.5 * joint ) * ( 0.93 + 0.14 * tV( m * vec2( 0.5, 2.0 ) ) );
  }`);
  });
  const granite = pbrTex('granite_tile_04', [1, 1], { ns: 0.8 });
  const grass = pbrTex('leafy_grass', [1, 1], { ns: 1.0 });
  const props = vertexPbr('props');
  // rails across the junction boxes, drawn over the road paint: layout's crosswalk and stop-line
  // paint carries a polygon offset that, at a distance and at grazing angles, lifts it over the
  // rail heads and the sett inlay a few millimetres above the asphalt, so the markings seemed to
  // run across the track bed. This copy of the inlay, the flangeways and the rail heads is drawn
  // after the paint (render order 3: marks 1, decals 2) with a firmer offset, so the setts and the
  // rails always cut the paint cleanly; anything really in front (tyres, feet) still hides it
  const propsOver = vertexPbr('props-over', { noCut: true, params: { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 } });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fb4b8, transparent: true, opacity: 0.24, roughness: 0.04, metalness: 0.1, envMapIntensity: 1.6, depthWrite: false });
  patch(glass, 'sglass-refl', (sh) => {
    sh.uniforms.uNight = U.uNight;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight;\n${REFL_HEAD}`)
      .replace('#include <opaque_fragment>', `${REFL_MAIN(0.06, 0.75)}\n#include <opaque_fragment>`);
  });
  withCut(glass, 'sglass');
  const signs = withCut(
    new THREE.MeshStandardMaterial({ map: signAtlas || null, emissiveMap: signAtlas || null, emissive: 0xffffff, emissiveIntensity: 0.0, roughness: 0.36, metalness: 0.05, envMapIntensity: 1.3 }),
    'signs',
  );
  patch(signs, 'signs-night', (sh) => {
    sh.uniforms.uNight = U.uNight;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      // (atlas regions: the shelter countdown display glows by day too, the backlit poster a little)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float tLed = step( 0.75, vMapUv.x ) * step( 0.1875, vMapUv.y ) * step( vMapUv.y, 0.21875 );
  float tAd = step( 0.5, vMapUv.x ) * step( vMapUv.x, 0.75 ) * step( vMapUv.y, 0.21875 );
  totalEmissiveRadiance = diffuseColor.rgb * ( 0.012 + 1.25 * uNight + 2.2 * tLed + 0.25 * tAd );`);
  });

  // ------------------------------------------------------------------ overhead wires
  // Screen-space ribbons: every segment is a quad expanded to max(true width, uMinPx) pixels plus a
  // one-pixel feather (analytic edge antialiasing), alpha = coverage, so a 12 mm wire neither
  // stair-steps, shimmers nor vanishes; it fades as it really thins (never below a visible floor).
  const wire = new THREE.MeshBasicMaterial({ color: 0x332f2b, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  patch(wire, 'twire', (sh) => {
    Object.assign(sh.uniforms, { uRes: U.uRes, uMinPx: U.uMinPx });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aOther;\nattribute vec2 aWire;\nuniform vec2 uRes;\nuniform float uMinPx;\nvarying float vCov;\nvarying float vSide;\nvarying float vHw;\nvarying float vFar;\nvarying float vFloor;\nvarying vec3 vEyeP;\n' + CUT_PARS_V)
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
  vec4 mvQ = modelViewMatrix * vec4( aOther, 1.0 );
  // gone by 450 m (transit/index.js stops drawing a line's wires past 460 m)
  vFar = 1.0 - smoothstep( 360.0, 450.0, length( mvPosition.xyz ) );
  // contact wire / messenger keep a coverage floor: light close up (a near wire across the sky must
  // not read as a cable), firmer from ~20 m out where the wire is far thinner than a pixel and would
  // otherwise vanish against a pale facade, leaving a raised pantograph touching nothing; the
  // contact wire (the one the pantograph presses) firmest and a little wider there (a 1.4 px line
  // at 45 m was lost against a stone front), and from nearer in (a tram 15-20 m off across the street
  // showed its pantograph pressing a wire too faint to see). Droppers (thin) fade out by 140 m.
  float dEye = length( mvPosition.xyz );
  float wFar = 1.0 - 0.6 * smoothstep( 140.0, 320.0, dEye );
  float mid = aWire.y > 0.006 ? smoothstep( 4.0, 14.0, dEye ) * wFar : smoothstep( 12.0, 32.0, dEye ) * wFar;
  // (r4d: a little firmer close up as well, so a near wire never thins to a faint hairline)
  vFloor = aWire.y > 0.006 ? 0.56 + 0.34 * mid : aWire.y > 0.004 ? 0.52 + 0.23 * mid : 0.3;
  float minPx = uMinPx * ( aWire.y > 0.006 ? 1.0 + 0.6 * mid : aWire.y > 0.004 ? 1.0 + 0.15 * mid : 1.0 );
  if ( aWire.y < 0.004 ) vFar *= 1.0 - smoothstep( 90.0, 140.0, dEye );
  // clip the segment against a plane just in front of the camera before expanding it in screen
  // space (an end behind the eye would project mirrored and blow the ribbon up to the whole view)
  const float T_NEAR = -0.15;
  bool pBack = mvPosition.z > T_NEAR, qBack = mvQ.z > T_NEAR;
  if ( pBack && !qBack ) mvPosition = mix( mvPosition, mvQ, ( mvPosition.z - T_NEAR ) / ( mvPosition.z - mvQ.z ) );
  else if ( qBack && !pBack ) mvQ = mix( mvPosition, mvQ, ( mvPosition.z - T_NEAR ) / ( mvPosition.z - mvQ.z ) );
  vEyeP = mvPosition.xyz;
  vec4 cp = projectionMatrix * mvPosition;
  vec4 cq = projectionMatrix * mvQ;
  vec2 sp = cp.xy / cp.w * uRes, sq = cq.xy / cq.w * uRes;
  vec2 dir = sq - sp;
  float dl = length( dir );
  dir = dl > 1e-4 ? dir / dl : vec2( 1.0, 0.0 );
  vec2 perp = vec2( -dir.y, dir.x );
  // (drawn at 0.8 of the true width: a dark ribbon against a bright sky reads heavier than a real
  // wire, which catches the light along its top)
  float radPx = 0.8 * aWire.y * projectionMatrix[1][1] * uRes.y * 0.5 / max( cp.w, 0.01 );
  float px = max( radPx, minPx );
  vCov = clamp( radPx / px, 0.0, 1.0 );
  // the quad reaches a pixel past the core; the fragment fades that pixel out. (The coverage ramp
  // takes the geometric side: with the b end's flipped side it ran from + to - along each long edge,
  // so a strip across the middle of every segment came out transparent and a wire seen from mid
  // distance broke into dashes)
  float hw = px + 1.0;
  float sd = sign( aWire.x );
  vSide = ( abs( aWire.x ) > 1.5 ? -sd : sd ) * hw;
  vHw = px;
  cp.xy += perp * sd * hw * 2.0 / uRes * cp.w;
  gl_Position = pBack && qBack ? vec4( 0.0, 0.0, 2.0, 1.0 ) : cp;
  ${CUT_V}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCov;\nvarying float vSide;\nvarying float vHw;\nvarying float vFar;\nvarying float vFloor;\nvarying vec3 vEyeP;\n' + CUT_PARS_F)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n tPortalDepth();')
      // (only the last couple of metres before the lens fade out, per fragment: a wire passing right
      // by the camera would streak across the whole frame. Faded per vertex, a whole 4.5 m segment
      // near the eye went with it, and the wire over a pantograph in view was missing)
      .replace('#include <opaque_fragment>', 'outgoingLight *= 0.6 + 0.4 * tTunnelLight( vTWorld );\n diffuseColor.a *= max( vCov, vFloor ) * clamp( vHw + 0.5 - abs( vSide ), 0.0, 1.0 ) * vFar * smoothstep( 1.2, 2.8, length( vEyeP ) );\n#include <opaque_fragment>');
  });

  // ------------------------------------------------------------------ light-rail vehicle
  const C = {
    green: lin(LIVERY.green),
    greenDeep: lin(LIVERY.greenDeep),
    lime: lin(LIVERY.lime),
    white: lin(LIVERY.white),
    band: lin(LIVERY.band),
    roof: lin([0.62, 0.64, 0.64]),
    skirt: lin([0.1, 0.11, 0.115]),
  };
  const LRV_V_HEAD = /* glsl */ `
attribute vec4 aMat;
attribute vec4 aAnim;
attribute vec4 aI0;
attribute vec4 aI1;
varying vec4 vMat;
varying vec3 vLocal;
varying vec4 vI0;
varying vec4 vI1;
varying vec2 vAUv;
`;
  const LRV_V_MAIN = /* glsl */ `
  vMat = aMat; vI0 = aI0; vI1 = aI1; vLocal = position; vAUv = uv;
  if ( abs( aAnim.x ) > 0.5 ) {
    float open = aAnim.x > 0.0 ? aI0.y : aI0.z;
    float plug = smoothstep( 0.0, 0.18, open );
    transformed.x += sign( aAnim.x ) * plug * 0.06;
    transformed.z += aAnim.y * smoothstep( 0.1, 1.0, open ) * 0.63;
  }
  // pantograph (1 arms: scaled about the base, 2 head: translated), 3 parts that only the
  // pantograph section carries (centre bogie); aI0.w < 0 = section without pantograph
  if ( aAnim.z > 0.5 && aAnim.z < 3.5 ) {
    float h = aI0.w;
    if ( h < 0.0 ) transformed = vec3( 0.0, 1.0, -3.0 );
    else if ( aAnim.z < 1.5 ) transformed.y = ${PANTO_BASE.toFixed(3)} + ( transformed.y - ${PANTO_BASE.toFixed(3)} ) * ( h / ${PANTO_H0.toFixed(3)} );
    else if ( aAnim.z < 2.5 ) transformed.y += h - ${PANTO_H0.toFixed(3)};
  }
  // the operator sits in the leading cab only
  if ( aAnim.z > 3.5 && abs( aI1.x - 1.0 ) > 0.5 ) transformed = vec3( 0.0, 1.0, -3.0 );
  if ( aAnim.w > 0.5 ) {
    float bit = mod( floor( aI1.z / exp2( aAnim.w - 1.0 ) ), 2.0 );
    if ( bit < 0.5 ) transformed = vec3( 0.0, 1.0, -3.0 );
  }
`;
  const LRV_F_HEAD = /* glsl */ `
varying vec4 vMat;
varying vec3 vLocal;
varying vec4 vI0;
varying vec4 vI1;
varying vec2 vAUv;
uniform sampler2D uAtlas;
uniform float uNight;
float lH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float lN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( lH( i ), lH( i + vec2( 1, 0 ) ), f.x ), mix( lH( i + vec2( 0, 1 ) ), lH( i + vec2( 1, 1 ) ), f.x ), f.y ); }
// LED matrix of the destination displays (160 x 20 cells; the atlas holds each lit cell as a solid
// block): a round lamp per cell, eased into its mean cover once the cells near a pixel, so the
// text never sparkles at range
float lLed( vec2 uv ) {
  vec2 g = uv * vec2( 160.0, 20.0 );
  float fw = max( length( fwidth( g ) ), 1e-4 );
  float d = length( fract( g ) - 0.5 );
  float dotM = 1.0 - smoothstep( 0.36 - 0.5 * fw, 0.36 + 0.5 * fw, d );
  return mix( dotM, 0.41, smoothstep( 0.25, 0.7, fw ) );
}
float lStep( float x, float e ) { float w = max( fwidth( x ), 1e-4 ) * 0.75; return clamp( ( x - e ) / w + 0.5, 0.0, 1.0 ); }
vec3 lLivery( vec3 p ) {
  float cab = smoothstep( -8.7, -10.85, p.z );
  // green skirt band that sweeps up around the cab; a lime accent rides on top of it
  float sweep = 0.98 + cab * cab * 0.5 + 0.06 * sin( p.z * 0.0 );
  vec3 col = ${v3(C.white)};
  col = mix( ${v3(C.green)}, col, lStep( p.y, sweep ) );
  float acc = lStep( p.y, sweep + 0.012 ) * ( 1.0 - lStep( p.y, sweep + 0.075 ) );
  col = mix( col, ${v3(C.lime)}, acc );
  // charcoal window band (pillars) along the saloon
  float band = lStep( p.y, 1.13 ) * ( 1.0 - lStep( p.y, 2.33 ) ) * ( 1.0 - lStep( -p.z, 9.75 ) );
  col = mix( col, ${v3(C.band)}, band );
  // deep green cab mask around the windscreen
  float mask = smoothstep( -10.2, -10.55, p.z ) * lStep( p.y, 1.0 ) * ( 1.0 - lStep( p.y, 2.75 ) );
  col = mix( col, ${v3(C.greenDeep)}, mask );
  col = mix( col, ${v3(C.roof)}, lStep( p.y, 3.08 ) );
  {
    // roof sheeting: transverse lap seams every 1.55 m and a longitudinal seam either side of the
    // equipment, each sheet a shade lighter or darker than its neighbours (seams fade out once
    // they are under a pixel, the tones stay)
    float roofW = lStep( p.y, 3.08 );
    float pz = ( p.z + 11.3 ) / 1.55;
    float side = step( 0.0, p.x ) + 2.0 * step( 0.62, abs( p.x ) );
    float tone = 0.93 + 0.12 * lH( vec2( floor( pz ), side ) );
    vec2 fw = max( vec2( fwidth( p.z ), fwidth( p.x ) ), vec2( 1e-4 ) );
    float dz = ( 0.5 - abs( fract( pz ) - 0.5 ) ) * 1.55;
    float dx = abs( abs( p.x ) - 0.62 );
    float seam = max( 1.0 - smoothstep( 0.005, 0.005 + 1.5 * fw.x, dz ), 1.0 - smoothstep( 0.005, 0.005 + 1.5 * fw.y, dx ) );
    seam *= 1.0 - smoothstep( 0.015, 0.05, max( fw.x, fw.y ) );
    col *= mix( 1.0, tone * ( 1.0 - 0.5 * seam ), roofW );
  }
  {
    // side panels below and above the windows: butt joints every 1.9 m, each panel a shade off its
    // neighbours (one repainted, one older), and a rubbing strip along the skirt line
    float sideW = step( 1.15, abs( p.x ) ) * ( 1.0 - lStep( p.y, 3.08 ) ) * ( 1.0 - band );
    float pz = ( p.z + 0.4 ) / 1.9;
    float fz = max( fwidth( p.z ), 1e-4 ), fy = max( fwidth( p.y ), 1e-4 );
    float dz = ( 0.5 - abs( fract( pz ) - 0.5 ) ) * 1.9;
    float seam = ( 1.0 - smoothstep( 0.004, 0.004 + 1.5 * fz, dz ) ) * ( 1.0 - smoothstep( 0.012, 0.04, fz ) );
    float rub = ( 1.0 - smoothstep( 0.006, 0.006 + 1.5 * fy, abs( p.y - 0.62 ) ) ) * ( 1.0 - smoothstep( 0.012, 0.04, fy ) );
    float tone = 0.965 + 0.07 * lH( vec2( floor( pz ), step( 0.0, p.x ) + 3.0 ) );
    col *= mix( 1.0, tone * ( 1.0 - 0.45 * max( seam, rub ) ), sideW );
  }
  col = mix( ${v3(C.skirt)}, col, lStep( p.y, 0.33 ) );
  // grime: road spray low down, streaks under the windows, dust on the roof
  float n = lN( vec2( p.z * 1.3, p.y * 6.0 ) ) * 0.5 + lN( vec2( p.z * 9.0, p.y * 0.7 ) ) * 0.5;
  float g = ( 1.0 - smoothstep( 0.3, 1.25, p.y ) ) * ( 0.22 + 0.2 * n ) + smoothstep( 3.0, 3.4, p.y ) * 0.16 * n;
  g += ( 1.0 - lStep( p.y, 1.12 ) ) * lStep( p.y, 0.6 ) * 0.07 * smoothstep( 0.55, 0.9, lN( vec2( p.z * 14.0, p.y * 1.5 ) ) );
  return col * ( 1.0 - g );
}
vec3 lGlow() {
  float gt = vMat.w;
  if ( gt < 0.5 ) return vec3( 0.0 );
  float code = vI1.x; // 0 coupled, 1 leading cab, 2 trailing cab
  float lead = step( 0.5, code ) * ( 1.0 - step( 1.5, code ) ), tail = step( 1.5, code );
  if ( gt < 1.5 ) return vec3( 6.0, 5.6, 5.0 ) * lead + vec3( 0.06, 0.06, 0.06 ) * ( 1.0 - lead );
  if ( gt < 2.5 ) return vec3( 4.5, 0.12, 0.05 ) * tail + vec3( 0.05, 0.0, 0.0 ) * ( 1.0 - tail );
  if ( gt < 3.5 ) return vec3( 1.0, 0.86, 0.62 ) * ( 0.8 + 2.2 * uNight );
  if ( gt < 4.5 ) {
    vec2 uv = vec2( ${ATLAS.destU0.toFixed(4)} + vAUv.x * ${ATLAS.destUW.toFixed(4)}, ${ATLAS.destV0.toFixed(4)} + ( ${(DEST_ROWS - 1).toFixed(1)} - vI1.y + vAUv.y ) * ${ATLAS.destVH.toFixed(5)} );
    float m = texture2D( uAtlas, uv ).r * lLed( vAUv );
    // both cab ends show the destination (the rear one a little dimmer)
    return vec3( 1.0, 0.5, 0.06 ) * ( m * ( 3.6 * lead + 2.6 * tail ) + 0.012 );
  }
  if ( gt < 5.5 ) return vec3( 3.0, 1.2, 0.15 ) * step( 0.05, vI0.y );
  if ( gt < 6.5 ) return vec3( 3.0, 1.2, 0.15 ) * step( 0.05, vI0.z );
  if ( gt < 7.5 ) return vec3( 2.2, 2.1, 1.9 ) * lead + vec3( 2.6, 0.06, 0.03 ) * tail;
  if ( gt < 8.5 ) {
    // side destination displays: always lit
    vec2 uv = vec2( ${ATLAS.destU0.toFixed(4)} + vAUv.x * ${ATLAS.destUW.toFixed(4)}, ${ATLAS.destV0.toFixed(4)} + ( ${(DEST_ROWS - 1).toFixed(1)} - vI1.y + vAUv.y ) * ${ATLAS.destVH.toFixed(5)} );
    return vec3( 1.0, 0.5, 0.06 ) * ( texture2D( uAtlas, uv ).r * lLed( vAUv ) * 3.0 + 0.012 );
  }
  return vec3( 0.0 );
}
`;
  const lrvPatch = (mat, key, glass) => {
    patch(mat, `tlrv-${key}`, (sh) => {
      sh.uniforms.uAtlas = U.uAtlas;
      sh.uniforms.uNight = U.uNight;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${LRV_V_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${LRV_V_MAIN}`);
      // (glazing sits a little lower in the trough's remapped depth window: the frit band, gasket and
      // wipers bonded a centimetre in front of the windscreen otherwise lost pixels to the glass
      // behind them, a salt-and-pepper speckle on the cab front in the portal)
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${LRV_F_HEAD}`)
        .replace('#include <clipping_planes_fragment>', `tLift = ${glass ? '-0.01' : '( vMat.w > 3.5 && vMat.w < 4.5 ) || ( vMat.w > 7.5 && vMat.w < 8.5 ) ? 0.006 : 0.0'};\n#include <clipping_planes_fragment>\n if ( vI0.x > 0.001 && ${IGN} < vI0.x ) discard;`);
      if (glass) {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\n${REFL_HEAD}`)
          // all glazing as one clear glass with a light green-grey tint: the interior (poles, seats,
          // passengers, the driver at the desk) reads through it a little dimmer, and the street
          // canyon reflects over it, faint head-on and firmer toward grazing angles, each pane
          // catching its own part of the street (q: the pane's place along the car); the side windows,
          // seen obliquely past a dim saloon, get the firmer reflection; the windscreen, seen nearly
          // head-on, a light one, so the driver at the desk stays in view. A pane seen from
          // inside the car (the far side, through the near windows) is a deeper tint with little
          // reflection: the street beyond reads through two layers of glass and a dim saloon. The
          // reflection never takes more than ~40% of a pane (a side window seen at a grazing angle,
          // down the train, stays glass with passengers behind it, not a mirror slab), the same on
          // every car of the train
          .replace('#include <opaque_fragment>', `float bf = gl_FrontFacing ? 0.0 : 1.0;
  outgoingLight *= 1.0 - 0.55 * bf;
  diffuseColor.a = mix( diffuseColor.a, 0.5, bf );
  ${REFL_MAIN(0.06, 'mix( vLocal.z < -10.0 ? 0.75 : 2.2, 0.35, bf )', 1, { q: 'vLocal.z * 1.15 + vLocal.x * 0.6', mode: 'glass', cap: 'mix( vLocal.z < -10.0 ? 0.34 : 0.42, 0.25, bf )' })}\n#include <opaque_fragment>`);
      }
      if (!glass) {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
  if ( vMat.z > 0.5 && vMat.z < 1.5 ) diffuseColor.rgb = lLivery( vLocal );
  else if ( vMat.z > 2.5 && vMat.z < 3.5 ) diffuseColor.rgb *= texture2D( uAtlas, vAUv ).rgb;
  else if ( vMat.z > 3.5 && vMat.z < 4.5 ) diffuseColor.rgb *= texture2D( uAtlas, vec2( ${ATLAS.numU0.toFixed(3)} + vAUv.x * ${ATLAS.numUW.toFixed(3)}, ${ATLAS.numV0.toFixed(4)} + ( 7.0 - vI1.w + vAUv.y ) * ${ATLAS.numVH.toFixed(5)} ) ).rgb;`)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.x;')
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
          // (the saloon and cab by day are dimmer than the street, so the glass over them reads by its
          // reflection; the driver (zone 5.3) keeps most of the light, a person at the desk, not a ghost)
          .replace('#include <opaque_fragment>', `if ( vMat.z > 4.5 && vMat.z < 5.5 ) outgoingLight = ( outgoingLight - totalEmissiveRadiance ) * ( vMat.z > 5.2 ? 0.85 : 0.62 ) + totalEmissiveRadiance;\n#include <opaque_fragment>`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += lGlow();
  if ( vMat.z > 4.5 && vMat.z < 5.5 ) totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.85, 0.62 ) * ( 0.1 + 0.55 * uNight );`);
      }
    });
    return withCut(mat, `lrv-${key}`);
  };
  const lrvBody = lrvPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 1.25 }), 'body', false);
  // (light tint: opacity is the share of the view through the glass it takes head-on)
  // (both faces, no depth write: seen through the car the far side's panes tint the street behind
  // too, a single-sided pane culled there left the saloon reading as an open frame)
  const lrvGlass = lrvPatch(new THREE.MeshStandardMaterial({ color: 0x2c3c37, transparent: true, opacity: 0.27, roughness: 0.03, metalness: 0.1, envMapIntensity: 1.4, side: THREE.DoubleSide, depthWrite: false }), 'glass', true);
  const proxy = new THREE.MeshBasicMaterial({ color: 0x000000 });

  const all = { ballast, sleeper, concrete, slab, granite, grass, props, propsOver, glass, signs, wire, lrvBody, lrvGlass, proxy };
  return {
    U,
    ...all,
    update(camera, renderer, night) {
      U.uTProj.value.copy(camera.projectionMatrix);
      U.uNight.value = night;
      const s = renderer.getDrawingBufferSize(_sz);
      U.uRes.value.set(s.x, s.y);
    },
    dispose() {
      for (const m of Object.values(all)) m.dispose();
    },
  };
}
const _sz = new THREE.Vector2();
