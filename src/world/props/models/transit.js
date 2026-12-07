import * as THREE from 'three';
import { Kit, S, CH, T, surf } from '../kit.js';

// Transit street furniture: granite subway headhouse with copper roof (Park Street / Boylston),
// T pylon (roundel + station panel mounts), glass canopy stair entrance, bus shelter.
// Sign/panel faces are separate atlas instances; their mount points are exported here.

const granite = surf(S.graniteBlock, { color: 0xb1ada6 });
const trimStone = surf(S.granite, { color: 0xbcb8b0 });
const copper = surf(S.copper, { color: 0x5e9c86, rough: 0.65 });
const frame = surf(S.darkSteel, { color: 0x2c3236, rough: 0.4, metal: 0.55 });
const frame3 = surf(S.ironBlack, { color: 0x262b29 });

/** Headhouse footprint w x d (x, z), entrance arch on the -z face. */
export const HEADHOUSE = { w: 4.2, d: 6.2, h: 3.4 };
// stair opening in the floor (local x0, x1, z0, z1 at height y): the stair well below grade is a
// separate portal mesh (buildHeadhouseWell) seen only through this rectangle
export const HEADHOUSE_WELL = { x0: -0.98, x1: 0.98, z0: -HEADHOUSE.d / 2 + 0.45 + 0.2, z1: HEADHOUSE.d / 2 - 0.45 - 0.03, y: 0.155, run: 0.3, rise: 0.17 };

