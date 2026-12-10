import * as THREE from 'three';
import { Geo } from './geo.js';
import { DETAIL, DSW } from './textures.js';

// Procedural wheels built at unit size: radius 1 (tyre tread), axial width 1 (x from -0.5 to 0.5),
// outer face toward +x. Instances scale by (width, radius, radius) and rotate PI about y for the
// left side. All parts use the detail atlas so one InstancedMesh draws every wheel of a style.

function lathe(geo, profile, seg, uvFn, col = 1) {
  // profile: [[radius, x], ...]; revolve around the x axis
  const base = geo.count;
  const n = profile.length;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j < n; j++) {
      const [r, x] = profile[j];
      // normal from neighbouring profile points (perpendicular in the r-x plane)
      const p0 = profile[Math.max(0, j - 1)], p1 = profile[Math.min(n - 1, j + 1)];
      const dr = p1[0] - p0[0], dx = p1[1] - p0[1];
      let nr = dx, nx = -dr;
      const l = Math.hypot(nr, nx) || 1;
      nr /= l;
      nx /= l;
      const [u, v] = uvFn(i / seg, j, r, x);
      geo.vert(x, r * ca, r * sa, nx, nr * ca, nr * sa, u, v, col, col, col);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = base + i * n + j, b = a + n, c = a + 1, d = b + 1;
      geo.tri(a, b, c);
      geo.tri(c, b, d);
    }
  }
}

const rectUV = (r, u, v) => [r[0] + (r[2] - r[0]) * u, r[1] + (r[3] - r[1]) * v];

/** Disc face (in the y-z plane at axial position x) with spoke windows; normal toward +x. */
function rimFace(geo, x, rOuter, rHub, spokes, style, seg) {
  // ring of quads from hub to outer radius; spokes are solid, windows are skipped (show the disc)
  const rings = style === 'steel' ? [rHub, rHub * 1.6, rOuter * 0.72, rOuter * 0.86, rOuter] : [rHub, rHub * 1.35, rOuter * 0.55, rOuter * 0.8, rOuter];
  const base = geo.count;
  const N = seg;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    for (let j = 0; j < rings.length; j++) {
      const r = rings[j];
      // dish: inner rings sit further out (toward +x) for a concave face
      const dish = style === 'steel' || style === 'truck' ? (1 - r / rOuter) * 0.08 : (1 - r / rOuter) * 0.05;
      const [u, v] = rectUV(DETAIL.rim, i / N, Math.min(0.99, r / rOuter));
      geo.vert(x + dish, r * Math.cos(a), r * Math.sin(a), 1, 0, 0, u, v);
    }
  }
  const nr = rings.length;
  const holeOf = (aMid, j) => {
    if (style === 'steel' || style === 'truck' || style === 'bus') {
      // small round vent holes on the mid ring
      if (j !== 2) return false;
      const k = (aMid / (Math.PI * 2)) * spokes;
      return Math.abs(k - Math.round(k)) < 0.18;
    }
    if (j < 1 || j > 3) return false;
    // spoke windows: open between spokes, spokes taper toward the rim
    const k = ((aMid / (Math.PI * 2)) * spokes) % 1;
    const spokeHalf = j === 1 ? 0.3 : j === 2 ? 0.2 : 0.14;
    return Math.abs(k - 0.5) < 0.5 - spokeHalf;
  };
  for (let i = 0; i < N; i++) {
    const aMid = ((i + 0.5) / N) * Math.PI * 2;
    for (let j = 0; j < nr - 1; j++) {
      if (holeOf(aMid, j + 0.0 === j ? j : j)) continue;
      const a = base + i * nr + j, b = base + (i + 1) * nr + j, c = a + 1, d = b + 1;
      geo.tri(a, c, b);
      geo.tri(c, d, b);
    }
  }
}

export function buildWheel(style, detail = 1) {
  const geo = new Geo();
  const seg = detail >= 1 ? 36 : 14;
  const truck = style === 'truck' || style === 'bus';
  const rimR = truck ? 0.64 : 0.67; // rim lip radius relative to the tyre (a real sidewall below the rim)
  // --- tyre ---
  const prof = [
    [rimR - 0.02, -0.44],
    [rimR + 0.03, -0.5],
    [0.84, -0.53],
    [0.93, -0.5],
    [0.985, -0.43],
    [1.0, -0.33],
    [1.0, 0.33],
    [0.985, 0.43],
    [0.93, 0.5],
    [0.84, 0.53],
    [rimR + 0.03, 0.5],
    [rimR - 0.02, 0.44],
  ];
  lathe(geo, prof, seg, (fu, j, r, x) => {
    if (j >= 5 && j <= 6) return rectUV(DETAIL.tread, (x + 0.33) / 0.66, fu * 0.999);
    if (j === 4 || j === 7) return rectUV(DETAIL.tread, j === 4 ? 0.02 : 0.98, fu * 0.999);
    return rectUV(DETAIL.sidewall, fu * 0.999, Math.max(0.01, Math.min(0.99, (r - rimR) / (1 - rimR))));
  });
  // --- rim barrel (inside of the wheel, dark) ---
  const dark = DSW.darkChrome;
  lathe(geo, [[rimR - 0.02, 0.44], [rimR - 0.05, 0.36], [rimR - 0.06, -0.3], [rimR - 0.03, -0.44]], seg, () => dark, 0.6);
  // rim lip (polished)
  lathe(geo, [[rimR - 0.07, 0.36], [rimR - 0.015, 0.4], [rimR + 0.0, 0.445]], seg, () => (style === 'steel' ? DSW.blackGloss : DSW.chrome));
  // --- brake disc + caliper (visible through spokes) ---
  if (!truck) {
    lathe(geo, [[0.12, 0.02], [0.5, 0.02], [0.5, -0.06], [0.12, -0.06]], seg, (fu, j, r) => rectUV(DETAIL.disc, fu, r / 0.5));
    const cal = new THREE.BoxGeometry(0.16, 0.32, 0.16);
    const m = new THREE.Matrix4().makeRotationX(0.6).setPosition(0.06, 0.38, 0.22);
    geo.add(cal, { matrix: m, uv: style === 'steel' ? DSW.blackMatte : DSW.caliper });
  }
  // back plate so the wheel is never see-through from behind
  rimFace(geo, -0.2, rimR - 0.05, 0.1, 1, 'steel', seg);
  // --- rim face ---
  const spokes = style === 'alloy5' ? 5 : style === 'alloy' ? 10 : style === 'steel' ? 8 : style === 'bus' ? 10 : 8;
  rimFace(geo, 0.3, rimR - 0.06, 0.16, spokes, style === 'alloy5' || style === 'alloy' ? 'alloy' : style, seg);
  // hub cap / centre
  lathe(geo, [[0.0, 0.42], [0.1, 0.415], [0.15, 0.39], [0.165, 0.33]], Math.max(10, seg / 2), () => (style === 'steel' ? DSW.chrome : style === 'bus' || style === 'truck' ? DSW.steel : DSW.blackGloss));
  // lug nuts
  if (detail >= 1) {
    const nuts = truck ? 8 : 5;
    const nut = new THREE.CylinderGeometry(0.028, 0.028, 0.05, 6);
    nut.rotateZ(Math.PI / 2);
    for (let k = 0; k < nuts; k++) {
      const a = (k / nuts) * Math.PI * 2;
      const m = new THREE.Matrix4().makeTranslation(0.36, Math.cos(a) * 0.22, Math.sin(a) * 0.22);
      geo.add(nut, { matrix: m, uv: DSW.chrome });
    }
  }
  return geo.build();
}
