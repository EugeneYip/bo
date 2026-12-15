// 200 Clarendon (Hancock Tower): 241 m mirror-glass rhomboid with V-notched short ends. The
// curtain wall is shaded per pixel: a grid of 1.5 x 4 m lights with slim mullions (box-filtered, so
// it never shimmers at distance), each light set slightly askew and bowed (oil canning) so the
// reflected sky and clouds break up panel by panel, a reflectance that rises with Fresnel toward
// grazing, a faint per-panel tint, and the city below the horizon reflected dark. The reflection
// samples the sky as the eye sees it (clouds included), not the dimmed lighting capture.

const HK_HEAD = /* glsl */ `
uniform samplerCube uHkRefl;
uniform float uHkDim;
float hkI(float u, float w) { return floor(u) * w + min(fract(u), w); }
float hkLine(float x, float w, float fw) {
  float a = x + w * 0.5 - fw * 0.5;
  return (hkI(a + fw, w) - hkI(a, w)) / fw;
}
`;

const HK_FRAG = /* glsl */ `
#ifndef FLAT_SHADED
{
  vec3 Ng = normalize(inverseTransformDirection(normalize(vNormal) * faceDirection, viewMatrix));
  vec3 Vw = normalize(cameraPosition - vLmW);
  vec3 Th = normalize(vec3(-Ng.z, 0.0, Ng.x) + vec3(1e-5, 0.0, 0.0));
  vec2 pc = vec2(dot(vLmW.xz, Th.xz) / 1.52, vLmW.y / 3.96);
  vec2 cell = floor(pc), f = fract(pc);
  float r1 = lmHash(cell + 0.37), r2 = lmHash(cell.yx * 1.31 + 7.1), r3 = lmHash(cell * 0.71 + 13.7);
  vec2 fw = max(fwidth(pc), vec2(1e-4));
  // the reflection stays continuous across the lights: only a broad, slow warp bends reflected
  // clouds (no per-light tilt, which stair-steps the image pane by pane); a faint bow inside each
  // light survives at close range only
  float nearK = 1.0 - smoothstep(0.02, 0.08, max(fw.x, fw.y));
  vec2 warp = vec2(lmNoise(pc * vec2(0.11, 0.06)), lmNoise(pc * vec2(0.06, 0.09) + 5.3)) - 0.5;
  vec2 bow = sin(f * 3.14159) - 0.64;
  vec2 tilt = warp * 0.03 + nearK * bow * vec2(0.006, 0.004);
  vec3 Np = normalize(Ng + Th * tilt.x + vec3(0.0, tilt.y, 0.0));
  vec3 R = reflect(-Vw, Np);
  // the live sky (clouds included), softened by four taps across the light's own waviness so it
  // reads as a reflection in glass, not as a painted cloud
  vec3 Rs = normalize(vec3(R.x, max(R.y, 0.02), R.z));
  vec3 Tb = normalize(cross(Rs, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
  vec3 Bb = cross(Tb, Rs);
  float bl = 0.028;
  vec3 sky = 0.25 * (textureCube(uHkRefl, normalize(Rs + Tb * bl)).rgb + textureCube(uHkRefl, normalize(Rs - Tb * bl)).rgb
    + textureCube(uHkRefl, normalize(Rs + Bb * bl)).rgb + textureCube(uHkRefl, normalize(Rs - Bb * bl)).rgb);
  sky = mix(sky, vec3(0.05, 0.06, 0.07) + sky * 0.22, smoothstep(0.02, -0.3, R.y)) * uHkDim;
  float NdV = clamp(dot(Np, Vw), 0.0, 1.0);
  float F = 0.3 + 0.7 * pow(1.0 - NdV, 5.0);
  // per-light tone: each pane sits a touch off true, so neighbours reflect a little lighter or darker
  // (whole lights, never strips); it holds to a few pixels a light and fades before it could alias
  float toneK = 1.0 - smoothstep(0.12, 0.34, max(fw.x, fw.y));
  vec3 tint = mix(vec3(0.91, 0.96, 1.02), mix(vec3(0.88, 0.95, 1.04), vec3(0.96, 0.97, 0.98), r3) * (0.86 + 0.26 * r1), toneK);
  // a box filter about one period wide still beats against the grid (moire): each axis settles to
  // its true average before that
  float gx = mix(hkLine(pc.x, 0.06, fw.x), 0.06, smoothstep(0.3, 0.7, fw.x));
  float gy = mix(hkLine(pc.y, 0.04, fw.y), 0.04, smoothstep(0.3, 0.7, fw.y));
  float grid = 1.0 - (1.0 - gx) * (1.0 - gy);
  vec3 glass = outgoingLight * (1.0 - F) + sky * tint * F;
  // brushed aluminum mullions: a lighter, matte grey that picks up the sky diffusely
  vec3 mull = vec3(dot(sky, vec3(0.3, 0.4, 0.3))) * vec3(0.52, 0.55, 0.58) + outgoingLight * 0.6 + vec3(0.02);
  outgoingLight = mix(glass, mull, grid);
  // offices lit after dark (whole floors in runs)
  float lit = step(0.6, lmHash(vec2(cell.y * 3.7, floor(cell.x / 7.0) + 0.5))) * step(0.22, r2);
  outgoingLight += vec3(1.0, 0.93, 0.8) * 0.85 * lit * uLmNight * (1.0 - grid) * (1.0 - F);
}
#endif
`;

