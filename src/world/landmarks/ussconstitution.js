import * as THREE from 'three';
import { canvasTex } from './textures.js';

// USS Constitution: three-masted wooden frigate — black hull with the white gun-deck stripe and
// gunports, copper bottom, masts with tops, yards and furled sails, shrouds with ratlines, stays,
// bowsprit; moored beside a timber pier. Local: bow toward -z, waterline at y = -1.2.

const WL = -1.2;
const LEN = 62, BEAM = 13.3;
const KEEL = -7.2, DECK = 4.2;

export default function build(b) {
  const L = b.lib;
  L.define('uc_hull', { mapTex: hullTexture(), rough: 0.6, uv: 'keep', side: 'double', flood: { color: 0xffe2b8, intensity: 0.7, y0: -2, y1: 8, top: 0.5 } });
  L.define('uc_net', { mapTex: netTexture(), alphaTest: 0.5, rough: 0.9, uv: 'keep', ao: false, side: 'double' });
  const wood = 'woodDark';

  // ---------------------------------------------------------------- hull
  b.add(hullGeometry(), 'uc_hull', { uv: 'keep', ao: false });
  b.collider(0, 0, 0, BEAM / 2 - 0.5, 5, LEN / 2 - 2);
  // deck
  b.add(deckGeometry(DECK), 'wood', { uv: 'box' });
  // stern transom with windows, quarter galleries
  b.at({ z: LEN / 2 - 0.6 }, () => {
    b.box(9.2, 3.2, 0.5, 'hullBlack', { y0: DECK - 0.6, z: 0.4 });
    for (let i = 0; i < 6; i++) b.quad(0.9, 1.1, 'winSash', { x: -3.6 + i * 1.44, y: DECK + 1.0, z: 0.68, uvRect: [0, 0, 0.5, 1] });
    b.box(9.6, 0.25, 0.7, 'gold', { y0: DECK + 2.5, z: 0.45, tier: 'mid' });
    b.box(9.0, 0.6, 0.3, 'white', { y0: DECK - 0.9, z: 0.7, tier: 'mid' });
  });
  // bow: billethead and headrails
  b.at({ z: -LEN / 2 }, () => {
    b.box(0.6, 1.6, 2.4, 'hullBlack', { y0: DECK - 0.5, z: -1.2, rx: -0.5 });
    b.sphere(0.45, 'gold', { y: DECK + 1.0, z: -2.1, tier: 'mid' });
  });

  // ---------------------------------------------------------------- masts, yards, sails
  const masts = [
    { z: -16.5, h: 52, yards: [24, 19, 13, 8.5] },
    { z: 0.5, h: 60, yards: [28, 22, 15, 9.5] },
    { z: 16.5, h: 44, yards: [17, 14, 9.5, 6.5] },
  ];
  for (const m of masts) {
    const top1 = DECK + m.h * 0.38, top2 = DECK + m.h * 0.68;
    b.cyl(0.55, m.h * 0.42, wood, { z: m.z, y0: DECK - 0.5, r2: 0.45, seg: 10 });
    b.cyl(0.36, m.h * 0.34, wood, { z: m.z, y0: top1 - 1.5, r2: 0.28, seg: 8 });
    b.cyl(0.22, m.h * 0.34, wood, { z: m.z, y0: top2 - 1.5, r2: 0.1, seg: 6 });
    b.sphere(0.25, wood, { z: m.z, y: DECK + m.h + 0.2 });
    // tops (platforms) and crosstrees
    b.box(4.6, 0.3, 3.4, wood, { z: m.z, y0: top1 });
    b.box(3.2, 0.2, 1.6, wood, { z: m.z, y0: top2 });
    // yards with furled sails
    const ys = [top1 - 3.5, top1 + 4.5, top2 + 2.5, top2 + 7.5];
    m.yards.forEach((len, i) => {
      const y = ys[i];
      b.cyl(0.22 - i * 0.03, len, wood, { z: m.z + 0.5, y, rz: Math.PI / 2, seg: 6, x: 0 });
      b.cyl(0.42 - i * 0.06, len * 0.86, 'sail', { z: m.z + 0.75, y: y - 0.35, rz: Math.PI / 2, seg: 8 });
    });
    // shrouds with ratlines (alpha-tested net) from the channels to the tops, both sides
    for (const s of [-1, 1]) {
      const base = new THREE.Vector3(s * (BEAM / 2 + 0.4), DECK + 0.6, m.z);
      const topP = new THREE.Vector3(s * 2.0, top1, m.z);
      netQuad(b, base, topP, 4.4);
      netQuad(b, new THREE.Vector3(s * 2.1, top1 + 0.2, m.z), new THREE.Vector3(s * 0.5, top2, m.z), 2.4);
      // backstays
      b.tube([new THREE.Vector3(s * (BEAM / 2 + 0.2), DECK + 0.6, m.z + 5), new THREE.Vector3(0, top2 + 6, m.z)], 0.05, 'rope', { tier: 'mid', radial: 3 });
    }
  }
  // spanker boom + gaff on the mizzen
  b.cyl(0.18, 14, wood, { z: 23.5, y: DECK + 3, rx: Math.PI / 2 - 0.05, seg: 6 });
  b.cyl(0.15, 9, wood, { z: 20.5, y: DECK + 13, rx: Math.PI / 2 - 0.5, seg: 6 });
  // bowsprit + jibboom
  b.cyl(0.5, 16, wood, { z: -LEN / 2 - 6, y: DECK + 2.6, rx: -(Math.PI / 2 - 0.3), r2: 0.3, seg: 8 });
  b.cyl(0.25, 12, wood, { z: -LEN / 2 - 16, y: DECK + 5.8, rx: -(Math.PI / 2 - 0.25), r2: 0.12, seg: 6 });
  // fore-and-aft stays
  const stay = (a, c) => b.tube([a, c], 0.06, 'rope', { tier: 'mid', radial: 3 });
  stay(new THREE.Vector3(0, DECK + 52 * 0.68, -16.5), new THREE.Vector3(0, DECK + 7.8, -LEN / 2 - 20));
  stay(new THREE.Vector3(0, DECK + 52 * 0.38, -16.5), new THREE.Vector3(0, DECK + 3.6, -LEN / 2 - 8));
  stay(new THREE.Vector3(0, DECK + 52, -16.5), new THREE.Vector3(0, DECK + 8.4, -LEN / 2 - 22));
  stay(new THREE.Vector3(0, DECK + 60 * 0.68, 0.5), new THREE.Vector3(0, DECK + 52 * 0.6, -16.5));
  stay(new THREE.Vector3(0, DECK + 60, 0.5), new THREE.Vector3(0, DECK + 52 * 0.9, -16.5));
  stay(new THREE.Vector3(0, DECK + 44 * 0.68, 16.5), new THREE.Vector3(0, DECK + 60 * 0.45, 0.5));
  stay(new THREE.Vector3(0, DECK + 44, 16.5), new THREE.Vector3(0, DECK + 60 * 0.8, 0.5));
  // flag at the mizzen peak
  b.box(0.04, 1.8, 3.0, 'red', { z: 18.4, y: DECK + 45, tier: 'mid' });

  // ---------------------------------------------------------------- timber pier on the north side (local -x)
  b.box(9, 0.5, 80, 'wood', { x: -BEAM / 2 - 5.5, y0: -0.2 });
  b.solid(9, 2, 80, { x: -BEAM / 2 - 5.5, y0: -1.7 });
  b.inTier('mid', () => {
    for (let z = -38; z <= 38; z += 4) for (const x of [-BEAM / 2 - 1.3, -BEAM / 2 - 9.7]) b.cyl(0.28, 4, 'woodDark', { x, y0: -3.6, z, seg: 8 });
    for (let z = -36; z <= 36; z += 8) b.cyl(0.25, 0.7, 'iron', { x: -BEAM / 2 - 1.6, y0: 0.3, z, seg: 8 });
  });
  // gangway
  b.box(1.4, 0.15, 7, 'wood', { x: -BEAM / 2 - 0.8, y: DECK - 2.0, z: 4, rz: 0, rx: 0, ry: Math.PI / 2 });
  return { lod: { near: 150, mid: 800, cull: 2600 } };
}

