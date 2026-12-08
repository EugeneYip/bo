import * as THREE from 'three';
import { faceTexture, fabricTexture } from './headgen.js';
import { NB, B } from './skeleton.js';

// Human materials. One MeshStandardMaterial-based shader for every procedural human:
//   * per-vertex palette REGION (skin, hair, top, bottom, shoes...) -> per-instance colors
//   * per-vertex MATERIAL id -> procedural fabric detail (denim twill, knit ribs, wool, nylon, leather),
//     roughness/metalness, screen-space bump
//   * projected face texture (eyes, brows, lips, lash lines) and wet eyes
//   * baked SDF ambient occlusion
// Two skinning paths:
//   'skinned' : THREE.SkinnedMesh (player) — palette from uniforms.
//   'crowd'   : InstancedBufferGeometry; bone matrices + palette per instance live in a float
//               texture (one row per pedestrian) and are applied in the vertex shader.

export const ROW = { XFORM: 0, PAL: 3, MISC: 13, BONES: 16 };
export const ROW_W = ROW.BONES + NB * 3;

const VERT_PARS = /* glsl */ `
attribute vec4 aInfo;
attribute float aOpt;
varying vec4 vInfo;
flat varying vec2 vMR; // region + material, constant per triangle
varying vec3 vPal;
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vSkinC;
varying vec4 vHairC;
varying vec3 vIrisC;
varying float vPlaid;
float hHidden;
vec3 fixedRegion(float r, vec3 fallback) {
  if (r > 12.5) return vec3(0.05, 0.09, 0.14);
  if (r > 11.5) return vec3(0.55, 0.56, 0.58);
  if (r > 10.5) return vec3(0.82, 0.81, 0.78);
  if (r > 9.5) return vec3(0.025, 0.025, 0.028);
  return fallback;
}
float optVisible(float opt, float mask) {
  if (opt < 0.5) return 1.0;
  return mod(floor(mask / exp2(opt - 1.0) + 0.001), 2.0);
}
#ifdef HUMAN_CROWD
  attribute float aRow;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  uniform highp sampler2D uBones;
  uniform vec3 uBind[${NB}];
  vec4 rowTex(int r, int t) { return texelFetch(uBones, ivec2(t, r), 0); }
  vec3 xfp(vec4 a, vec4 b, vec4 c, vec3 p) { return vec3(dot(a.xyz, p) + a.w, dot(b.xyz, p) + b.w, dot(c.xyz, p) + c.w); }
  vec3 xfn(vec4 a, vec4 b, vec4 c, vec3 n) { return vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n)); }
  void crowdSkin(out vec3 pos, out vec3 nrm) {
    int r = int(aRow + 0.5);
    pos = vec3(0.0); nrm = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      float w = skinWeight[k];
      if (w <= 0.0) continue;
      int bi = int(skinIndex[k] + 0.5);
      int t = ${ROW.BONES} + bi * 3;
      vec4 a = rowTex(r, t), b = rowTex(r, t + 1), c = rowTex(r, t + 2);
      vec3 bp = uBind[bi];
#ifdef HUMAN_HEAD
      // heads are sculpted on the canonical rig: re-seat neck/chest-bound hair on this body
      if (bi == ${B.neck}) bp -= rowTex(r, ${ROW.MISC + 1}).xyz;
      else if (bi == ${B.chest}) bp -= rowTex(r, ${ROW.MISC + 2}).xyz;
#endif
      pos += w * xfp(a, b, c, position - bp);
      nrm += w * xfn(a, b, c, normal);
    }
    vec4 a = rowTex(r, 0), b = rowTex(r, 1), c = rowTex(r, 2);
    pos = xfp(a, b, c, pos);
    nrm = normalize(xfn(a, b, c, nrm));
    hHidden = 1.0 - optVisible(aOpt, rowTex(r, ${ROW.MISC}).x);
  }
  void crowdVaryings() {
    int r = int(aRow + 0.5);
    float region = aInfo.x;
    vec3 pal = region < 9.5 ? rowTex(r, ${ROW.PAL} + int(region + 0.5)).rgb : vec3(1.0);
    vPal = fixedRegion(region, pal) * aInfo.w;
    vSkinC = rowTex(r, ${ROW.PAL}).rgb;
    vHairC = rowTex(r, ${ROW.PAL} + 1);
    vIrisC = rowTex(r, ${ROW.PAL} + 8).rgb;
    vPlaid = rowTex(r, ${ROW.MISC}).y;
  }
#else
  uniform vec4 uPalette[10];
  uniform vec4 uMisc;
#endif
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uFab;
uniform sampler2D uFace;
uniform vec3 uHeadBind;
varying vec4 vInfo;
flat varying vec2 vMR; // region + material, constant per triangle
varying vec3 vPal;
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vSkinC;
varying vec4 vHairC;
varying vec3 vIrisC;
varying float vPlaid;
float hBump;
float hSkin;
float hRough;
float hMetal;
vec3 hEmissive;
vec4 fabTri(vec3 p, vec3 n, float s) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= (w.x + w.y + w.z + 1e-5);
  return texture2D(uFab, p.yz * s) * w.x + texture2D(uFab, p.xz * s) * w.y + texture2D(uFab, p.xy * s) * w.z;
}
#ifndef HUMAN_CROWD
// The hero's sweater is a fisherman knit sized to read at play distance: rope cables up the front
// and back and down the outside of each sleeve, purl ditches beside them, moss stitch between, and
// vertical ribbing on the hem band, cuffs and neck. Coordinates are the bind pose of the shared
// male rig (arms hanging along (0.643, -0.766) with their axis at w = 1.052, z = 0.006).
float heroRope(float a, float v) {
  float s = 0.21 * sin(6.2832 * v), c = cos(6.2832 * v);
  float d1 = (a - s) / 0.23, d2 = (a + s) / 0.23;
  float h1 = sqrt(max(0.0, 1.0 - d1 * d1)), h2 = sqrt(max(0.0, 1.0 - d2 * d2));
  float crossing = 1.0 - smoothstep(0.0, 0.16, abs(s));
  float over1 = smoothstep(0.3, -0.3, c); // a rope: the strand moving toward -a always passes over
  h1 *= 1.0 - 0.55 * crossing * (1.0 - over1);
  h2 *= 1.0 - 0.55 * crossing * over1;
  return max(h1, h2);
}
void heroColumn(float u, float v, float c, float w, float per, inout float cab, inout float inside, inout float ditch) {
  float a = (u - c) / w;
  float m = abs(a);
  if (m < 0.5) { cab = max(cab, heroRope(a, v / per)); inside = 1.0; }
  float e = (m - 0.5) * w;
  ditch = max(ditch, smoothstep(0.0, 0.0015, e) * smoothstep(0.011, 0.0085, e));
}
float heroKnit(vec3 p, vec3 n, bool rib, out float ao) {
  float fw = length(fwidth(p));
  float fine = 1.0 - smoothstep(0.0009, 0.0026, fw); // stitch grain only while a stitch spans pixels
  float ax = abs(p.x);
  float ua = 0.643 * ax - 0.766 * p.y, wv = 0.766 * ax + 0.643 * p.y;
  vec2 sq = vec2(wv - 1.052, p.z - 0.006);
  bool onSleeve = length(sq) < 0.075 && ua > -0.93;
  if (rib) {
    float arc = p.y < 1.05 ? atan(p.x, p.z) * 0.15 : onSleeve ? atan(sq.y, sq.x) * 0.042 : atan(p.x, p.z - 0.012) * 0.065;
    float r = pow(abs(sin(arc * 3.1416 / 0.0042)), 0.6);
    ao = 0.84 + 0.12 * r * fine;
    return 0.4 + 0.45 * r * fine;
  }
  float cab = 0.0, inside = 0.0, ditch = 0.0, across, along;
  if (onSleeve) {
    across = atan(sq.y, sq.x) * 0.045; // arc length around the sleeve, 0 on its outside
    along = ua;
    heroColumn(across, along, 0.0, 0.042, 0.05, cab, inside, ditch);
  } else {
    float face = smoothstep(0.3, 0.6, abs(n.z)); // cabled front and back panels, moss on the sides
    across = face > 0.5 ? p.x : p.z;
    along = p.y;
    if (face > 0.5) {
      heroColumn(p.x, along, 0.0, 0.058, 0.06, cab, inside, ditch);
      heroColumn(ax, along + 0.03, 0.097, 0.044, 0.05, cab, inside, ditch);
    }
  }
  float moss = 0.5 + 0.5 * sin(across * 3.1416 / 0.0045) * sin(along * 3.1416 / 0.0045);
  float grain = 0.85 + 0.15 * sin((along + abs(across) * 0.6) * 3.1416 / 0.0042) * fine; // V stitches
  if (inside > 0.5) {
    ao = (0.68 + 0.38 * cab) * grain;
    return 0.12 + 0.88 * cab * grain;
  }
  ao = (1.0 - 0.3 * ditch) * (0.95 + 0.06 * moss * fine);
  return 0.3 - 0.22 * ditch + 0.1 * moss * fine;
}
#endif
vec3 hPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir) {
  vec3 vSigmaX = dFdx(surf_pos.xyz);
  vec3 vSigmaY = dFdy(surf_pos.xyz);
  vec3 R1 = cross(vSigmaY, surf_norm);
  vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}
vec3 humanSurface() {
  int mat = int(vMR.y + 0.5);
  vec3 col = vPal;
  hRough = 0.8; hMetal = 0.0; hBump = 0.0; hEmissive = vec3(0.0); hSkin = 0.0;
  vec3 p = vRest, n = normalize(vRestN);
  if (mat == 0 || mat == 1 || mat == 16) { // skin / face (16: coarse LOD face, eyes painted)
    vec4 f = fabTri(p, n, 9.0);
    vec4 f2 = fabTri(p, n, 2.3);
    col *= (0.96 + 0.08 * f.r) * (0.93 + 0.14 * f2.g) * 0.86; // pores + blotchy mottling, a touch darker
    hRough = 0.58 + 0.1 * f.r;
    hBump = f.r * 0.0002;
    hSkin = 1.0;
    if (mat >= 1) {
      col *= mix(1.0, 1.0 / max(vInfo.w, 0.35), 0.2);
      vec3 lp = p - uHeadBind;
      vec2 uv = vec2((lp.x + 0.075) / 0.15, (lp.y + 0.045) / 0.19);
      float front = smoothstep(-0.02, -0.065, lp.z) * step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
      float v = floor(vHairC.a + 0.5);
      float ex = clamp(vHairC.a - v, -0.45, 0.45); // per-person expression: + brighter (brows up, smile), - stern
      vec2 vo = vec2(mod(v, 2.0), floor(v / 2.0));
      vec2 uva = (clamp(uv, 0.003, 0.997) + vo) * 0.5;
      vec4 ft = texture2D(uFace, uva) * front;
      // brows: raised for a friendly face, lowered and pinched toward the nose for a stern one
      float bdy = ex * 0.006 + min(ex, 0.0) * 0.008 * (1.0 - smoothstep(0.012, 0.045, abs(lp.x)));
      float browG = texture2D(uFace, (clamp(uv - vec2(0.0, bdy / 0.19), 0.003, 0.997) + vo) * 0.5).g * front;
      float browZone = smoothstep(0.084, 0.09, lp.y);
      float hairG = mix(ft.g, browG, browZone);
      vec3 skin = col;
      col *= 1.0 - 0.72 * ft.r;
      // mouth corners turn up (smile) or down
      float cy = 0.0115 + ex * 0.008;
      float corner = exp(-pow((abs(lp.x) - 0.0228) / 0.0026, 2.0) - pow((lp.y - cy) / 0.0019, 2.0)) * front;
      col *= 1.0 - 0.32 * corner;
      col *= 1.0 + 0.05 * max(ex, 0.0) * exp(-pow((abs(lp.x) - 0.038) / 0.012, 2.0) - pow((lp.y - 0.04) / 0.012, 2.0)) * front;
      vec3 lip = skin * mix(vec3(0.74, 0.44, 0.42), vec3(0.76, 0.34, 0.4), step(1.5, v) * step(v, 2.5));
      col = mix(col, lip, ft.b);
      // read from across the street: brows a little heavier and the eye sockets deeper the
      // farther the face is (at a few meters the painted detail carries on its own)
      float far = smoothstep(3.5, 13.0, length(vViewPosition));
      col = mix(col, vHairC.rgb * mix(0.55, 0.42, far), clamp(hairG * (1.0 + 0.7 * far * browZone), 0.0, 1.0));
      float sock = exp(-pow((abs(lp.x) - 0.031) / 0.019, 2.0) - pow((lp.y - 0.073) / 0.0105, 2.0)) * front;
      float underBrow = exp(-pow((abs(lp.x) - 0.03) / 0.022, 2.0) - pow((lp.y - 0.086) / 0.006, 2.0)) * front;
      col *= 1.0 - (0.1 + 0.26 * far) * sock - 0.12 * far * underBrow;
      // the jaw shades the neck below it; the collar adds a contact shadow at the base of the neck
      float jy = -0.026 + abs(lp.x) * 0.3;
      float neck = smoothstep(jy, jy - 0.012, lp.y) * step(lp.z, 0.03);
      col *= 1.0 - 0.3 * neck * (1.0 - 0.55 * smoothstep(jy - 0.02, jy - 0.08, lp.y));
      col *= 1.0 - 0.28 * smoothstep(-0.105, -0.16, lp.y);
      if (mat == 16) {
        // eyes painted on the closed-over sockets: almond opening, sclera, iris with a limbal ring,
        // pupil and a catchlight, all edges antialiased per pixel so they stay crisp up close
        float eS = abs(v - 2.0) < 0.5 ? 0.95 : 1.0;
        float ax = abs(lp.x) - 0.031 * eS, ey = lp.y - 0.077 * eS;
        float e = clamp(1.0 - (ax / 0.0148) * (ax / 0.0148), 0.0, 1.0);
        float aa = max(fwidth(lp.y), 0.00025);
        float lid = min(0.0041 * e + ax * 0.02 - ey, ey + 0.0052 * e - ax * 0.03);
        float open = smoothstep(-aa, aa, lid) * step(0.001, e) * front;
        float ir = length(vec2(ax, ey));
        vec3 sclera = vec3(0.7, 0.66, 0.62) * (1.0 - 0.35 * smoothstep(0.4, 1.0, abs(ax) / 0.0148)) * (1.0 - 0.35 * smoothstep(0.0, 0.0045, ey));
        vec3 irisC = vIrisC * (0.6 + 0.4 * sin(atan(ey, ax) * 23.0) * 0.5) * (1.0 - 0.55 * smoothstep(0.0045, 0.0062, ir));
        vec3 eyeC = mix(irisC, sclera, smoothstep(0.0063 - aa, 0.0063 + aa, ir));
        eyeC = mix(vec3(0.015), eyeC, smoothstep(0.0024 - aa, 0.0024 + aa, ir));
        col = mix(col, eyeC, open);
        float glint = (1.0 - smoothstep(0.0006, 0.0006 + 2.0 * aa, length(vec2(ax - 0.0024 * sign(lp.x), ey - 0.0026)))) * open;
        hEmissive += vec3(0.8, 0.83, 0.9) * glint * 0.7;
        hRough = mix(hRough, 0.12, open);
      }
      hRough = mix(hRough, 0.4, ft.b);
    }
  } else if (mat == 3) { // eye
    vec3 lp = p - uHeadBind;
    vec2 uv = vec2((lp.x + 0.075) / 0.15, (lp.y + 0.045) / 0.19);
    vec4 ft = texture2D(uFace, clamp(uv, 0.003, 0.997) * 0.5);
    float eS = abs(floor(vHairC.a + 0.5) - 2.0) < 0.5 ? 0.95 : 1.0;
    // sclera is never paper white: it dims toward the corners and under the upper lid
    vec2 ed = vec2((abs(lp.x) - 0.031 * eS) / 0.0148, (lp.y - 0.077 * eS) / 0.0045);
    vec3 sclera = vec3(0.68, 0.64, 0.6) * (1.0 - 0.38 * smoothstep(0.3, 1.0, abs(ed.x)) - 0.3 * smoothstep(-0.1, 1.0, ed.y));
    vec3 iris = vIrisC * (0.55 + 0.7 * ft.r);
    col = ft.a > 0.75 ? sclera : (ft.a > 0.3 ? iris : vec3(0.01));
    col = mix(col, sclera, smoothstep(0.62, 0.9, ft.a));
    col *= mix(1.0, 1.0 / max(vInfo.w, 0.35), 0.6);
    hRough = 0.06;
    // catchlight: a small fixed glint up and to the side of each iris keeps the eyes alive in shade
    float ex = lp.x < 0.0 ? -0.031 * eS : 0.031 * eS;
    float glint = 1.0 - smoothstep(0.0008, 0.0018, length(lp.xy - vec2(ex + 0.0034, 0.077 * eS + 0.0038)));
    hEmissive += vec3(0.85, 0.88, 0.95) * glint * 0.9;
  } else if (mat == 2) { // hair: strands combed back over the crown, falling vertically below
    vec3 hp = p - uHeadBind;
    float aZ = atan(hp.x, hp.y - 0.02), aY = atan(hp.x, hp.z);
    float top = smoothstep(0.06, 0.11, hp.y);
    vec2 uvA = vec2(aZ * 3.4, hp.z * 1.6), uvB = vec2(aY * 3.4, hp.y * 1.2);
    vec4 f = mix(texture2D(uFab, uvB), texture2D(uFab, uvA), top);
    vec4 g = mix(texture2D(uFab, uvB * vec2(3.1, 0.3) + 0.37), texture2D(uFab, uvA * vec2(3.1, 0.3) + 0.37), top);
    float s = f.r * 0.55 + g.r * 0.45;
    col *= 0.5 + 0.95 * s;
    hRough = 0.3 + 0.32 * (1.0 - s);
    hBump = s * 0.0011;
  } else if (mat == 4) { // cotton
    vec4 f = fabTri(p, n, 14.0);
    col *= 0.93 + 0.1 * (f.a - 0.5) + 0.1 * (f.r - 0.5);
    hRough = 0.88; hBump = f.a * 0.00028;
  } else if (mat == 5) { // denim
    vec4 f = fabTri(p, n, 5.5);
    col *= 0.8 + 0.42 * f.g;
    col = mix(col, col * vec3(1.1, 1.12, 1.2), f.r * 0.25);
    hRough = 0.84; hBump = f.g * 0.00045;
  } else if (mat == 6) { // wool
    vec4 f = fabTri(p, n, 7.0);
    col *= 0.9 + 0.2 * (f.r - 0.5) + 0.06 * f.a;
    hRough = 0.95; hBump = f.r * 0.00035;
  } else if (mat == 7 || mat == 11) { // nylon (puffers, shells) / cotton-twill jacket
    vec4 f = fabTri(p, n, mat == 7 ? 18.0 : 6.0);
    if (mat == 7) { col *= 0.97 + 0.06 * f.a; hRough = 0.3 + 0.1 * f.r; hBump = f.a * 0.00012; }
    else { col *= 0.92 + 0.16 * f.g; hRough = 0.72; hBump = f.g * 0.00032; }
    // front zipper
    if (vMR.x > 1.5 && vMR.x < 2.5 && abs(p.x) < 0.0045 && p.z < -0.03 && p.y > 0.6) {
      col = mix(vec3(0.03), vec3(0.35), step(0.5, fract(p.y * 380.0)) * step(abs(p.x), 0.0028));
      hMetal = 0.6; hRough = 0.35;
    }
  } else if (mat == 8) { // leather
    vec4 f = fabTri(p, n, 11.0);
    col *= 0.94 + 0.12 * (f.r - 0.5);
    hRough = 0.34 + 0.3 * f.r; hBump = f.r * 0.00022;
  } else if (mat == 9) { // rubber
    vec4 f = fabTri(p, n, 20.0);
    hRough = 0.7; hBump = f.r * 0.0002;
  } else if (mat == 10 || mat == 17) { // knit (17: rib-knit hem bands, cuffs and necks)
    vec4 f = fabTri(p, n, 6.5);
#ifndef HUMAN_CROWD
    float kao;
    float kh = heroKnit(p, n, mat == 17, kao);
    col *= kao * (0.93 + 0.14 * fabTri(p, n, 2.2).r) * (0.94 + 0.1 * f.b); // heathered yarn
    hRough = 0.97; hBump = kh * (mat == 17 ? 0.0012 : 0.0032) + f.b * 0.0003;
#else
    col *= (0.78 + 0.36 * f.b) * (mat == 17 ? 0.9 : 1.0);
    hRough = 0.97; hBump = f.b * 0.0011;
#endif
  } else if (mat == 12) { // canvas
    vec4 f = fabTri(p, n, 9.0);
    col *= 0.9 + 0.18 * f.a;
    hRough = 0.85; hBump = f.a * 0.0004;
  } else if (mat == 13) { // plastic
    hRough = 0.32;
  } else if (mat == 14) { // metal
    hRough = 0.28; hMetal = 1.0;
  } else if (mat == 15) { // paper
    hRough = 0.65;
  }
  int reg = int(vMR.x + 0.5);
  if (reg == 2 || reg == 4) {
    // cloth folds: bunching rings along the sleeves, at the waist, knees and ankles, and vertical
    // drape below the waist (bind-pose coordinates, arms at 40 degrees)
    float nz = texture2D(uFab, p.xz * 1.3 + p.y * 0.7).g;
    float sleeve = smoothstep(0.17, 0.24, abs(p.x)) * step(0.95, p.y);
    float ua = dot(vec2(abs(p.x), p.y), vec2(0.643, -0.766));
    float wS = sin(ua * 70.0 + nz * 6.0) * sleeve * (0.6 + 0.4 * sin(ua * 9.0));
    float knee = reg == 4 ? exp(-pow((p.y - 0.5) / 0.08, 2.0)) + 0.6 * exp(-pow((p.y - 0.13) / 0.06, 2.0)) : 0.0;
    float wL = sin(p.y * 85.0 + nz * 7.0) * knee;
    float drape = reg == 2 ? smoothstep(0.95, 0.8, p.y) * (1.0 - sleeve) : 0.0;
    float wD = sin(atan(p.x, p.z) * 14.0 + nz * 3.0) * drape;
    float wW = reg == 2 ? exp(-pow((p.y - 1.02) / 0.05, 2.0)) * sin(p.y * 120.0 + nz * 5.0) * 0.6 : 0.0;
    float wJ = 0.0;
    if (reg == 4) {
      float ax = abs(p.x);
      float frontS = smoothstep(0.01, -0.03, p.z), backS = smoothstep(-0.01, 0.03, p.z);
      // whiskers radiating from the crotch, honeycomb creases behind the knee, stacking at the hem
      float wh = sin((p.y + (ax - 0.04) * 0.7) * 170.0 + nz * 4.0) * exp(-pow((p.y - 0.8) / 0.045, 2.0)) * frontS * smoothstep(0.02, 0.07, ax);
      float hc = sin(p.y * 150.0 + (ax - 0.1) * 70.0 + nz * 5.0) * exp(-pow((p.y - 0.47) / 0.04, 2.0)) * backS;
      float st = sin(p.y * 120.0 + nz * 9.0 + sin(atan(p.x - sign(p.x) * 0.1, p.z) * 3.0) * 1.5) * exp(-pow((p.y - 0.14) / 0.055, 2.0));
      float tw = sin(atan(p.x - sign(p.x) * 0.1, p.z) * 5.0 + p.y * 9.0 + nz * 2.0) * smoothstep(0.75, 0.6, p.y) * smoothstep(0.1, 0.25, p.y) * 0.5;
      wJ = wh * 0.8 + hc * 0.7 + st * 1.1 + tw;
      if (mat == 5) col *= 1.0 + 0.09 * clamp(wJ, -1.0, 1.0); // denim fades along the crease ridges
    }
    hBump += (wS * 0.5 + wL * 0.6 + wD * 0.9 + wW + wJ) * 0.0011;
    col *= 1.0 + 0.05 * (wS + wL + wD);
#ifndef HUMAN_CROWD
    if (reg == 2) {
      // the hero's sweater: bunched creases inside the elbow, drag folds from the armpits toward the
      // waist, and the body blousing over the hem rib in loose vertical gathers
      float ax = abs(p.x);
      float ua2 = 0.643 * ax - 0.766 * p.y, wv2 = 0.766 * ax + 0.643 * p.y;
      float th = atan(p.z - 0.006, wv2 - 1.052); // -pi/2: the front of the arm (elbow crease)
      float elbow = sleeve * exp(-pow((ua2 + 0.667) / 0.055, 2.0)) * exp(-pow((th + 1.57) / 1.0, 2.0));
      float wE = sin(ua2 * 150.0 + nz * 4.0 + th * 1.5) * elbow;
      float pit = (1.0 - sleeve) * smoothstep(0.08, 0.15, ax) * smoothstep(1.0, 1.22, p.y) * smoothstep(1.38, 1.28, p.y);
      float wP = sin((p.y - (ax - 0.15) * 1.4) * 70.0 + nz * 3.0) * pit;
      float blouse = smoothstep(0.93, 0.955, p.y) * smoothstep(1.04, 0.97, p.y) * (1.0 - sleeve);
      float wB = sin(atan(p.x, p.z) * 17.0 + nz * 4.0) * blouse;
      hBump += (wE * 1.2 + wP * 0.8 + wB) * 0.0024 + (wS * 0.5 + wD * 0.9 + wW) * 0.0016;
      col *= 1.0 + 0.08 * (wE + wP + wB) + 0.04 * (wS + wD);
    } else {
      // the hero's jeans: the same creases cut deeper (seen at arm's length, not across the street)
      hBump += (wJ + wL * 0.6) * 0.0016;
      col *= 1.0 + 0.05 * clamp(wJ, -1.0, 1.0);
    }
#endif
    if (vPlaid > 0.5 && reg == 2) {
      // flannel plaid: overlapping darker bands and a thin light overcheck
      float u = fract(p.x * 8.0 + 0.5), v = fract(p.y * 8.0);
      col *= 1.0 - 0.24 * (smoothstep(0.34, 0.3, u) + smoothstep(0.34, 0.3, v));
      col = mix(col, col * 1.45 + 0.03, 0.4 * max(smoothstep(0.03, 0.015, abs(u - 0.66)), smoothstep(0.03, 0.015, abs(v - 0.66))));
    }
  }
  if (vMR.x > 12.5) hEmissive = vec3(0.12, 0.3, 0.55);
  return col;
}
`;