export function buildHeadhouse(lod = 0) {
  const k = new Kit();
  const { w, d, h } = HEADHOUSE;
  const t = 0.45;
  const baseH = 1.05; // granite dado; dark-green cast-iron and glass above it
  const friezeY = 2.85, friezeH = 0.4;
  const stone = surf(S.graniteBlock, { color: 0x9a968f });
  const dark = surf(S.graniteDark, { color: 0x77746f });
  const iron = surf(S.ironGreen, { color: 0x1f3a2c });
  const ironHi = surf(S.ironGreen, { color: 0x2b4a39 });
  const slate = { color: 0x5a626b, rough: 0.74, metal: 0.05, grime: 0.9 };
  const roof = (z0, rTop, rBot, hh, mat) =>
    k.add(new THREE.CylinderGeometry(rTop, rBot, hh, 4, 1).rotateY(Math.PI / 4).scale(1, 1, d / w).translate(0, z0 + hh / 2, 0), mat);
  // granite paving apron (wider at the entrance) with a darker contact band at the plinth
  const apron = surf(S.granite, { color: 0x99958d });
  k.boxB(w + 1.2, 0.04, d + 1.2 + 1.0, apron, 0, -0.01, -0.5);
  if (lod === 2) {
    k.boxB(w + 0.2, baseH + 0.2, d + 0.2, dark, 0, -0.2, 0);
    k.boxB(w, friezeY - baseH, d, iron, 0, baseH, 0);
    k.boxB(w + 0.3, friezeH + 0.2, d + 0.3, stone, 0, friezeY, 0);
    roof(h + 0.2, 0.3, w * 0.74, 1.5, slate);
    return k.build();
  }
  for (const [bw, c] of [[0.34, 0x6b675f], [0.16, 0x4c4944]]) k.boxB(w + 0.2 + bw * 2, 0.044, d + 0.2 + bw * 2, { color: c, rough: 0.9, metal: 0, grime: 0.9 }, 0, -0.008, 0);
  // plinth as a ring around the stair opening, granite dado (side and back walls up to the sill)
  {
    const W = HEADHOUSE_WELL, X = (w + 0.2) / 2, Z = (d + 0.2) / 2;
    k.boxB(X + W.x0, 0.35, d + 0.2, dark, (-X + W.x0) / 2, -0.2, 0);
    k.boxB(X - W.x1, 0.35, d + 0.2, dark, (X + W.x1) / 2, -0.2, 0);
    k.boxB(W.x1 - W.x0, 0.35, W.z0 + Z, dark, 0, -0.2, (-Z + W.z0) / 2);
    k.boxB(W.x1 - W.x0, 0.35, Z - W.z1, dark, 0, -0.2, (Z + W.z1) / 2);
  }
  k.boxB(t, baseH - 0.15, d, stone, -w / 2 + t / 2, 0.15, 0);
  k.boxB(t, baseH - 0.15, d, stone, w / 2 - t / 2, 0.15, 0);
  k.boxB(w, baseH - 0.15, t, stone, 0, 0.15, d / 2 - t / 2);
  // granite sill course with a drip edge
  for (const sx of [-1, 1]) k.boxB(0.12 + t, 0.1, d + 0.04, surf(trimStone, { color: 0xa9a59d }), sx * (w / 2 - t / 2 + 0.04), baseH, 0);
  k.boxB(w + 0.04, 0.1, 0.12 + t, surf(trimStone, { color: 0xa9a59d }), 0, baseH, d / 2 - t / 2 + 0.04);
  // front: granite wall with the arched stair opening
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(w / 2, friezeY - 0.15);
  shape.lineTo(-w / 2, friezeY - 0.15);
  shape.closePath();
  // the arch springs at 2.0 m (clear headroom under the transom) with a segmental crown
  const ow = 1.9, oh = 1.85, rise = 0.55, ky = rise / (ow / 2);
  const hole = new THREE.Path();
  hole.moveTo(-ow / 2, 0.02);
  hole.lineTo(ow / 2, 0.02);
  hole.lineTo(ow / 2, oh);
  hole.absellipse(0, oh, ow / 2, rise, 0, Math.PI, false);
  hole.lineTo(-ow / 2, 0.02);
  shape.holes.push(hole);
  k.extrude(shape, t, stone, T(0, 0.15, -d / 2 + t / 2));
  // corner piers with caps
  const pierW = 0.55;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (w / 2 - pierW / 2 + 0.03), pz = sz * (d / 2 - pierW / 2 + 0.03);
      k.boxB(pierW, friezeY - 0.15, pierW, stone, px, 0.15, pz);
      k.boxB(pierW + 0.1, 0.16, pierW + 0.1, trimStone, px, friezeY - 0.16, pz);
    }
  }
  // cast-iron and glass bays between the piers (sides and back); the middle bay of each side is
  // a solid iron panel carrying the T roundel
  const glazed = (along, len, face, bays, solidMid) => {
    const y0 = baseH + 0.1, y1 = friezeY, hh = y1 - y0;
    const bw = len / bays;
    const P = (u, o, y) => (along === 'z' ? [face * (w / 2 - o), y, u] : [u, y, face * (d / 2 - o)]);
    const B = (sw, sh, sd, u, o, y, m) => {
      const [x, yy, z] = P(u, o, y);
      if (along === 'z') k.box(sd, sh, sw, m, x, yy, z);
      else k.box(sw, sh, sd, m, x, yy, z);
    };
    // glass (recessed) and the inner dark lining behind it
    B(len, hh, 0.03, 0, 0.12, y0 + hh / 2, S.glassDark);
    B(len, hh, 0.05, 0, 0.3, y0 + hh / 2, { color: 0x14110e, rough: 1, grime: 0 });
    // frame: bottom rail, head rail, transom, mullions
    B(len, 0.12, 0.12, 0, 0.06, y0 + 0.06, iron);
    B(len, 0.16, 0.14, 0, 0.07, y1 - 0.08, iron);
    B(len, 0.07, 0.1, 0, 0.07, y0 + hh * 0.72, ironHi);
    for (let i = 0; i <= bays; i++) {
      const u = -len / 2 + i * bw;
      B(0.09, hh, 0.13, u, 0.065, y0 + hh / 2, iron);
      if (lod === 0 && i > 0 && i < bays) B(0.13, 0.13, 0.05, u, 0.0, y0 + hh * 0.72, ironHi); // rosette boss
    }
    if (solidMid) B(bw - 0.09, hh * 0.72 - 0.1, 0.06, 0, 0.04, y0 + 0.1 + (hh * 0.72 - 0.1) / 2, iron);
    // decorative lower lights: thin glazing bars in the upper transom lights
    if (lod === 0) {
      for (let i = 0; i < bays; i++) {
        const u = -len / 2 + (i + 0.5) * bw;
        B(0.025, hh * 0.28 - 0.1, 0.04, u, 0.1, y0 + hh * 0.86, iron);
      }
    }
  };
  const sideLen = d - 2 * pierW + 0.06, backLen = w - 2 * pierW + 0.06;
  for (const sx of [-1, 1]) glazed('z', sideLen, sx, 5, true);
  glazed('x', backLen, 1, 3, false);
  // cast-iron frieze band with dentils, granite cornice
  k.boxB(w + 0.12, friezeH, d + 0.12, iron, 0, friezeY, 0);
  if (lod === 0) {
    for (const sz of [-1, 1]) for (let i = 0; i < 16; i++) k.box(0.08, 0.08, 0.05, ironHi, -w / 2 + 0.2 + i * ((w - 0.4) / 15), friezeY + 0.045, sz * (d / 2 + 0.075));
    for (const sx of [-1, 1]) for (let i = 0; i < 22; i++) k.box(0.05, 0.08, 0.08, ironHi, sx * (w / 2 + 0.075), friezeY + 0.045, -d / 2 + 0.2 + i * ((d - 0.4) / 21));
  }
  k.boxB(w + 0.5, 0.2, d + 0.5, surf(trimStone, { color: 0xa6a29a }), 0, h, 0);
  k.boxB(w + 0.3, 0.16, d + 0.3, stone, 0, h - 0.16, 0);
  // iron arch frame, fanlight grille and keystone around the opening
  k.add(new THREE.TorusGeometry(ow / 2 + 0.06, 0.07, 4, lod === 0 ? 18 : 8, Math.PI), iron, T(0, 0.15 + oh, -d / 2 - 0.03, null, [1, (rise + 0.06) / (ow / 2 + 0.06), 1]));
  for (const sx of [-1, 1]) k.box(0.12, oh, 0.1, iron, sx * (ow / 2 + 0.06), 0.15 + oh / 2, -d / 2 - 0.03);
  k.box(0.26, 0.2, 0.16, trimStone, 0, 0.15 + oh + rise + 0.1, -d / 2 - 0.05);
  {
    // fanlight set back into the arch reveal: recessed glass, transom, rim and hub rings and
    // radial bars standing proud of the glass
    const fy = 0.15 + oh, fz = -d / 2 + 0.24;
    k.add(new THREE.CircleGeometry(ow / 2, lod === 0 ? 18 : 8, 0, Math.PI), surf(S.glassDark, { color: 0x34424a }), T(0, fy, fz + 0.03, [0, Math.PI, 0], [1, ky, 1]));
    // slim moulded transom with a half-round bead
    k.box(ow, 0.06, 0.08, iron, 0, fy, fz);
    k.add(new THREE.CylinderGeometry(0.026, 0.026, ow, 8).rotateZ(Math.PI / 2), ironHi, T(0, fy - 0.045, fz - 0.02));
    if (lod === 0) {
      k.add(new THREE.TorusGeometry(ow / 2 - 0.03, 0.03, 5, 18, Math.PI), iron, T(0, fy, fz, null, [1, (rise - 0.03) / (ow / 2 - 0.03), 1]));
      k.add(new THREE.TorusGeometry(ow * 0.29, 0.014, 4, 14, Math.PI), ironHi, T(0, fy, fz - 0.005, null, [1, ky, 1]));
      k.add(new THREE.TorusGeometry(0.17, 0.026, 5, 10, Math.PI), iron, T(0, fy, fz - 0.01, null, [1, ky, 1]));
      for (let i = 1; i < 8; i++) {
        const a = (i / 8) * Math.PI, c = Math.cos(a), sn = Math.sin(a);
        const r0 = 0.17, r1 = ow / 2 - 0.05;
        k.bar(new THREE.Vector3(c * r0, fy + sn * r0 * ky, fz - 0.005), new THREE.Vector3(c * r1, fy + sn * r1 * ky, fz - 0.005), 0.024, 0.04, iron);
      }
    }
  }
  // stone tablet carrying the station name panel above the arch
  k.box(HEADHOUSE_SIGNS.panel.w + 0.14, HEADHOUSE_SIGNS.panel.h + 0.12, 0.24, trimStone, 0, HEADHOUSE_SIGNS.panel.y, -d / 2 - 0.1);
  // iron lamp brackets with globes on the front piers
  for (const sx of [-1, 1]) {
    // back plate, scrolled bracket arm with a brace, fitter, upright globe and finial
    const lx = sx * (w / 2 - pierW / 2 + 0.03), lz = -d / 2 - 0.03;
    const V = (y, z) => new THREE.Vector3(lx, y, lz - z);
    k.box(0.15, 0.3, 0.03, iron, lx, 2.25, lz - 0.015);
    k.rod(V(2.33, 0.02), V(2.36, 0.42), 0.022, iron, 6);
    k.rod(V(2.13, 0.02), V(2.3, 0.28), 0.016, iron, 5);
    if (lod === 0) k.add(new THREE.TorusGeometry(0.06, 0.012, 4, 10), iron, T(lx, 2.24, lz - 0.17, [0, Math.PI / 2, 0]));
    k.cyl(0.045, 0.06, 0.1, iron, 8, lx, 2.36, lz - 0.42);
    k.sphere(0.145, S.lampGlass, lod === 0 ? 14 : 6, lod === 0 ? 10 : 4, lx, 2.58, lz - 0.42, [1, 1.12, 1]);
    k.cyl(0.03, 0.06, 0.05, iron, 8, lx, 2.73, lz - 0.42);
    k.sphere(0.025, iron, 6, 4, lx, 2.8, lz - 0.42);
  }
  if (lod === 0) {
    // collapsible iron gates folded back against the jambs inside the reveal: a track across the
    // arch at the springing, hinge stile on strap hinges into the stone, bunched pickets tied by
    // folded lattice links, lock stile with a lock box and pull handle
    const gz = -d / 2 + 0.33, gy0 = 0.17, gy1 = 0.15 + oh - 0.06, gh = gy1 - gy0;
    k.box(ow, 0.05, 0.07, frame3, 0, gy1 + 0.03, gz);
    for (const sx of [-1, 1]) {
      const xh = sx * (ow / 2 - 0.025);
      k.box(0.04, gh, 0.05, frame3, xh, gy0 + gh / 2, gz);
      for (const yy of [0.45, 1.1, 1.75]) {
        k.box(0.045, 0.07, 0.11, frame3, sx * (ow / 2 - 0.012), yy, gz);
        k.cyl(0.016, 0.016, 0.09, frame3, 8, xh - sx * 0.03, yy - 0.045, gz - 0.035);
      }
      const px = (i) => sx * (ow / 2 - 0.07 - i * 0.032);
      for (let i = 0; i < 6; i++) k.box(0.012, gh - 0.04, 0.034, frame3, px(i), gy0 + gh / 2, gz);
      for (let i = 0; i < 6; i++) {
        const xa = i === 0 ? xh : px(i - 1), xb = px(i);
        for (const yy of [0.42, 0.82, 1.22, 1.62]) {
          k.bar(new THREE.Vector3(xa, yy - 0.15, gz - 0.02), new THREE.Vector3(xb, yy + 0.15, gz - 0.02), 0.008, 0.01, frame3);
          k.bar(new THREE.Vector3(xa, yy + 0.15, gz + 0.02), new THREE.Vector3(xb, yy - 0.15, gz + 0.02), 0.008, 0.01, frame3);
        }
      }
      const xl = px(5) - sx * 0.035;
      k.box(0.04, gh, 0.05, frame3, xl, gy0 + gh / 2, gz);
      for (const yy of [gy0 + 0.03, gy1 - 0.03]) k.box(Math.abs(xl - xh), 0.03, 0.04, frame3, (xl + xh) / 2, yy, gz);
      k.box(0.07, 0.13, 0.08, surf(S.darkSteel, { color: 0x3a3e40 }), xl - sx * 0.01, 1.05, gz - 0.01);
      k.rod(new THREE.Vector3(xl - sx * 0.03, 1.2, gz - 0.06), new THREE.Vector3(xl - sx * 0.03, 1.4, gz - 0.06), 0.011, frame3, 6);
      for (const yy of [1.2, 1.4]) k.box(0.012, 0.012, 0.045, frame3, xl - sx * 0.03, yy, gz - 0.035);
      k.cyl(0.02, 0.02, 0.03, frame3, 8, xl, gy1 + 0.0, gz, [Math.PI / 2, 0, 0]);
    }
  }
  // slate hip roof with copper hip rolls, a small glazed lantern and finial
  roof(h + 0.2, 0.42, w * 0.74, 1.45, slate);
  if (lod === 0) {
    const r0 = w * 0.74 * Math.SQRT1_2, r1 = 0.42 * Math.SQRT1_2, dz = d / w;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) k.rod(new THREE.Vector3(sx * r0, h + 0.2, sz * r0 * dz), new THREE.Vector3(sx * r1, h + 1.65, sz * r1 * dz), 0.045, copper, 5);
    }
  }
  k.boxB(0.62, 0.42, 0.62, iron, 0, h + 1.62, 0);
  for (const sx of [-1, 1]) {
    k.box(0.02, 0.3, 0.5, S.glassDark, sx * 0.315, h + 1.83, 0);
    k.box(0.5, 0.3, 0.02, S.glassDark, 0, h + 1.83, sx * 0.315);
  }
  k.add(new THREE.ConeGeometry(0.5, 0.45, 4).rotateY(Math.PI / 4).translate(0, h + 2.26, 0), copper);
  k.cyl(0.02, 0.03, 0.5, copper, 6, 0, h + 2.45);
  k.sphere(0.06, copper, 8, 6, 0, h + 2.98);
  // lantern hung over the stairs (glows at night, seen through the arch)
  k.cyl(0.012, 0.012, 0.6, frame3, 6, 0, 2.35, -d / 2 + t + 0.6);
  k.sphere(0.16, S.lampGlass, lod === 0 ? 12 : 6, lod === 0 ? 8 : 4, 0, 2.25, -d / 2 + t + 0.6);
  // interior: pale plaster soffit with two fluorescent fittings over the stair; the tiled walls,
  // stair, landing and passage are the well portal mesh (buildHeadhouseWell)
  k.boxB(w - 2 * t, 0.06, d - 2 * t, { color: 0xc4bba6, ch: CH.PANEL, rough: 0.9, grime: 0 }, 0, friezeY - 0.2, 0);
  for (const zz of [-1.3, 1.0]) {
    k.box(0.2, 0.06, 1.3, { color: 0xd9d8d0, rough: 0.5, metal: 0.1, grime: 0.3 }, 0, friezeY - 0.23, zz);
    k.box(0.12, 0.02, 1.22, { color: 0xfff4dc, ch: CH.SCREEN, rough: 0.3, grime: 0 }, 0, friezeY - 0.265, zz);
  }
  return k.build();
}

