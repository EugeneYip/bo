import * as THREE from 'three';
import { Geo, roundedBox } from './geo.js';
import { BodySurface, T, emitBody, emitPatch, emitCap, emitFlat, SWATCH } from './loft.js';
import { DETAIL, DSW, lightRect, LBAND, liveryTexture } from './textures.js';
import { monotone, clamp, lerp, smooth } from './curves.js';

// Builds the render templates for a vehicle type:
//   lod0: { paint, glass, detail, lights }  BufferGeometries (model space, ground at y=0, front -z)
//   lod1: { body, lights }                   low-poly far LOD (vertex coloured)
//   wheels: [{ x, y, z, r, w, side, steer, drive }]
//   livery: DataTexture, dims, collider boxes, light anchor points (for headlight beams / effects)

const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const gOfT = (t) => (t - T.gh0) / (T.gh1 - T.gh0);
const tOfG = (g) => T.gh0 + (T.gh1 - T.gh0) * g;

function windowList(spec) {
  if (spec.kind === 'bus') {
    const L = spec.L;
    const out = [];
    // driver's window (left) / front door (right)
    out.push({ d0: [0.5, 0.5], d1: [1.45, 1.45], g: [0.03, 0.62], sides: [-1] });
    out.push({ d0: [0.5, 0.5], d1: [0.95, 0.95], g: [0.03, 0.96], sides: [1] });
    out.push({ d0: [1.0, 1.0], d1: [1.45, 1.45], g: [0.03, 0.96], sides: [1] });
    let d = 1.6;
    while (d + 1.0 < L - 0.6) {
      const d1 = Math.min(L - 0.6, d + 1.12);
      const isDoor = d > 6.0 && d < 7.3;
      if (isDoor) {
        out.push({ d0: [d, d], d1: [d1, d1], g: [0.03, 0.62], sides: [-1] });
        out.push({ d0: [d, d], d1: [d + 0.53, d + 0.53], g: [0.03, 0.96], sides: [1] });
        out.push({ d0: [d + 0.59, d + 0.59], d1: [d1, d1], g: [0.03, 0.96], sides: [1] });
      } else out.push({ d0: [d, d], d1: [d1, d1], g: [0.03, 0.62] });
      d = d1 + 0.1;
    }
    return out;
  }
  return spec.windows || [];
}