function patchCommon(shader, mode) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
    .replace(
      '#include <begin_vertex>',
      mode === 'crowd'
        ? `vec3 transformed = cPos;\n crowdVaryings();`
        : `#include <begin_vertex>\n { float region = aInfo.x; vec3 pal = region < 9.5 ? uPalette[int(region + 0.5)].rgb : vec3(1.0); vPal = fixedRegion(region, pal) * aInfo.w; vSkinC = uPalette[0].rgb; vHairC = uPalette[1]; vIrisC = uPalette[8].rgb; vPlaid = 0.0; hHidden = 1.0 - optVisible(aOpt, uMisc.x); }`,
    )
    .replace('#include <project_vertex>', `#include <project_vertex>\n vInfo = aInfo; vMR = aInfo.xy; vRest = position; vRestN = normal;\n if (hHidden > 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`);
  if (mode === 'crowd') {
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 cPos, cNrm; crowdSkin(cPos, cNrm);\n vec3 objectNormal = cNrm;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
    // anything right at the lens (a pedestrian brushing past the camera) dissolves with screen-door
    // dithering instead of filling the frame
    .replace(
      '#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n { float fadeN = smoothstep(0.3, 1.1, length(vViewPosition)); if (fadeN < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > fadeN) discard; }',
    )
    .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = humanSurface();')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = hRough;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = hMetal;')
    .replace(
      '#include <normal_fragment_maps>',
      '#include <normal_fragment_maps>\n { float fadeB = smoothstep(14.0, 2.5, -vViewPosition.z); vec2 dH = vec2(dFdx(hBump), dFdy(hBump)) * fadeB; normal = hPerturb(-vViewPosition, normal, dH, faceDirection); }',
    )
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += hEmissive;')
    .replace(
      '#include <aomap_fragment>',
      '#include <aomap_fragment>\n { float hRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);' +
        // characters get a stronger share of the sky light plus a cool rim, so a figure standing in a
        // shadowed doorway still reads as a person (scales with the ambient, so nights stay dark)
        ' reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (mix(1.5, 1.22, hSkin) + 0.9 * hRim) + diffuseColor.rgb * vec3(0.78, 0.84, 1.0) * (mix(0.06, 0.03, hSkin) + 0.22 * hRim); reflectedLight.indirectSpecular *= mix(1.0, 0.6, hSkin); }' +
        '\n { float hAO = mix(1.0, vInfo.z, 0.75); reflectedLight.indirectDiffuse *= hAO; reflectedLight.indirectSpecular *= hAO; reflectedLight.directDiffuse *= mix(1.0, hAO, 0.45); reflectedLight.directSpecular *= hAO; }',
    );
}