export default function build(b) {
  const L = b.lib;
  const ctx = b.ctx;
  L.define('hk_glass', {
    color: 0x1b2833,
    rough: 0.38,
    metal: 0,
    macro: 0,
    shaderKey: 'hk',
    fragHead: HK_HEAD,
    uniforms: { uHkRefl: { get value() { return ctx.sky?.reflCube ?? ctx.sky?.envCube ?? null; } }, uHkDim: { value: 1 } },
    onShader: (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${HK_FRAG}\n#include <opaque_fragment>`);
    },
    prepare: (m) => {
      m.envMapIntensity = 0.35;
    },
  });
  const H = 241;
  const plan = notchedRhombus();
  b.prism(plan, 0, H, 'hk_glass', { caps: 'none' });
  // the notches: the same curtain wall (lights, mullions, offices lit after dark), but its glass
  // sees mostly the opposite notch face, so it reflects about half as much sky and reads darker
  L.variant('hk_glass', 'hk_notch', { color: 0x141c24, uniforms: { uHkRefl: { get value() { return ctx.sky?.reflCube ?? ctx.sky?.envCube ?? null; } }, uHkDim: { value: 0.5 } } });
  for (const k of [2, 7]) {
    const n = [plan[k], plan[k + 1], plan[k + 2]];
    for (let i = 0; i < 2; i++) {
      const [ax, az] = n[i], [bx, bz] = n[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const ry = Math.atan2(-(bz - az), bx - ax);
      // one quad each way, 4 cm along its own normal: the one facing out sits in front of the
      // glass, the other ends up inside the tower and is never seen
      for (const r of [ry, ry + Math.PI]) b.quad(len, H, 'hk_notch', { x: (ax + bx) / 2 + Math.sin(r) * 0.04, y: H / 2, z: (az + bz) / 2 + Math.cos(r) * 0.04, ry: r, tier: 'base' });
    }
  }
  b.prism(plan.map(([x, z]) => [x * 0.985, z * 0.95]), H - 0.01, H + 0.6, 'steelDark', { caps: 'top' });
  // dark recessed lobby band and plaza
  b.prism(plan.map(([x, z]) => [x * 0.97, z * 0.92]), 0, 7, 'glassDark', { caps: 'none', tier: 'mid' });
  b.box(84, 0.2, 34, 'granite', { y0: 0 });
  // colliders along the parallelogram (approximate: three rotated boxes)
  b.collider(0, H / 2, 0, 30, H / 2, 12.5, 0);
  b.collider(30, 20, 0, 6, 20, 9, 0);
  b.collider(-30, 20, 0, 6, 20, 9, 0);
  return { lod: { near: 120, mid: 900, cull: 6000 } };
}

function notchedRhombus() {
  // parallelogram 76 x 26 sheared 12 m (the ends run at a sharp angle), with a deep V notch
  // centred on each short end
  const A = [-38, 13], B2 = [26, 13], C = [38, -13], D = [-26, -13];
  const notch = (p, q) => {
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const len = Math.hypot(dx, dz);
    const ux = dx / len, uz = dz / len;
    // inward normal (toward the origin)
    let nx = -uz, nz = ux;
    if (nx * -mx + nz * -mz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const hw = 3.4;
    return [[mx - ux * hw, mz - uz * hw], [mx + nx * 3.6, mz + nz * 3.6], [mx + ux * hw, mz + uz * hw]];
  };
  return [A, B2, ...notch(B2, C), C, D, ...notch(D, A)];
}