/** Find t in the side band where the surface height equals y (monotone there). */
function tAtHeight(surf, d, y) {
  let lo = T.side, hi = T.belt;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    surf.point(d, mid, 1, _p);
    if (_p.y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function addBox(geo, w, h, d, r, pos, uv, rot = null, color = 1) {
  const g = roundedBox(w, h, d, r, 2);
  _m.identity();
  if (rot) _m.makeRotationFromEuler(rot);
  _m.setPosition(pos[0], pos[1], pos[2]);
  geo.add(g, { matrix: _m, uv, color: [color, color, color] });
  g.dispose();
}
function addCyl(geo, r0, r1, h, pos, rot, uv, seg = 12, color = 1) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  _m.makeRotationFromEuler(rot || new THREE.Euler()).setPosition(pos[0], pos[1], pos[2]);
  geo.add(g, { matrix: _m, uv, color: [color, color, color] });
  g.dispose();
}
/** Tube along a polyline of [x,y,z] points. */
function addTube(geo, pts, r, uv, seg = 8) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, Math.max(4, pts.length * 4), r, seg, false);
  geo.add(g, { uv });
  g.dispose();
}
/** Flat rectangle facing +z or -z on a cap (uv rect mapped 0..1). */
function capRect(geo, cx, cy, w, h, z, nz, uvRect, plateTrick = false) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const uvf = (x, y) => {
    let u = (x - x0) / w, v = (y - y0) / h;
    if (nz < 0) u = 1 - u; // front faces are seen mirrored in x
    u = uvRect[0] + (uvRect[2] - uvRect[0]) * u;
    v = uvRect[1] + (uvRect[3] - uvRect[1]) * v;
    if (plateTrick) u += 2.0;
    return [u, v];
  };
  emitFlat(geo, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z, nz, uvf);
}
/** Rounded-rectangle outline points. */
function roundRect(cx, cy, w, h, r, n = 4) {
  const out = [];
  const c = [[cx + w / 2 - r, cy + h / 2 - r, 0], [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2], [cx - w / 2 + r, cy - h / 2 + r, Math.PI], [cx + w / 2 - r, cy - h / 2 + r, Math.PI * 1.5]];
  for (const [x, y, a0] of c) for (let i = 0; i <= n; i++) {
    const a = a0 + (i / n) * (Math.PI / 2);
    out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  return out;
}

export function buildModel(id, spec, detail = 1) {
  const surf = new BodySurface(spec, detail);
  const L = spec.L, hz = L / 2;
  const cab = spec.cabin;
  const wins = windowList(spec);
  const isBus = spec.kind === 'bus', isBoat = spec.kind === 'boat', isTruck = spec.kind === 'truck';
  const gh = isBus ? { cowl: 0.35, deck: L - 0.35 } : cab;

  const paint = new Geo(), glass = new Geo(), det = new Geo(), lights = new Geo();

  // ---------------- body grid with holes ----------------
  const extra = [];
  const holes = [];
  if (gh) {
    extra.push(gh.cowl, gh.deck);
    holes.push({ d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1 });
  }
  if (cab) {
    extra.push(cab.wsTop, cab.roofEnd);
    holes.push({ d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1 });
    if (cab.deck > cab.roofEnd + 0.02) holes.push({ d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1 });
  }
  if (spec.bed) {
    extra.push(spec.bed.d0, spec.bed.d1);
    holes.push({ d0: spec.bed.d0, d1: spec.bed.d1, t0: T.gh0, t1: 1 });
  }
  if (spec.deck) {
    extra.push(spec.deck.d0, spec.deck.d1);
    holes.push({ d0: spec.deck.d0, d1: spec.deck.d1, t0: T.gh0, t1: 1 });
  }
  const stations = surf.stations(extra);
  const ao = (d, t) => 0.5 + 0.5 * smooth(T.rockerIn, T.side + 0.14, t);
  emitBody(paint, surf, stations, holes, ao);

  // ---------------- greenhouse: pillars, frames and side glass ----------------
  if (gh) {
    for (const side of [-1, 1]) {
      const list = wins.filter((w) => !w.sides || w.sides.includes(side)).sort((a, b) => a.d0[0] - b.d0[0]);
      const fD0 = (w) => (t) => lerp(w.d0[0], w.d0[1], clamp(gOfT(t), 0, 1));
      const fD1 = (w) => (t) => lerp(w.d1[0], w.d1[1], clamp(gOfT(t), 0, 1));
      let prev = () => gh.cowl;
      for (const w of list) {
        const a = prev, b = fD0(w);
        emitPatch(paint, surf, { d0: a, d1: b, t0: T.gh0, t1: T.gh1, nd: 3, sides: [side] });
        const g0 = w.g ? w.g[0] : 0.04, g1 = w.g ? w.g[1] : 0.96;
        const nd = Math.max(2, Math.ceil((w.d1[0] - w.d0[0]) / 0.1));
        emitPatch(paint, surf, { d0: fD0(w), d1: fD1(w), t0: T.gh0, t1: tOfG(g0), nd, sides: [side] });
        emitPatch(paint, surf, { d0: fD0(w), d1: fD1(w), t0: tOfG(g1), t1: T.gh1, nd, sides: [side] });
        emitPatch(glass, surf, { d0: fD0(w), d1: fD1(w), t0: tOfG(g0), t1: tOfG(g1), nd, sides: [side], offset: -0.006, uv: [0, 0] });
        prev = fD1(w);
      }
      emitPatch(paint, surf, { d0: prev, d1: () => gh.deck, t0: T.gh0, t1: T.gh1, nd: 4, sides: [side] });
    }
  }
  // windscreen + backlight (top face)
  if (cab) {
    const mw = 0.03, mt = 0.02;
    const top = (d0, d1) => {
      emitPatch(paint, surf, { d0, d1: d0 + mw, t0: T.roof, t1: 1, nd: 1 });
      emitPatch(paint, surf, { d0: d1 - mw, d1, t0: T.roof, t1: 1, nd: 1 });
      emitPatch(paint, surf, { d0: d0 + mw, d1: d1 - mw, t0: T.roof, t1: T.roof + mt, nd: 6 });
      emitPatch(glass, surf, { d0: d0 + mw, d1: d1 - mw, t0: T.roof + mt, t1: 1, nd: Math.max(4, Math.ceil((d1 - d0) / 0.06)), offset: -0.004, uv: [0, 0] });
    };
    top(cab.cowl, cab.wsTop);
    if (cab.deck > cab.roofEnd + 0.02) top(cab.roofEnd, cab.deck);
  }

  // ---------------- end caps ----------------
  const capHoles = { 0: [], 1: [] };
  if (spec.capGlass) {
    const cg = spec.capGlass;
    capHoles[0].push(roundRect(0, (cg.front.y0 + cg.front.y1) / 2, cg.front.x * 2, cg.front.y1 - cg.front.y0, 0.12));
    capHoles[1].push(roundRect(0, (cg.rear.y0 + cg.rear.y1) / 2, cg.rear.x * 2, cg.rear.y1 - cg.rear.y0, 0.1));
  }
  emitCap(paint, surf, 0, SWATCH.primary, capHoles[0]);
  emitCap(paint, surf, 1, SWATCH.primary, capHoles[1]);
  for (const end of [0, 1]) {
    for (const h of capHoles[end]) {
      const z = end === 0 ? -hz + 0.02 : hz - 0.02;
      emitFlat(glass, h, z, end === 0 ? -1 : 1, () => [0, 0]);
      // dark interior wall behind the cap glass is provided by the interior box
    }
  }

  // ---------------- interior ----------------
  const bodyMid = surf.params(L / 2);
  const floorY = Math.max(bodyMid.yB + 0.1, 0.3);
  if (gh) {
    const d0 = gh.cowl + 0.02, d1 = gh.deck - 0.02;
    emitPatch(det, surf, { d0, d1, t0: T.side + 0.04, t1: T.gh0, nd: Math.ceil((d1 - d0) / 0.25), offset: -0.035, flip: true, uv: DSW.interiorGray, color: 0.8 });
    if (cab) emitPatch(det, surf, { d0: cab.wsTop, d1: cab.roofEnd, t0: T.roof, t1: 1, nd: Math.ceil((cab.roofEnd - cab.wsTop) / 0.3), offset: -0.03, flip: true, uv: DSW.interiorGray, color: 0.42 });
    else emitPatch(det, surf, { d0, d1, t0: T.roof, t1: 1, nd: Math.ceil((d1 - d0) / 0.5), offset: -0.03, flip: true, uv: DSW.interiorGray, color: 0.5 });
  }
  if (gh) {
    const fw = bodyMid.w - 0.1;
    const a = det.vert(-fw, floorY, gh.cowl - hz, 0, 1, 0, ...DSW.carpet);
    const b = det.vert(fw, floorY, gh.cowl - hz, 0, 1, 0, ...DSW.carpet);
    const c = det.vert(fw, floorY, gh.deck - hz, 0, 1, 0, ...DSW.carpet);
    const e = det.vert(-fw, floorY, gh.deck - hz, 0, 1, 0, ...DSW.carpet);
    det.tri(a, c, b);
    det.tri(a, e, c);
  }
  if (cab && !isBoat) {
    const belt = surf.params(cab.cowl + 0.3).yBelt;
    const iw = surf.params(cab.cowl + 0.3).wGH0 - 0.06;
    // dashboard
    addBox(det, iw * 2, 0.24, 0.5, 0.06, [0, belt - 0.1, cab.cowl - hz + 0.22], DSW.blackMatte);
    addBox(det, iw * 2 - 0.1, 0.05, 0.3, 0.02, [0, belt + 0.03, cab.cowl - hz + 0.12], DSW.interiorGray, null, 0.7);
    // gauge cluster hood + centre screen
    addBox(det, 0.34, 0.1, 0.14, 0.03, [-0.37, belt + 0.05, cab.cowl - hz + 0.36], DSW.blackMatte);
    addBox(det, 0.22, 0.14, 0.02, 0.01, [0, belt - 0.02, cab.cowl - hz + 0.48], DSW.gauge, new THREE.Euler(-0.25, 0, 0));
    // steering wheel + column
    const sw = new THREE.TorusGeometry(0.18, 0.02, 6, 20);
    _m.makeRotationFromEuler(new THREE.Euler(-0.45, 0, 0)).setPosition(-0.37, belt - 0.02, cab.cowl - hz + 0.62);
    det.add(sw, { matrix: _m, uv: DSW.blackMatte });
    addCyl(det, 0.03, 0.04, 0.35, [-0.37, belt - 0.08, cab.cowl - hz + 0.48], new THREE.Euler(Math.PI / 2 - 0.45, 0, 0), DSW.blackMatte, 8);
    addBox(det, 0.09, 0.09, 0.03, 0.02, [-0.37, belt - 0.02, cab.cowl - hz + 0.62], DSW.blackMatte, new THREE.Euler(-0.45, 0, 0));
    // seats
    const w0 = wins[0];
    const frontD = w0 ? (w0.d1[0] - 0.22) : cab.cowl + 0.9;
    const seat = (x, d, wid) => {
      addBox(det, wid, 0.14, 0.5, 0.05, [x, floorY + 0.24, d - hz], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12]);
      addBox(det, wid - 0.02, 0.62, 0.13, 0.05, [x, floorY + 0.6, d - hz + 0.3], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12], new THREE.Euler(0.22, 0, 0));
      addBox(det, Math.min(0.26, wid * 0.5), 0.17, 0.1, 0.04, [x, floorY + 1.0, d - hz + 0.38], DSW.fabric, new THREE.Euler(0.1, 0, 0));
    };
    seat(-0.37, frontD, 0.5);
    seat(0.37, frontD, 0.5);
    addBox(det, 0.18, 0.2, 0.6, 0.04, [0, floorY + 0.18, frontD - hz - 0.05], DSW.blackMatte);
    if (spec.kind === 'car' && wins.length > 1 && !spec.bed) {
      const rearD = Math.min(frontD + 0.88, cab.deck - 0.45);
      addBox(det, iw * 2 - 0.12, 0.15, 0.5, 0.06, [0, floorY + 0.22, rearD - hz], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12]);
      addBox(det, iw * 2 - 0.14, 0.58, 0.14, 0.06, [0, floorY + 0.56, rearD - hz + 0.3], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12], new THREE.Euler(0.25, 0, 0));
      // rear parcel shelf
      if (cab.deck > cab.roofEnd + 0.2) addBox(det, iw * 2 - 0.1, 0.03, cab.deck - cab.roofEnd - 0.1, 0.01, [0, surf.params(cab.deck).yBelt - 0.03, (cab.roofEnd + cab.deck) / 2 - hz], DSW.blackMatte);
    }
    // wipers
    for (const x of [-0.42, 0.1]) {
      const d = cab.cowl + 0.06;
      surf.point(d, 0.93, 1, _p);
      addBox(det, 0.62, 0.015, 0.025, 0.006, [x + 0.12, _p.y + 0.015, d - hz], DSW.blackMatte, new THREE.Euler(0, 0.12, -0.05));
    }
  }
  if (isBus) {
    // driver area, rows of seats, poles
    addBox(det, 2.2, 0.5, 0.6, 0.1, [0, 1.25, -hz + 0.7], DSW.blackMatte);
    for (let d = 2.2; d < L - 1.2; d += 0.82) {
      if (d > 6.0 && d < 7.4) continue;
      for (const x of [-0.75, -0.3, 0.3, 0.75]) {
        if (d < 4 && x > 0) continue;
        addBox(det, 0.42, 0.1, 0.42, 0.04, [x, 0.95, d - hz], DSW.blue);
        addBox(det, 0.42, 0.5, 0.08, 0.03, [x, 1.2, d - hz + 0.22], DSW.blue, new THREE.Euler(0.12, 0, 0));
      }
    }
    for (let d = 1.6; d < L - 1; d += 2.4) addCyl(det, 0.02, 0.02, 2.0, [0.05, 1.6, d - hz], null, DSW.yellow, 8);
  }

  // ---------------- mirrors, handles, trim ----------------
  if (cab && !isBoat) {
    const md = cab.cowl + (isTruck ? 0.25 : 0.2);
    const mp = surf.params(md);
    const big = isTruck ? 1.4 : 1;
    // aerodynamic housing: an ellipsoid whose rear half is flattened to carry the glass
    const hs = new THREE.SphereGeometry(1, 18, 12);
    {
      const P = hs.attributes.position, N = hs.attributes.normal;
      for (let k = 0; k < P.count; k++) {
        let x = P.getX(k) * 0.108 * big, y = P.getY(k) * 0.064 * big, z = P.getZ(k) * 0.11 * big;
        if (z > 0) {
          z = 0;
          N.setXYZ(k, 0, 0, 1);
        }
        P.setXYZ(k, x, y, z);
      }
    }
    for (const side of [-1, 1]) {
      const x = side * (mp.w + 0.115 * big);
      const y = mp.yBelt + 0.1 * big;
      const zc = md - hz + 0.075 * big;
      _m.makeRotationY(-side * 0.08).setPosition(x, y, zc);
      paint.add(hs, { matrix: _m, uv: SWATCH.primary });
      // arm + black base on the door
      addBox(det, 0.11 * big, 0.04, 0.07, 0.015, [side * (mp.w + 0.04 * big), mp.yBelt + 0.055, zc - 0.01], DSW.blackMatte);
      // glass inside a thin black bezel
      const gz = zc + 0.004;
      capRect(det, x, y, 0.19 * big, 0.105 * big, gz, 1, [DSW.blackGloss[0] - 0.004, DSW.blackGloss[1] - 0.004, DSW.blackGloss[0] + 0.004, DSW.blackGloss[1] + 0.004]);
      capRect(det, x, y, 0.172 * big, 0.088 * big, gz + 0.002, 1, [DSW.mirror[0] - 0.02, DSW.mirror[1] - 0.02, DSW.mirror[0] + 0.02, DSW.mirror[1] + 0.02]);
    }
    hs.dispose();
  }
  if (spec.doors && spec.kind === 'car') {
    for (let i = 1; i < spec.doors.length; i++) {
      const d = spec.doors[i] - 0.2;
      for (const side of [-1, 1]) {
        surf.point(d, 0.42, side, _p);
        surf.normal(d, 0.42, side, _n);
        const yaw = Math.atan2(_n.x, _n.z);
        _m.makeRotationY(yaw).setPosition(_p.x + _n.x * 0.012, _p.y, _p.z + _n.z * 0.012);
        const hg = roundedBox(0.03, 0.035, 0.17, 0.012, 2);
        det.add(hg, { matrix: _m, uv: spec.livery === 'police' || spec.livery === 'taxi' ? DSW.blackMatte : DSW.darkChrome });
        hg.dispose();
      }
    }
  }

  // ---------------- front & rear fascia: grilles, plates, lights ----------------
  const front = surf.params(0.0005), rear = surf.params(L - 0.0005);
  const fz = -hz - 0.004, rz = hz + 0.004;
  const fcapW = front.w * front.kx, rcapW = rear.w * rear.kx;
  const yAt = (p, t) => p.cy + (t - p.cy) * p.ky;
  const fTop = yAt(front, front.yTop), fBot = yAt(front, front.yB);
  const rTop = yAt(rear, rear.yTop), rBot = yAt(rear, rear.yB);
  const style = spec.lightsStyle;
  const grilleR = DETAIL.grille[spec.grille] || DETAIL.grille.slats;

  if (!isBus && !isBoat) {
    // main grille + lower intake
    // align the grille with the headlight band (same heights as the lamp patches below)
    const fb0 = surf.params(0.12);
    const hy1 = fb0.yBelt - (isTruck ? 0.06 : 0.035), hy0 = hy1 - (style === 'square' ? 0.2 : 0.13);
    surf.point(0, tAtHeight(surf, 0.12, hy0), 1, _p);
    const gy0 = _p.y;
    surf.point(0, tAtHeight(surf, 0.12, hy1), 1, _p);
    const gy1 = _p.y;
    let gH = Math.max(0.08, (gy1 - gy0) * (isTruck || spec.grille === 'bars' ? 1.6 : 0.9));
    let gY = gy1 - gH / 2 - 0.012;
    {
      // the front plate sits in the bumper below: keep the grille clear of it
      const minB = fBot + 0.235;
      let gb = gY - gH / 2, gt = gY + gH / 2;
      if (gb < minB) {
        gb = minB;
        gt = Math.max(gt, gb + 0.07);
      }
      gH = gt - gb;
      gY = (gt + gb) / 2;
    }
    const gW = fcapW * (spec.grille === 'bars' ? 1.15 : 1.0);
    capRect(det, 0, gY, gW, gH, fz - 0.002, -1, grilleR);
    // grille surround
    const sur = DSW[spec.grille === 'bars' ? 'chrome' : 'blackGloss'];
    addBox(det, gW + 0.04, 0.025, 0.03, 0.01, [0, gY + gH / 2 + 0.01, fz + 0.01], sur);
    addBox(det, gW + 0.04, 0.02, 0.03, 0.008, [0, gY - gH / 2 - 0.008, fz + 0.01], sur);
    // lower intake
    const iH = (fTop - fBot) * 0.16;
    capRect(det, 0, fBot + iH * 0.8, fcapW * 1.05, iH, fz - 0.001, -1, DETAIL.grille.honey);
    addBox(det, fcapW * 2.0, 0.045, 0.08, 0.02, [0, fBot + 0.03, fz + 0.03], DSW.blackMatte);
    // front plate
    const fPlateY = fBot + 0.135;
    capRect(det, 0, fPlateY, 0.305, 0.152, fz - 0.012, -1, DETAIL.plate, true);
    addBox(det, 0.325, 0.172, 0.012, 0.004, [0, fPlateY, fz - 0.004], DSW.blackMatte);
    // rear: plate recess, diffuser, exhaust
    const plateY = spec.bed ? rBot + (rTop - rBot) * 0.3 : rBot + (rTop - rBot) * 0.42;
    capRect(det, 0, plateY, 0.305, 0.152, rz + 0.012, 1, DETAIL.plate, true);
    addBox(det, 0.34, 0.18, 0.012, 0.004, [0, plateY, rz + 0.004], DSW.blackMatte);
    addBox(det, rcapW * 1.9, 0.07, 0.07, 0.025, [0, rBot + 0.05, rz - 0.02], DSW.blackMatte);
    if (spec.kind === 'car' && spec.livery !== 'police') {
      for (const x of spec.lightsStyle === 'sleek' ? [-0.55, 0.55] : [-0.55]) {
        addCyl(det, 0.036, 0.04, 0.12, [x, rBot + 0.06, rz - 0.035], new THREE.Euler(Math.PI / 2, 0, 0), DSW.darkChrome, 14);
        addCyl(det, 0.027, 0.027, 0.01, [x, rBot + 0.06, rz + 0.022], new THREE.Euler(Math.PI / 2, 0, 0), DSW.blackMatte, 12);
      }
    }
    if (spec.pushbar) {
      for (const x of [-0.32, 0.32]) addTube(det, [[x, fBot + 0.08, fz - 0.02], [x, fBot + 0.12, fz - 0.16], [x, fTop - 0.02, fz - 0.16], [x, fTop + 0.02, fz - 0.02]], 0.022, DSW.blackMatte);
      addBox(det, 0.7, 0.05, 0.04, 0.02, [0, (fBot + fTop) / 2, fz - 0.17], DSW.blackMatte);
    }
  }

  // headlights and tail lights as lens patches on the rounded corners + flat inner pieces on the caps
  if (!isBus) {
    const hd = isTruck ? 0.32 : 0.42;
    const fb = surf.params(0.12);
    const yH1 = fb.yBelt - (isTruck ? 0.06 : 0.035), yH0 = yH1 - (style === 'square' ? 0.2 : isBoat ? 0.14 : 0.13);
    const tH0 = tAtHeight(surf, 0.12, yH0), tH1 = tAtHeight(surf, 0.12, yH1);
    const sweep = style === 'sleek' ? 0.12 : 0.03;
    const hdF = (t) => lerp(hd, hd - sweep, (t - tH0) / (tH1 - tH0));
    // indicator strip (bottom 22%), main lamp, DRL strip on top
    const tI = lerp(tH0, tH1, 0.22), tD = lerp(tH0, tH1, 0.86);
    emitPatch(lights, surf, { d0: 0, d1: hdF, t0: tH0, t1: tI, nd: 5, nt: 1, offset: 0.003, uv: lightRect(LBAND.indF), mirrorU: true });
    emitPatch(lights, surf, { d0: 0, d1: hdF, t0: tI, t1: tD, nd: 6, nt: 2, offset: 0.003, uv: lightRect(LBAND.head), mirrorU: true });
    emitPatch(lights, surf, { d0: 0, d1: hdF, t0: tD, t1: tH1, nd: 6, nt: 1, offset: 0.003, uv: lightRect(LBAND.drl), mirrorU: true });
    // inner flat pieces on the front cap
    if (!isBoat) {
      for (const side of [-1, 1]) {
        surf.point(0, tI, side, _p);
        const yI = _p.y, xe = Math.abs(_p.x) - 0.012;
        surf.point(0, tH1, side, _p);
        const yTopL = _p.y, xeT = Math.min(xe, Math.abs(_p.x) - 0.012);
        const xin = xe - (style === 'square' ? 0.2 : 0.17);
        const sx = side;
        emitFlat(lights, [[sx * xin, yI], [sx * xe, yI], [sx * xeT, yTopL], [sx * Math.min(xin + 0.02, xeT - 0.04), yTopL]], fz, -1, (x, y) => {
          const u = (Math.abs(x) - xin) / (xe - xin);
          const r = lightRect(LBAND.head);
          return [lerp(r[0], r[2], u * 0.3), lerp(r[1], r[3], (y - yI) / (yTopL - yI))];
        });
      }
    }
    // tail lights
    const rb = surf.params(L - 0.1);
    const yT1 = rb.yBelt - (spec.bed ? 0.06 : 0.02), yT0 = yT1 - (style === 'square' ? 0.32 : spec.kind === 'car' && spec.L < 4.5 ? 0.17 : 0.12);
    const tT0 = tAtHeight(surf, L - 0.1, yT0), tT1 = tAtHeight(surf, L - 0.1, yT1);
    const td = isTruck || spec.bed ? 0.08 : 0.3;
    const tR = lerp(tT0, tT1, 0.3);
    emitPatch(lights, surf, { d0: L - td, d1: L, t0: tR, t1: tT1, nd: 4, nt: 2, offset: 0.003, uv: lightRect(LBAND.tail), mirrorU: true });
    emitPatch(lights, surf, { d0: L - td, d1: L, t0: tT0, t1: tR, nd: 4, nt: 1, offset: 0.003, uv: lightRect(LBAND.indR), mirrorU: true });
    for (const side of [-1, 1]) {
      surf.point(L, tT0, side, _p);
      const y0 = _p.y, xe = Math.abs(_p.x);
      surf.point(L, tT1, side, _p);
      const y1 = _p.y;
      const xin = xe - (spec.kind === 'car' ? 0.32 : 0.16);
      const yr = lerp(y0, y1, 0.3);
      emitFlat(lights, [[side * xin, yr], [side * xe, yr], [side * xe, y1], [side * xin, y1]], rz, 1, (x, y) => {
        const r = lightRect(LBAND.tail);
        return [lerp(r[0], r[2], (Math.abs(x) - xin) / (xe - xin)), lerp(r[1], r[3], (y - yr) / (y1 - yr))];
      });
      // reverse lamp
      emitFlat(lights, [[side * xin, y0], [side * (xin + 0.12), y0], [side * (xin + 0.12), yr], [side * xin, yr]], rz, 1, () => [0.5, 1 - (LBAND.reverse + 0.5) / 8]);
      emitFlat(lights, [[side * (xin + 0.12), y0], [side * xe, y0], [side * xe, yr], [side * (xin + 0.12), yr]], rz, 1, () => [0.5, 1 - (LBAND.indR + 0.5) / 8]);
    }
    // full-width light bar across the trunk for sleek styles
    if (style === 'sleek' && !spec.bed && !isTruck) {
      surf.point(L, tT1, 1, _p);
      const y1 = _p.y, xe = Math.abs(_p.x) - 0.32;
      emitFlat(lights, [[-xe, y1 - 0.035], [xe, y1 - 0.035], [xe, y1 - 0.01], [-xe, y1 - 0.01]], rz, 1, (x, y) => {
        const r = lightRect(LBAND.tail);
        return [lerp(r[0], r[2], (x + xe) / (2 * xe)), lerp(r[1], r[3], 0.25)];
      });
    }
    // centre high-mount stop light
    if (cab && cab.deck > cab.roofEnd + 0.6) {
      // sedan: on the parcel-shelf end of the trunk lid
      const d = cab.deck - 0.05;
      emitPatch(lights, surf, { d0: d - 0.025, d1: d, t0: 0.9, t1: 1, nd: 1, nt: 2, offset: -0.002, uv: lightRect(LBAND.brake) });
    } else if (spec.bed || isTruck) {
      surf.point(cab ? cab.roofEnd : L, 0.98, 1, _p);
      capRect(lights, 0, _p.y - 0.03, 0.3, 0.03, (cab ? cab.roofEnd : L) - hz + 0.06, 1, lightRect(LBAND.brake));
    } else if (cab) {
      // hatch / SUV / van: small lamp under the roof's trailing edge, above the glass
      surf.point(cab.roofEnd, 0.99, 1, _p);
      capRect(lights, 0, _p.y - 0.022, 0.26, 0.022, cab.roofEnd - hz + 0.012, 1, lightRect(LBAND.brake));
    }
  } else {
    // bus: rectangular lamp clusters on the caps + destination sign
    for (const side of [-1, 1]) {
      capRect(lights, side * 0.88, 0.75, 0.3, 0.16, fz, -1, lightRect(LBAND.head));
      capRect(lights, side * 0.88, 0.62, 0.3, 0.07, fz, -1, lightRect(LBAND.indF));
      capRect(lights, side * 0.95, 1.05, 0.12, 0.5, rz, 1, lightRect(LBAND.tail));
      capRect(lights, side * 0.95, 0.72, 0.12, 0.14, rz, 1, lightRect(LBAND.indR));
      capRect(lights, side * 0.95, 0.56, 0.12, 0.12, rz, 1, lightRect(LBAND.reverse));
    }
    capRect(lights, 0, 2.68, 1.6, 0.26, fz, -1, lightRect(LBAND.special, 0.75, 1));
    capRect(det, 0, 0.62, 1.4, 0.22, fz - 0.002, -1, DETAIL.grille.mesh);
    capRect(det, 0, 0.62, 0.305, 0.152, fz - 0.01, -1, DETAIL.plate, true);
    capRect(det, 0, 0.75, 0.305, 0.152, rz + 0.01, 1, DETAIL.plate, true);
    addBox(det, 2.5, 0.28, 0.12, 0.05, [0, 0.42, -hz + 0.02], DSW.blackMatte);
    addBox(det, 2.5, 0.28, 0.12, 0.05, [0, 0.45, hz - 0.02], DSW.blackMatte);
    // big mirrors on arms
    for (const side of [-1, 1]) {
      addTube(det, [[side * 1.2, 2.3, -hz + 0.4], [side * 1.45, 2.4, -hz + 0.1], [side * 1.45, 2.1, -hz - 0.15]], 0.025, DSW.blackMatte);
      addBox(det, 0.22, 0.4, 0.08, 0.03, [side * 1.45, 1.9, -hz - 0.16], DSW.blackMatte);
    }
    // wipers on the windscreen
    addBox(det, 0.9, 0.02, 0.02, 0.008, [-0.4, 1.3, -hz - 0.03], DSW.blackMatte, new THREE.Euler(0, 0, 0.5));
    addBox(det, 0.9, 0.02, 0.02, 0.008, [0.45, 1.3, -hz - 0.03], DSW.blackMatte, new THREE.Euler(0, 0, -0.5));
    // roof HVAC pod
    addBox(paint, 1.8, 0.28, 3.2, 0.1, [0, 3.2, 1.5], SWATCH.primary);
  }

  // ---------------- type specials ----------------
  if (spec.sign === 'taxi') {
    const d = (cab.wsTop + cab.roofEnd) / 2 + 0.05;
    const p = surf.params(d);
    const y = p.yTop + p.crown;
    addBox(det, 0.62, 0.05, 0.3, 0.02, [0, y + 0.03, d - hz], DSW.blackMatte);
    addBox(det, 0.58, 0.2, 0.22, 0.04, [0, y + 0.16, d - hz], DSW.white);
    capRect(lights, 0, y + 0.16, 0.5, 0.15, d - hz - 0.112, -1, lightRect(LBAND.special, 0.5, 0.75));
    capRect(lights, 0, y + 0.16, 0.5, 0.15, d - hz + 0.112, 1, lightRect(LBAND.special, 0.5, 0.75));
  }
  if (spec.lightbar) {
    const d = (cab.wsTop + cab.roofEnd) / 2 - 0.1;
    const p = surf.params(d);
    const y = p.yTop + p.crown;
    addBox(det, 1.2, 0.05, 0.3, 0.02, [0, y + 0.03, d - hz], DSW.blackMatte);
    addBox(det, 0.3, 0.09, 0.28, 0.03, [0, y + 0.1, d - hz], DSW.darkChrome);
    for (const side of [-1, 1]) {
      const u0 = side < 0 ? 0 : 0.25, u1 = side < 0 ? 0.25 : 0.5;
      const lens = roundedBox(0.44, 0.1, 0.27, 0.04, 2);
      _m.makeTranslation(side * 0.37, y + 0.1, d - hz);
      lights.add(lens, { matrix: _m, uvRect: lightRect(LBAND.special, u0 + 0.05, u1 - 0.05) });
      lens.dispose();
    }
    // grille-mounted strobes
    capRect(lights, -0.25, fTop - 0.1, 0.12, 0.03, fz - 0.006, -1, lightRect(LBAND.special, 0.05, 0.2));
    capRect(lights, 0.25, fTop - 0.1, 0.12, 0.03, fz - 0.006, -1, lightRect(LBAND.special, 0.3, 0.45));
    // spotlight + antenna
    addCyl(det, 0.004, 0.004, 0.7, [0.3, y + 0.35, cab.roofEnd - hz - 0.1], null, DSW.blackMatte, 4);
  }
  if (spec.roofRails) {
    for (const side of [-1, 1]) {
      const pts = [];
      for (let d = cab.wsTop + 0.12; d <= cab.roofEnd - 0.08; d += 0.15) {
        surf.point(d, T.roof + 0.04, side, _p);
        pts.push([_p.x - side * 0.02, _p.y + 0.045, _p.z]);
      }
      addTube(det, pts, 0.016, DSW.alu, 6);
      for (const k of [0, pts.length - 1]) addBox(det, 0.05, 0.05, 0.12, 0.015, [pts[k][0], pts[k][1] - 0.02, pts[k][2]], DSW.blackMatte);
    }
  }
  if (cab && spec.kind === 'car' && !spec.lightbar && !spec.sign) {
    // shark-fin antenna
    const d = cab.roofEnd - 0.12;
    const p = surf.params(d);
    addBox(det, 0.06, 0.06, 0.16, 0.025, [0, p.yTop + p.crown + 0.02, d - hz], DSW.blackGloss);
  }
  if (spec.bed) {
    const b = spec.bed;
    const pts = [];
    // inner walls follow the bed rails (t = gh0) down to the floor; floor is bedliner
    for (const side of [-1, 1]) {
      const base = paint.count;
      const ds = [];
      for (let d = b.d0; d <= b.d1 + 1e-6; d += (b.d1 - b.d0) / 12) ds.push(d);
      for (const d of ds) {
        surf.point(d, T.gh0, side, _p);
        const x = _p.x - side * 0.04;
        paint.vert(x, _p.y, d - hz, -side, 0, 0, ...SWATCH.primary);
        paint.vert(x, b.floor, d - hz, -side, 0, 0, ...SWATCH.dark);
      }
      for (let i = 0; i < ds.length - 1; i++) {
        const a = base + i * 2, c = a + 2;
        if (side > 0) {
          paint.tri(a, a + 1, c);
          paint.tri(a + 1, c + 1, c);
        } else {
          paint.tri(a, c, a + 1);
          paint.tri(a + 1, c, c + 1);
        }
      }
      pts.push(side);
    }
    const fw = surf.params((b.d0 + b.d1) / 2).wGH0 - 0.04;
    const yRail = surf.params(b.d0).yBelt;
    // floor
    const a = det.vert(-fw, b.floor, b.d0 - hz, 0, 1, 0, ...DSW.bedliner);
    const c2 = det.vert(fw, b.floor, b.d0 - hz, 0, 1, 0, ...DSW.bedliner);
    const e = det.vert(fw, b.floor, b.d1 - hz, 0, 1, 0, ...DSW.bedliner);
    const f = det.vert(-fw, b.floor, b.d1 - hz, 0, 1, 0, ...DSW.bedliner);
    det.tri(a, e, c2);
    det.tri(a, f, e);
    // front wall (cab back) and tailgate inner
    capRect(paint, 0, (b.floor + yRail) / 2, fw * 2, yRail - b.floor, b.d0 - hz + 0.001, 1, [SWATCH.dark[0], SWATCH.dark[1], SWATCH.dark[0], SWATCH.dark[1]]);
    capRect(paint, 0, (b.floor + yRail) / 2, fw * 2, yRail - b.floor, b.d1 - hz - 0.001, -1, [SWATCH.primary[0], SWATCH.primary[1], SWATCH.primary[0], SWATCH.primary[1]]);
    // tailgate handle
    addBox(det, 0.22, 0.05, 0.02, 0.01, [0, yRail - 0.12, hz + 0.005], DSW.blackMatte);
  }
  if (spec.box) {
    // box truck: rear roll-up door slats, latch, rub rails and marker lights
    for (let y = 0.9; y < 2.8; y += 0.24) addBox(det, 2.0, 0.012, 0.012, 0.004, [0, y, hz + 0.004], DSW.steel, null, 0.6);
    addBox(det, 0.08, 0.3, 0.03, 0.01, [0, 1.0, hz + 0.01], DSW.steel);
    addBox(det, 2.28, 0.1, 0.18, 0.03, [0, 0.62, hz - 0.05], DSW.blackMatte);
    for (const side of [-1, 1]) {
      addBox(det, 0.04, 0.06, 4.3, 0.015, [side * 1.14, 0.9, (spec.box.d0 + L) / 2 - hz], DSW.steel);
      capRect(lights, side * 0.98, 2.88, 0.08, 0.05, hz + 0.006, 1, lightRect(LBAND.tail));
      capRect(lights, side * 0.95, 2.88, 0.08, 0.05, spec.box.d0 - hz - 0.01, -1, lightRect(LBAND.indF));
    }
    // cab roof fairing
    addBox(paint, 1.8, 0.05, 0.1, 0.02, [0, 2.26, spec.box.d0 - hz - 0.08], SWATCH.primary);
  }
  if (isBoat) {
    const dk = spec.deck;
    // deck tub liner + benches + canopy on posts + windscreen + rails
    emitPatch(det, surf, { d0: dk.d0, d1: dk.d1, t0: T.side + 0.1, t1: T.gh0, nd: 18, offset: -0.05, flip: true, uv: DSW.white, color: 0.85 });
    const deckY = 1.0;
    const fw = 1.12;
    {
      const a = det.vert(-fw, deckY, dk.d0 - hz, 0, 1, 0, ...DSW.steel);
      const b = det.vert(fw, deckY, dk.d0 - hz, 0, 1, 0, ...DSW.steel);
      const c = det.vert(fw, deckY, dk.d1 - hz, 0, 1, 0, ...DSW.steel);
      const e = det.vert(-fw, deckY, dk.d1 - hz, 0, 1, 0, ...DSW.steel);
      det.tri(a, c, b);
      det.tri(a, e, c);
    }
    for (let d = dk.d0 + 1.2; d < dk.d1 - 0.4; d += 0.85) {
      for (const side of [-1, 1]) {
        addBox(det, 0.95, 0.08, 0.42, 0.03, [side * 0.55, 1.42, d - hz], DSW.blue);
        addBox(det, 0.95, 0.42, 0.07, 0.03, [side * 0.55, 1.66, d - hz + 0.22], DSW.blue, new THREE.Euler(0.12, 0, 0));
      }
    }
    // driver seat + console at the front of the tub
    addBox(det, 2.0, 0.55, 0.45, 0.08, [0, 1.6, dk.d0 - hz + 0.3], DSW.blackMatte);
    const sw = new THREE.TorusGeometry(0.22, 0.022, 6, 18);
    _m.makeRotationFromEuler(new THREE.Euler(-0.9, 0, 0)).setPosition(-0.5, 2.0, dk.d0 - hz + 0.55);
    det.add(sw, { matrix: _m, uv: DSW.blackMatte });
    // windscreen frame + glass
    const wz = dk.d0 - hz + 0.02;
    addBox(det, 2.3, 0.06, 0.06, 0.02, [0, 2.62, wz - 0.15], DSW.chrome);
    for (const x of [-1.12, 0, 1.12]) addBox(det, 0.05, 0.75, 0.05, 0.02, [x, 2.25, wz - 0.07], DSW.chrome, new THREE.Euler(-0.2, 0, 0));
    {
      const gq = new THREE.PlaneGeometry(2.2, 0.68);
      _m.makeRotationFromEuler(new THREE.Euler(-0.2 + Math.PI, 0, 0)).setPosition(0, 2.25, wz - 0.07);
      glass.add(gq, { matrix: _m, uv: [0, 0] });
      _m.makeRotationFromEuler(new THREE.Euler(-0.2, 0, 0)).setPosition(0, 2.25, wz - 0.069);
      glass.add(gq, { matrix: _m, uv: [0, 0] });
      gq.dispose();
    }
    // canopy
    const c0 = dk.d0 + 0.2, c1 = dk.d1 + 0.1, cy = 3.15;
    addBox(paint, 2.42, 0.1, c1 - c0, 0.05, [0, cy, (c0 + c1) / 2 - hz], [SWATCH.secondary[0], SWATCH.secondary[1]]);
    addBox(det, 2.36, 0.02, c1 - c0 - 0.06, 0.01, [0, cy - 0.06, (c0 + c1) / 2 - hz], DSW.white, null, 0.9);
    for (let d = c0 + 0.15; d <= c1 - 0.1; d += (c1 - c0 - 0.25) / 4) for (const side of [-1, 1]) addCyl(det, 0.03, 0.03, cy - 1.85, [side * 1.13, (cy + 1.85) / 2, d - hz], null, DSW.chrome, 8);
    // side rails
    for (const side of [-1, 1]) addBox(det, 0.035, 0.035, c1 - c0, 0.015, [side * 1.13, 2.3, (c0 + c1) / 2 - hz], DSW.chrome);
    // bow details: towing eye, bumper, front plate
    addBox(det, 1.6, 0.18, 0.18, 0.06, [0, 1.25, -hz + 0.25], DSW.blackMatte);
    capRect(det, 0, 1.45, 0.305, 0.152, -hz + 0.5, -1, DETAIL.plate, true);
    capRect(det, 0, 1.4, 0.305, 0.152, hz + 0.01, 1, DETAIL.plate, true);
    // propeller shroud at the stern
    addCyl(det, 0.3, 0.3, 0.3, [0, 0.95, hz - 0.35], new THREE.Euler(Math.PI / 2, 0, 0), DSW.steel, 14);
    addBox(det, 0.06, 0.6, 0.4, 0.02, [0, 0.95, hz - 0.15], DSW.steel);
    // life rings
    for (const side of [-1, 1]) {
      const ring = new THREE.TorusGeometry(0.22, 0.05, 8, 16);
      _m.makeRotationY(Math.PI / 2).setPosition(side * 1.17, 2.25, 4.8 - hz);
      det.add(ring, { matrix: _m, uv: DSW.orange });
      ring.dispose();
    }
  }

  // ---------------- wheels ----------------
  const wheels = [];
  for (let i = 0; i < spec.axles.length; i++) {
    for (const side of [-1, 1]) {
      wheels.push({ x: side * (spec.track / 2), y: spec.wheelR, z: spec.axles[i] - hz, r: spec.wheelR, w: spec.wheelW, side, steer: i === 0, drive: i > 0 || spec.phys.drive !== 'rwd', front: i === 0 });
    }
  }
  // fix drive flags
  for (const w of wheels) {
    const d = spec.phys.drive;
    w.drive = d === 'awd' || (d === 'fwd' && w.front) || (d === 'rwd' && !w.front);
  }

  const lod0 = { paint: paint.build(), glass: glass.build(), detail: det.build(), lights: lights.build() };
  const lod1 = buildLod1(spec, wins);
  const dims = { L, W: surf.params(L / 2).w * 2, H: surf.params(cab ? (cab.wsTop + cab.roofEnd) / 2 : L / 2).yTop + 0.04 };
  if (isBoat) dims.H = 3.25;
  return { id, spec, lod0, lod1, wheels, dims, livery: liveryTexture(spec, id), surf };
}