/** Material for a THREE.SkinnedMesh human (player / hero characters). */
export function createSkinnedHumanMaterial(palette, headBind) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
  const uniforms = {
    uPalette: { value: palette },
    uMisc: { value: new THREE.Vector4(0, 0, 0, 0) },
    uFab: { value: fabricTexture() },
    uFace: { value: faceTexture() },
    uHeadBind: { value: new THREE.Vector3(...headBind) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchCommon(shader, 'skinned');
  };
  mat.customProgramCacheKey = () => 'human-skinned-v1';
  mat.userData.uniforms = uniforms;
  return mat;
}

/** Material + shadow depth material for GPU-skinned instanced crowds. */
export function createCrowdMaterials(boneTex, bind, headBind, isHead = false) {
  const bindArr = [];
  for (let i = 0; i < NB; i++) bindArr.push(new THREE.Vector3(bind[i * 3], bind[i * 3 + 1], bind[i * 3 + 2]));
  const uniforms = {
    uBones: { value: boneTex },
    uBind: { value: bindArr },
    uFab: { value: fabricTexture() },
    uFace: { value: faceTexture() },
    uHeadBind: { value: new THREE.Vector3(...headBind) },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
  mat.defines = isHead ? { HUMAN_CROWD: '', HUMAN_HEAD: '' } : { HUMAN_CROWD: '' };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchCommon(shader, 'crowd');
  };
  mat.customProgramCacheKey = () => (isHead ? 'human-crowd-head-v1' : 'human-crowd-v1');
  const depth = new THREE.MeshDepthMaterial();
  depth.defines = mat.defines;
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', 'vec3 cPos, cNrm; crowdSkin(cPos, cNrm);\n vec3 transformed = cPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n if (hHidden > 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);');
  };
  depth.customProgramCacheKey = () => (isHead ? 'human-crowd-head-depth-v1' : 'human-crowd-depth-v1');
  return { mat, depth, uniforms };
}