function hullHalfWidth(t) {
  // t: 0 bow .. 1 stern
  const fore = Math.pow(Math.sin(Math.min(1, t / 0.42) * Math.PI / 2), 0.75);
  const aft = t > 0.8 ? 1 - Math.pow((t - 0.8) / 0.2, 2) * 0.32 : 1;
  return (BEAM / 2) * fore * aft;
}
function sheer(t) {
  return DECK + 1.1 + 1.6 * Math.pow(Math.abs(t - 0.55) / 0.55, 2);
}

function hullGeometry() {
  const nu = 40, nv = 12;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nu; i++) {
    const t = i / nu;
    const z = -LEN / 2 + t * LEN;
    const hw = Math.max(0.15, hullHalfWidth(t));
    const top = sheer(t);
    for (let side = -1; side <= 1; side += 2) {
      for (let j = 0; j <= nv; j++) {
        const v = j / nv;
        const y = KEEL + (top - KEEL) * v;
        // section: round bilge, slight tumblehome above the waterline
        const r = v < 0.55 ? Math.pow(Math.sin((v / 0.55) * Math.PI / 2), 0.55) : 1 - ((v - 0.55) / 0.45) * 0.1;
        const keelT = t < 0.04 ? t / 0.04 : 1; // stem tapers to the keel
        pos.push(side * hw * r * keelT, y, z);
        uv.push(side > 0 ? t * 0.5 : 1 - t * 0.5, (y - KEEL) / (sheer(0.55) + 1.6 - KEEL));
      }
    }
  }
  const row = (nv + 1) * 2;
  for (let i = 0; i < nu; i++) {
    for (let s = 0; s < 2; s++) {
      for (let j = 0; j < nv; j++) {
        const a = i * row + s * (nv + 1) + j, c = a + row;
        if (s === 1) idx.push(a, a + 1, c, a + 1, c + 1, c);
        else idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
  }
  // transom: close the stern
  const last = nu * row;
  for (let j = 0; j < nv; j++) idx.push(last + j, last + nv + 1 + j, last + j + 1, last + j + 1, last + nv + 1 + j, last + nv + 2 + j);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function deckGeometry(y) {
  const shape = new THREE.Shape();
  const n = 30;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = [hullHalfWidth(t) * 0.97, LEN / 2 - t * LEN];
    if (i === 0) shape.moveTo(p[0], p[1]);
    else shape.lineTo(p[0], p[1]);
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    shape.lineTo(-hullHalfWidth(t) * 0.97, LEN / 2 - t * LEN);
  }
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function netQuad(b, base, top, width) {
  // trapezoid net from a wide base (channel) to the top; plane contains both points
  const mid = new THREE.Vector3().addVectors(base, top).multiplyScalar(0.5);
  const up = new THREE.Vector3().subVectors(top, base);
  const h = up.length();
  up.normalize();
  const fwd = new THREE.Vector3(0, 0, 1);
  const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
  const g = new THREE.BufferGeometry();
  const w0 = width / 2, w1 = width * 0.18;
  const p = [
    [-w0, -h / 2], [w0, -h / 2], [w1, h / 2], [-w1, h / 2],
  ].map(([a, c]) => new THREE.Vector3().copy(mid).addScaledVector(fwd, a).addScaledVector(up, c));
  g.setAttribute('position', new THREE.Float32BufferAttribute([...p[0].toArray(), ...p[1].toArray(), ...p[2].toArray(), ...p[3].toArray()], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, width / 0.5, 0, (width / 0.5) * 0.59, h / 0.4, (width / 0.5) * 0.41, h / 0.4], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  void right;
  b.add(g, 'uc_net', { uv: 'keep', tier: 'mid', ao: false });
}

function hullTexture() {
  return canvasTex(2048, 256, (g, w, h) => {
    // v: 0 keel (bottom of canvas) .. 1 rail (top)
    const vy = (v) => h * (1 - v);
    const vTop = (sheer(0.55) + 1.6 - KEEL);
    const v = (y) => (y - KEEL) / vTop;
    // copper bottom below the waterline
    g.fillStyle = '#7a4a2c';
    g.fillRect(0, vy(v(WL)), w, h - vy(v(WL)));
    for (let i = 0; i < 400; i++) {
      g.fillStyle = i % 2 ? 'rgba(80,140,110,0.25)' : 'rgba(150,90,50,0.25)';
      g.fillRect((i * 37) % w, vy(v(WL)) + ((i * 13) % 60), 20, 8);
    }
    // black topsides
    g.fillStyle = '#111214';
    g.fillRect(0, 0, w, vy(v(WL)));
    // boot-top band at the waterline
    g.fillStyle = '#1c1c1c';
    g.fillRect(0, vy(v(WL + 0.5)), w, vy(v(WL)) - vy(v(WL + 0.5)));
    // white gun-deck stripe with gunports (both halves of the texture = both sides)
    const s0 = v(DECK - 2.6), s1 = v(DECK - 1.2);
    g.fillStyle = '#ecebe5';
    g.fillRect(0, vy(s1), w, vy(s0) - vy(s1));
    g.fillStyle = '#0d0d0e';
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < 15; i++) {
        const u = 0.12 + (i / 14) * 0.74;
        const x = (k === 0 ? u * 0.5 : 1 - u * 0.5) * w;
        g.fillRect(x - 12, vy(s1) + 4, 24, vy(s0) - vy(s1) - 8);
      }
    }
    // thin gilded rail line and wales
    g.fillStyle = '#b98f3a';
    g.fillRect(0, vy(v(DECK + 1.0)), w, 3);
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (let y = 0; y < vy(v(WL)); y += 6) g.fillRect(0, y, w, 1);
  });
}

function netTexture() {
  return canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#2a2018';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(w / 2, 0);
    g.lineTo(w / 2, h);
    g.stroke();
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    g.stroke();
  }, { repeat: true });
}