function buildLod1(spec, wins) {
  const surf = new BodySurface(spec, 0);
  const geo = new Geo();
  const L = spec.L, hz = L / 2, cab = spec.cabin;
  const isBus = spec.kind === 'bus';
  const gh = isBus ? { cowl: 0.35, deck: L - 0.35 } : cab;
  const glassC = [0.03, 0.035, 0.045];
  const holes = [];
  const extra = [];
  if (gh) {
    holes.push({ d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1 });
    extra.push(gh.cowl, gh.deck);
  }
  if (cab) {
    extra.push(cab.wsTop, cab.roofEnd);
    holes.push({ d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1 });
    if (cab.deck > cab.roofEnd + 0.02) holes.push({ d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1 });
  }
  if (spec.bed) {
    holes.push({ d0: spec.bed.d0, d1: spec.bed.d1, t0: T.gh0, t1: 1 });
    extra.push(spec.bed.d0, spec.bed.d1);
  }
  if (spec.deck) {
    holes.push({ d0: spec.deck.d0, d1: spec.deck.d1, t0: T.gh0, t1: 1 });
    extra.push(spec.deck.d0, spec.deck.d1);
  }
  const st = surf.stations(extra, Math.max(0.25, L / 18));
  // livery-driven colours: sample a coarse colour per region
  const lowerDark = spec.cladding;
  const col = (d, t) => {
    if (t < T.rockerIn + 0.01) return [0.05, 0.05, 0.05];
    if (lowerDark && t < T.side + 0.05) return [0.08, 0.08, 0.085];
    if (spec.livery === 'police' && t < 0.27) return [0.075, 0.13, 0.24];
    if (spec.livery === 'bus' && t > 0.36 && t < T.belt) return [0.95, 0.72, 0.02];
    if (spec.livery === 'duck' && t < 0.2) return [0.1, 0.37, 0.66];
    return [1, 1, 1];
  };
  // body
  for (const side of [-1, 1]) {
    const ts = surf.tSamples;
    const base = geo.count;
    for (const d of st) for (const t of ts) {
      surf.point(d, t, side, _p);
      surf.normal(d, t, side, _n);
      const c = col(d, t);
      geo.vert(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z, 0, 0, ...c);
    }
    const nt = ts.length;
    for (let i = 0; i < st.length - 1; i++) {
      const dc = (st[i] + st[i + 1]) / 2;
      for (let j = 0; j < nt - 1; j++) {
        const tc = (ts[j] + ts[j + 1]) / 2;
        if (holes.some((h) => dc > h.d0 && dc < h.d1 && tc > h.t0 && tc < h.t1)) continue;
        const a = base + i * nt + j, b = a + 1, c = a + nt, e = c + 1;
        if (side > 0) {
          geo.tri(a, b, c);
          geo.tri(b, e, c);
        } else {
          geo.tri(a, c, b);
          geo.tri(b, c, e);
        }
      }
    }
  }
  // greenhouse filled as dark glass (with body-colour C pillars approximated)
  if (gh) {
    emitPatch(geo, surf, { d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1, nd: Math.max(3, Math.round((gh.deck - gh.cowl) / 0.5)), nt: 2, uv: [0, 0], color: glassC });
  }
  if (cab) {
    emitPatch(geo, surf, { d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1, nd: 3, nt: 2, uv: [0, 0], color: glassC });
    if (cab.deck > cab.roofEnd + 0.02) emitPatch(geo, surf, { d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1, nd: 3, nt: 2, uv: [0, 0], color: glassC });
  }
  if (spec.bed) {
    const b = spec.bed;
    const fw = surf.params((b.d0 + b.d1) / 2).wGH0;
    const a = geo.vert(-fw, b.floor + 0.2, b.d0 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const c = geo.vert(fw, b.floor + 0.2, b.d0 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const e = geo.vert(fw, b.floor + 0.2, b.d1 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const f = geo.vert(-fw, b.floor + 0.2, b.d1 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    geo.tri(a, e, c);
    geo.tri(a, f, e);
  }
  if (spec.deck) {
    const dk = spec.deck;
    const g2 = roundedBox(2.42, 0.1, dk.d1 - dk.d0, 0.04, 1);
    _m.makeTranslation(0, 3.15, (dk.d0 + dk.d1) / 2 - hz);
    geo.add(g2, { matrix: _m, color: [0.9, 0.64, 0.02] });
    const fl = new THREE.PlaneGeometry(2.3, dk.d1 - dk.d0).rotateX(-Math.PI / 2);
    _m.makeTranslation(0, 1.4, (dk.d0 + dk.d1) / 2 - hz);
    geo.add(fl, { matrix: _m, color: [0.15, 0.3, 0.6] });
  }
  emitCap(geo, surf, 0, [0, 0], [], 1);
  emitCap(geo, surf, 1, [0, 0], [], 1);
  if (isBus) {
    const g2 = new THREE.PlaneGeometry(2.0, 1.25);
    _m.makeRotationY(Math.PI).setPosition(0, 1.85, -hz - 0.01);
    geo.add(g2, { matrix: _m, color: glassC });
  }
  // wheels: dark cylinders with a lighter hub face
  for (let i = 0; i < spec.axles.length; i++) {
    for (const side of [-1, 1]) {
      const cyl = new THREE.CylinderGeometry(spec.wheelR, spec.wheelR, spec.wheelW, 10, 1, false);
      cyl.rotateZ(Math.PI / 2);
      _m.makeTranslation(side * (spec.track / 2), spec.wheelR, spec.axles[i] - hz);
      geo.add(cyl, { matrix: _m, color: [0.06, 0.06, 0.065] });
      const hub = new THREE.CircleGeometry(spec.wheelR * 0.68, 10);
      _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), side * Math.PI / 2);
      _m.makeRotationFromQuaternion(_q).setPosition(side * (spec.track / 2 + spec.wheelW / 2 + 0.003), spec.wheelR, spec.axles[i] - hz);
      geo.add(hub, { matrix: _m, color: [0.55, 0.56, 0.58] });
      cyl.dispose();
      hub.dispose();
    }
  }
  return geo.build();
}

export { windowList };