/**
 * Stair well below a headhouse floor (local coords, entrance at -z), drawn through the floor opening by
 * the props' well portal material. Cream subway-tile walls run from the passage floor up to the kiosk
 * soffit; granite treads with raised yellow nosings descend to a landing, where a short flight drops
 * through a tiled mouth (wayfinding band on the lintel) into a lit passage with a line of fare gates.
 * A framed system map hangs on the cross wall beside the mouth, round brass rails run on wall
 * brackets, bulkhead lights sit on the walls. Plain triangles: baked warm light in the vertex colours,
 * aKind (surface kind for the shader: 0 plain stone, 1 tile, 2 map print, 3 sign print, 4 stone
 * floor, 5 lit fixture, 6 metal, 7 nosing) and aUv (print coordinates, nosing groove coordinate).
 */
export function buildHeadhouseWell() {
  const W = HEADHOUSE_WELL;
  const { x0, x1, z0, z1, run, rise } = W;
  const n = Math.floor((z1 - z0 - 1.3) / run);
  const yBot = W.y - n * rise;
  const zl = z0 + (n - 1) * run; // landing starts where the last riser drops
  const zm = z1 - run; // the passage flight starts one step before the cross wall
  const yP = yBot - 4 * rise, zs = zm + 3 * run; // passage floor
  const zF = z1 + 6.5; // passage far wall
  const yC = W.y - 0.3; // lintel soffit over the mouth
  const yTop = 2.65; // kiosk soffit (the tiled walls continue up inside the kiosk)
  const zA = -HEADHOUSE.d / 2 + 0.45; // inside face of the front wall
  const mx = 0.26; // the mouth spans x0..mx, the map wall mx..x1
  const yDeep = yP - 0.25;
  const pos = [], col = [], kind = [], uvs = [];
  const c = new THREE.Color();
  // light: daylight through the arch, the kiosk soffit fittings, landing sconces, passage ceiling
  // lights (pools on the floor and walls), a brighter far end
  const lights = [
    [0, 2.5, -1.4, 0.45, 2.4], [0, 2.5, 1.2, 0.45, 2.4],
    [x0 + 0.1, yBot + 1.85, zl + 0.45, 0.5, 1.0], [x1 - 0.1, yBot + 1.85, zl + 0.45, 0.5, 1.0],
    [0, yC - 0.15, zm + 0.5, 0.55, 1.3], [0, yP + 2.3, zs + 1.6, 0.75, 1.5], [0, yP + 2.3, zs + 3.6, 0.7, 1.5], [0, yP + 2.3, zF - 0.5, 0.9, 1.6],
  ];
  const light = (x, y, z) => {
    const depth = Math.min(1, Math.max(0, (W.y - y) / 2.8));
    let L = 0.46 - 0.12 * depth + 0.22 * Math.exp(-((z - z0 + 0.3) ** 2) / 2.2) * (1 - depth * 0.6);
    for (const [lx, ly, lz, I, R] of lights) L += I * Math.exp(-((x - lx) ** 2 + (y - ly) ** 2 + (z - lz) ** 2) / (R * R));
    return Math.min(L, 1.45);
  };
  const vtx = (x, y, z, hex, k, u, v, shade = 1, emit = 0) => {
    c.setHex(hex);
    pos.push(x, y, z);
    if (emit > 0) col.push(c.r * emit, c.g * emit, c.b * emit);
    else {
      const L = light(x, y, z) * shade;
      col.push(c.r * L * 1.02, c.g * L * 0.97, c.b * L * 0.88);
    }
    kind.push(k);
    uvs.push(u, v);
  };
  const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
  // quads are wound to face the stair top (the well draws front faces only, so thin parts never
  // fight their own back faces inside the compressed depth band)
  const quad = (a, b, cc, d, hex, k = 0, shade = 1, emit = 0) => {
    const q = [a, b, cc, d];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const flip = nx * (0 - a[0]) + ny * (3 - a[1]) + nz * (-6 - a[2]) < 0;
    for (const i of flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) vtx(q[i][0], q[i][1], q[i][2], hex, k, UV[i][0], UV[i][1], shade, emit);
  };
  // wall on the plane x = X between z (za..zb) and y (ya..yb), subdivided so the baked light varies
  const wallX = (X, za, zb, ya, yb, hex = 0xd9d0bc, k = 1) => {
    const nz = Math.max(1, Math.ceil((zb - za) / 0.45)), ny = Math.max(1, Math.ceil((yb - ya) / 0.45));
    for (let i = 0; i < nz; i++) {
      for (let j = 0; j < ny; j++) {
        const a = za + ((zb - za) * i) / nz, b = za + ((zb - za) * (i + 1)) / nz;
        const p = ya + ((yb - ya) * j) / ny, q = ya + ((yb - ya) * (j + 1)) / ny;
        quad([X, p, a], [X, p, b], [X, q, b], [X, q, a], hex, k);
      }
    }
  };
  const wallZ = (Z, xa, xb, ya, yb, hex = 0xd9d0bc, k = 1) => {
    const nx = Math.max(1, Math.ceil((xb - xa) / 0.45)), ny = Math.max(1, Math.ceil((yb - ya) / 0.45));
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const a = xa + ((xb - xa) * i) / nx, b = xa + ((xb - xa) * (i + 1)) / nx;
        const p = ya + ((yb - ya) * j) / ny, q = ya + ((yb - ya) * (j + 1)) / ny;
        quad([a, p, Z], [b, p, Z], [b, q, Z], [a, q, Z], hex, k);
      }
    }
  };
  // shaded solids (rails, brackets, fixtures, fare gates): per-vertex diffuse + a soft highlight
  const Ld = new THREE.Vector3(0.15, 0.9, -0.4).normalize();
  const Hv = new THREE.Vector3(0, 0.55, -1).normalize().add(Ld).normalize();
  const solid = (geo, hex, k = 6, emit = 0, spec = 0.6, m = null) => {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    g.computeVertexNormals();
    const P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      const dn = N.getX(i) * Ld.x + N.getY(i) * Ld.y + N.getZ(i) * Ld.z;
      const hn = Math.max(0, N.getX(i) * Hv.x + N.getY(i) * Hv.y + N.getZ(i) * Hv.z);
      vtx(P.getX(i), P.getY(i), P.getZ(i), hex, k, 0, 0, 0.42 + 0.55 * Math.max(0, dn) + spec * hn ** 14, emit);
    }
    geo.dispose();
  };
  const boxS = (w, h, d, x, y, z, hex, k = 6, emit = 0, spec = 0.3) => solid(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, k, emit, spec);
  const rodS = (a, b, r, hex, seg = 10, spec = 0.8) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const L = dir.length();
    const g = new THREE.CylinderGeometry(r, r, L, seg, 1, true).translate(0, L / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    g.translate(a.x, a.y, a.z);
    solid(g, hex, 6, 0, spec);
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // --- tiled walls: side walls from the passage floor to the kiosk soffit (the passage part only up to
  // the lintel line; nothing above it can be seen through the opening), the cross wall beside the mouth
  // with a hole for the map, the far wall of the passage, the back wall of the kiosk above grade
  const mapW = 0.52, mapH = 0.7, mapX = (mx + x1) / 2, mapY = yBot + 1.0, mapD = 0.035, fr = 0.03;
  for (const X of [x0, x1]) {
    wallX(X, zA, z1, yDeep, yTop);
    wallX(X, z1, zF, yDeep, yC);
  }
  {
    const mxa = mapX - mapW / 2 - fr, mxb = mapX + mapW / 2 + fr, mya = mapY - fr, myb = mapY + mapH + fr;
    wallZ(z1, mx, mxa, yDeep, W.y);
    wallZ(z1, mxb, x1, yDeep, W.y);
    wallZ(z1, mxa, mxb, yDeep, mya);
    wallZ(z1, mxa, mxb, myb, W.y);
  }
  wallZ(z1, x0, x1, W.y, yTop);
  wallZ(zF, x0, x1, yDeep, yC);
  // mouth reveal (the cross wall is 0.2 thick) and the wayfinding band across the lintel
  wallX(mx, z1, z1 + 0.2, yBot - 2 * rise, yC);
  quad([mx, yC, z1], [x0, yC, z1], [x0, W.y, z1], [mx, W.y, z1], 0xffffff, 3);
  // granite lip at the top of the stair
  quad([x0, W.y - rise, z0], [x1, W.y - rise, z0], [x1, W.y, z0], [x0, W.y, z0], 0x77746f, 0);

  // --- treads: stone with a raised, chamfered yellow nosing on the drop edge; risers
  const tread = (xa, xb, y, za, zb, nose = true) => {
    const e = nose ? 0.04 : 0;
    quad([xa, y, za], [xb, y, za], [xb, y, zb - e], [xa, y, zb - e], 0x8e8a82, 4);
    if (!nose) return;
    quad([xa, y, zb - 0.04], [xb, y, zb - 0.04], [xb, y + 0.004, zb - 0.012], [xa, y + 0.004, zb - 0.012], 0xa08634, 7);
    quad([xa, y + 0.004, zb - 0.012], [xb, y + 0.004, zb - 0.012], [xb, y - 0.012, zb], [xa, y - 0.012, zb], 0x86702c, 7, 0.85);
  };
  const riser = (xa, xb, z, ya, yb) => quad([xa, ya, z], [xb, ya, z], [xb, yb, z], [xa, yb, z], 0x6e6a63, 0);
  for (let i = 0; i < n - 1; i++) {
    const y = W.y - (i + 1) * rise, za = z0 + i * run, zb = za + run;
    tread(x0, x1, y, za, zb);
    riser(x0, x1, zb, y - rise, y - 0.012);
  }
  // landing (stone flags) and the map niche in front of the cross wall
  quad([x0, yBot, zl], [x1, yBot, zl], [x1, yBot, zm - 0.04], [x0, yBot, zm - 0.04], 0x85817a, 4);
  quad([mx, yBot, zm - 0.04], [x1, yBot, zm - 0.04], [x1, yBot, z1], [mx, yBot, z1], 0x85817a, 4);
  // nosing on the landing edge, then the passage flight (first step inside the mouth width only)
  quad([x0, yBot, zm - 0.04], [mx, yBot, zm - 0.04], [mx, yBot + 0.004, zm - 0.012], [x0, yBot + 0.004, zm - 0.012], 0xa08634, 7);
  quad([x0, yBot + 0.004, zm - 0.012], [mx, yBot + 0.004, zm - 0.012], [mx, yBot - 0.012, zm], [x0, yBot - 0.012, zm], 0x86702c, 7, 0.85);
  riser(x0, mx, zm, yBot - rise, yBot - 0.012);
  quad([mx, yBot - rise, zm], [mx, yBot - rise, z1], [mx, yBot, z1], [mx, yBot, zm], 0x6e6a63, 0); // cheek of the first step
  tread(x0, mx, yBot - rise, zm, z1);
  riser(x0, mx, z1, yBot - 2 * rise, yBot - rise - 0.012);
  tread(x0, x1, yBot - 2 * rise, z1, z1 + run);
  riser(x0, x1, z1 + run, yBot - 3 * rise, yBot - 2 * rise - 0.012);
  tread(x0, x1, yBot - 3 * rise, z1 + run, zs);
  riser(x0, x1, zs, yP, yBot - 3 * rise - 0.012);
  quad([x0, yP, zs], [x1, yP, zs], [x1, yP, zF], [x0, yP, zF], 0x85817a, 4);

  // --- system map: aluminium frame standing proud of the cross wall, print sampled by the shader
  {
    const xa = mapX - mapW / 2, xb = mapX + mapW / 2, ya = mapY, yb = mapY + mapH, zf = z1 - mapD;
    quad([xb, ya, zf], [xa, ya, zf], [xa, yb, zf], [xb, yb, zf], 0xffffff, 2);
    const al = 0xa9aeb1;
    boxS(mapW + 2 * fr, fr, mapD + 0.004, mapX, ya - fr / 2, z1 - mapD / 2, al, 6, 0, 0.9);
    boxS(mapW + 2 * fr, fr, mapD + 0.004, mapX, yb + fr / 2, z1 - mapD / 2, al, 6, 0, 0.9);
    boxS(fr, mapH, mapD + 0.004, xa - fr / 2, (ya + yb) / 2, z1 - mapD / 2, al, 6, 0, 0.9);
    boxS(fr, mapH, mapD + 0.004, xb + fr / 2, (ya + yb) / 2, z1 - mapD / 2, al, 6, 0, 0.9);
  }

  // --- round brass handrails on cast brackets: level run at the top, down the pitch, along the
  // landing (and down the passage flight on the mouth side), returned into the wall at the ends
  const brass = 0xb3903f;
  const rail = (X, side, pts, brackets) => {
    const rx = X + side * 0.085;
    for (let i = 1; i < pts.length; i++) rodS(V(rx, pts[i - 1][1], pts[i - 1][0]), V(rx, pts[i][1], pts[i][0]), 0.022, brass, 10, 1.0);
    for (const p of pts) solid(new THREE.SphereGeometry(0.022, 10, 6).translate(rx, p[1], p[0]), brass, 6, 0, 1.0);
    for (const [z, y] of brackets) {
      const yb = y - 0.075;
      solid(new THREE.CylinderGeometry(0.032, 0.036, 0.014, 12).rotateZ(Math.PI / 2).translate(X + side * 0.007, yb, z), brass, 6, 0, 0.7);
      rodS(V(X + side * 0.012, yb, z), V(rx, yb, z), 0.009, brass, 6);
      rodS(V(rx, yb, z), V(rx, y - 0.02, z), 0.009, brass, 6);
    }
    // wall returns at both ends
    const a = pts[0], b = pts[pts.length - 1];
    rodS(V(X, a[1], a[0]), V(rx, a[1], a[0]), 0.02, brass, 8);
    rodS(V(X, b[1], b[0]), V(rx, b[1], b[0]), 0.02, brass, 8);
  };
  const H = 0.9, pitchY = (z) => W.y - ((z - z0) / run) * rise;
  const top = [z0 - 0.15, W.y + H], foot = [zl + run, yBot + H];
  const slope = [];
  for (let z = z0 + 0.35; z < zl; z += 1.25) slope.push([z, pitchY(z) + H]);
  rail(x0, 1, [top, [z0, W.y + H], foot, [zm - 0.05, yBot + H], [zs, yP + H], [zs + 0.35, yP + H]], [[top[0] + 0.1, top[1]], ...slope, [zl + 0.7, yBot + H], [zm + 0.9, yBot - 3 * rise + H]]);
  rail(x1, -1, [top, [z0, W.y + H], foot, [z1 - 0.1, yBot + H]], [[top[0] + 0.1, top[1]], ...slope, [zl + 0.9, yBot + H]]);

  // --- bulkhead lights on the side walls at the landing, cast boxes with glowing glass
  for (const [X, s] of [[x0, 1], [x1, -1]]) {
    const y = yBot + 1.85, z = zl + 0.45;
    boxS(0.05, 0.2, 0.32, X + s * 0.025, y, z, 0x2c2f2e, 6, 0, 0.3);
    boxS(0.045, 0.14, 0.26, X + s * 0.07, y, z, 0xfff1d0, 5, 2.4);
    for (const dz of [-0.065, 0, 0.065]) boxS(0.012, 0.155, 0.012, X + s * 0.095, y, z + dz, 0x2c2f2e, 6, 0, 0.3);
  }
  // the passage: fluorescent strips high on both walls near the mouth, a lit far end
  for (const [X, s] of [[x0, 1], [x1, -1]]) {
    boxS(0.06, 0.05, 1.2, X + s * 0.03, yC - 0.45, z1 + 1.1, 0x3a3d3c, 6, 0, 0.2);
    boxS(0.03, 0.035, 1.12, X + s * 0.065, yC - 0.48, z1 + 1.1, 0xf4f6ff, 5, 2.6);
  }
  // --- fare gates across the passage: stainless cabinets with a lit reader and arrow, glass paddles
  const zG = zs + 1.1, yG = yP;
  for (const [xc, w] of [[x0 + 0.11, 0.22], [0, 0.24], [x1 - 0.11, 0.22]]) {
    boxS(w, 1.0, 1.3, xc, yG + 0.5, zG, 0x9da3a7, 6, 0, 0.9);
    boxS(w + 0.01, 0.05, 1.32, xc, yG + 1.025, zG, 0x2d3236, 6, 0, 0.5);
    boxS(w * 0.6, 0.012, 0.16, xc, yG + 1.055, zG - 0.4, 0x45e0ff, 5, 2.2);
    boxS(w * 0.5, 0.1, 0.012, xc, yG + 0.85, zG - 0.656, 0x30ff70, 5, 2.4);
    boxS(w + 0.006, 0.08, 1.31, xc, yG + 0.04, zG, 0x3b3f42, 6, 0, 0.2);
    for (const s of [-1, 1]) {
      if (Math.abs(xc + s * w / 2) > x1 - 0.01) continue;
      boxS(0.22, 0.55, 0.03, xc + s * (w / 2 + 0.11), yG + 0.72, zG + 0.1, 0xb9d3dc, 6, 0, 1.2);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.userData.stair = { n, yBot, zl, zm, zs, yP, zF, yTop, mx, z0, run, rise, y: W.y };
  return g;
}

/** Headhouse sign mounts (panel layer): station panel above the arch, roundels on the sides. */
export const HEADHOUSE_SIGNS = {
  panel: { x: 0, y: 3.0, z: -HEADHOUSE.d / 2 - 0.235, w: 2.6, h: 0.49 },
  back: { y: 3.09, z: HEADHOUSE.d / 2 + 0.075, w: 2.5, h: 0.3 }, // name on the iron frieze, back face
  roundel: { y: 1.82, size: 0.86 }, // on the solid middle iron panel of each side
  inner: { y: 2.28, z: HEADHOUSE_WELL.z1 - 0.025, w: 1.5, h: 0.28 }, // station name inside, over the stair
};

/** T pylon: slim post with an illuminated roundel drum and a station name lightbox. */
export const PYLON = { roundelY: 3.55, roundelSize: 0.72, panelY: 2.72, panelW: 1.5, panelH: 0.28 };
export function buildPylon(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 14 : 6;
  k.cyl(0.13, 0.16, 0.35, frame, seg, 0, -0.15);
  k.cyl(0.07, 0.08, 3.1, frame, seg, 0, 0.2);
  // roundel drum
  k.add(new THREE.CylinderGeometry(0.4, 0.4, 0.1, lod === 0 ? 28 : 12).rotateX(Math.PI / 2), frame, T(0, PYLON.roundelY, 0));
  // station panel lightbox
  k.box(PYLON.panelW + 0.08, PYLON.panelH + 0.08, 0.1, frame, 0, PYLON.panelY, 0);
  return k.build();
}

/** Sidewalk stair entrance with glass canopy; opening faces -z, stairs descend towards +z. */
export const ENTRANCE = { w: 2.2, d: 4.6, h: 2.7 };
export function buildEntrance(lod = 0) {
  const k = new Kit();
  const { w, d, h } = ENTRANCE;
  // stair void: dark steps receding (fake depth)
  const n = lod === 0 ? 10 : 4;
  for (let i = 0; i < n; i++) {
    const z = -d / 2 + 0.25 + (i * (d - 0.5)) / n;
    const v = Math.round(0x48 * Math.pow(1 - i / n, 1.6) + 0x0c);
    const c = (v << 16) | (v << 8) | v;
    k.box(w - 0.3, 0.012, (d - 0.5) / n + 0.01, { color: c, rough: 0.95, grime: 0.2 }, 0, 0.004 + i * 0.0005, z);
    if (lod === 0 && i < 6) k.box(w - 0.3, 0.014, 0.05, { color: 0xc9a227, rough: 0.6, grime: 0.6 }, 0, 0.006, z - (d - 0.5) / n / 2 + 0.03);
  }
  // granite curb around the opening
  k.boxB(0.18, 0.25, d, granite, -w / 2 + 0.09, -0.1, 0);
  k.boxB(0.18, 0.25, d, granite, w / 2 - 0.09, -0.1, 0);
  k.boxB(w, 0.25, 0.18, granite, 0, -0.1, d / 2 - 0.09);
  // canopy posts + roof
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.boxB(0.08, h, 0.08, frame, sx * (w / 2 - 0.09), 0.1, sz * (d / 2 - 0.09));
    // side railings
    k.box(0.05, 0.05, d - 0.2, frame, sx * (w / 2 - 0.09), 1.05, 0);
    if (lod === 0) for (let i = 0; i < 9; i++) k.box(0.02, 0.9, 0.02, frame, sx * (w / 2 - 0.09), 0.6, -d / 2 + 0.3 + i * ((d - 0.6) / 8));
  }
  k.boxB(w + 0.3, 0.12, d + 0.3, frame, 0, h + 0.1, 0);
  k.boxB(w + 0.1, 0.03, d + 0.1, surf(S.glassClear, { color: 0x5f7f8f }), 0, h + 0.22, 0);
  // back glass wall + lit sign band over the opening
  k.box(w - 0.18, h - 0.4, 0.03, surf(S.glassClear, { color: 0x6c8796 }), 0, 0.1 + (h - 0.4) / 2 + 0.3, d / 2 - 0.09);
  k.box(w + 0.3, 0.32, 0.06, frame, 0, h - 0.05, -d / 2 - 0.12);
  return k.build();
}

/** Bus shelter frame (opaque parts). Faces -z (towards the curb). */
export const SHELTER = { w: 3.8, d: 1.55, h: 2.45 };
export function buildShelterFrame(lod = 0) {
  const k = new Kit();
  const { w, d, h } = SHELTER;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.boxB(0.09, h + 0.15, 0.09, frame, sx * (w / 2 - 0.05), -0.15, sz * (d / 2 - 0.05));
  // roof: shallow box with fascia + drip edge
  k.boxB(w + 0.3, 0.1, d + 0.35, frame, 0, h, -0.05);
  k.boxB(w + 0.32, 0.18, 0.04, frame, 0, h - 0.06, -d / 2 - 0.23);
  k.boxB(w + 0.2, 0.02, d + 0.25, { color: 0xd8dadb, rough: 0.6, grime: 0.6 }, 0, h - 0.01, -0.05);
  // glass panel rails
  k.box(w - 0.1, 0.05, 0.05, frame, 0, 0.15, d / 2 - 0.05);
  k.box(w - 0.1, 0.05, 0.05, frame, 0, h - 0.08, d / 2 - 0.05);
  // perch bench
  k.box(2.0, 0.05, 0.32, surf(S.steel, { color: 0xa9aeb2 }), -0.3, 0.6, d / 2 - 0.25);
  for (const x of [-1.1, 0.5]) k.boxB(0.05, 0.6, 0.05, frame, x, 0, d / 2 - 0.12);
  // ad lightbox on the right end (panel faces inserted separately)
  k.box(0.12, 1.9, 1.3, frame, w / 2 - 0.05, 1.15, 0);
  // light strip under the roof
  if (lod === 0) k.box(w - 0.4, 0.03, 0.08, { color: 0xf5f0e0, ch: CH.PANEL, grime: 0 }, 0, h - 0.02, 0);
  return k.build();
}

export function buildShelterGlass() {
  const k = new Kit();
  const { w, d, h } = SHELTER;
  const g = { color: 0xa9c4cf, rough: 0.05, metal: 0, ch: CH.GLASS, grime: 0.1 };
  k.box(w - 0.15, h - 0.3, 0.012, g, 0, 0.15 + (h - 0.3) / 2, d / 2 - 0.05);
  k.box(0.012, h - 0.3, d - 0.15, g, -w / 2 + 0.05, 0.15 + (h - 0.3) / 2, 0);
  return k.build();
}
export const SHELTER_AD = { x: SHELTER.w / 2 - 0.05, y: 1.15, w: 1.2, h: 1.8 };
