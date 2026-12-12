// 50 hidden bronze Freedom Trail medallions. Placement is deterministic (core/rng.js) and derived
// from the static map data only: one beside each landmark, one in each park/plaza, the rest along
// the cobbled lanes of Beacon Hill, the North End and the waterfront.
import * as THREE from 'three';
import { ROADS, ROAD_TYPES, PARKS, LANDMARKS } from '../world/mapdata.js';
import { pointInPoly } from '../world/geom.js';
import { RNG } from '../core/rng.js';
import { alongPolyline, polylineLength, roadClearanceBelow, inWater } from './geo.js';

export const MEDALLION_COUNT = 50;

/** Pure placement (exported for tests). Returns [{ id, x, z, hint, area }]. */
// inside (or right against) a landmark footprint — models overhang their footprints a little; tested with both rotation senses to stay conservative
function inLandmark(x, z) {
  for (const l of LANDMARKS) {
    const f = l.footprint;
    if (!f) continue;
    const dx = x - l.pos.x, dz = z - l.pos.z;
    if (Math.hypot(dx, dz) > Math.hypot(f.w, f.d) / 2 + 6) continue;
    const c = Math.cos(l.rot || 0), s = Math.sin(l.rot || 0);
    for (const sg of [1, -1]) {
      const lx = dx * c + sg * dz * s, lz = -sg * dx * s + dz * c;
      if (Math.abs(lx) < f.w / 2 + 6 && Math.abs(lz) < f.d / 2 + 6) return true;
    }
  }
  return false;
}

export function placeMedallions() {
  const rng = new RNG('freedom-trail-medallions');
  const out = [];
  const taken = (x, z, r = 22) => out.some((m) => Math.hypot(m.x - x, m.z - z) < r);
  // sidewalk candidates every 8 m on both sides of every surface road
  const cands = [];
  for (const r of ROADS) {
    if (r.bridge || r.type === 'highway') continue;
    const t = ROAD_TYPES[r.type];
    const L = polylineLength(r.pts);
    // a third of the way in from the curb: clear of stoops, area railings and café tables
    const off = t.width / 2 + Math.min(1.1, (t.sidewalk || 2) * 0.35);
    for (let s = 6; s < L - 6; s += 8) {
      for (const side of [-1, 1]) {
        const p = alongPolyline(r.pts, s / L, side * off);
        if (roadClearanceBelow(p.x, p.z, 0.35) || inWater(p.x, p.z) || inLandmark(p.x, p.z)) continue;
        cands.push({ x: p.x, z: p.z, road: r.name, lane: r.type === 'lane', yaw: p.heading });
      }
    }
  }
  // 1) one beside every landmark
  for (const l of LANDMARKS) {
    let best = null, bd = 1e9;
    for (const c of cands) {
      const d = Math.hypot(c.x - l.pos.x, c.z - l.pos.z);
      if (d > 18 && d < bd && !taken(c.x, c.z)) {
        bd = d;
        best = c;
      }
    }
    if (best && bd < 160) out.push({ x: best.x, z: best.z, hint: `Near ${l.name}`, area: l.id, sw: true, yaw: best.yaw });
  }
  // 2) one inside each park / plaza
  for (const p of PARKS) {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const q of p.poly) {
      minX = Math.min(minX, q.x);
      maxX = Math.max(maxX, q.x);
      minZ = Math.min(minZ, q.z);
      maxZ = Math.max(maxZ, q.z);
    }
    for (let k = 0; k < 200; k++) {
      const x = rng.float(minX, maxX), z = rng.float(minZ, maxZ);
      if (!pointInPoly(x, z, p.poly) || inWater(x, z) || roadClearanceBelow(x, z, 4) || inLandmark(x, z) || taken(x, z)) continue;
      out.push({ x, z, hint: `Somewhere in ${p.name}`, area: p.id, sw: false });
      break;
    }
  }
  // 3) fill the rest on cobbled lanes first, then anywhere on the sidewalks
  const lanes = rng.shuffle(cands.filter((c) => c.lane));
  const rest = rng.shuffle(cands.filter((c) => !c.lane));
  for (const c of [...lanes, ...rest]) {
    if (out.length >= MEDALLION_COUNT) break;
    if (taken(c.x, c.z, 60)) continue;
    out.push({ x: c.x, z: c.z, hint: `On ${c.road}`, area: c.road, sw: true, yaw: c.yaw });
  }
  return out.slice(0, MEDALLION_COUNT).map((m, i) => ({ ...m, id: `medal_${String(i + 1).padStart(2, '0')}`, x: +m.x.toFixed(2), z: +m.z.toFixed(2) }));
}

// Plaque face: cast-bronze look with a faceted five-point star, a beaded inner ring and a raised
// rim. Returns { map, bump }: the bump (height) map gives the star and rim real relief in the light.
function faceTextures() {
  const N = 256, C = N / 2;
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    return [c, c.getContext('2d')];
  };
  const [cm, g] = mk();
  const [ch, h] = mk();
  // base bronze with a soft patina toward the edge
  const grd = g.createRadialGradient(C - 18, C - 22, 10, C, C, C);
  grd.addColorStop(0, '#d9a066');
  grd.addColorStop(0.55, '#a8682f');
  grd.addColorStop(0.9, '#6f4320');
  grd.addColorStop(1, '#4e2e14');
  g.fillStyle = grd;
  g.fillRect(0, 0, N, N);
  h.fillStyle = '#404040';
  h.fillRect(0, 0, N, N);
  // raised outer rim and a recessed channel inside it
  const ring = (ctx2, r, w, style) => {
    ctx2.strokeStyle = style;
    ctx2.lineWidth = w;
    ctx2.beginPath();
    ctx2.arc(C, C, r, 0, Math.PI * 2);
    ctx2.stroke();
  };
  ring(g, C - 9, 14, '#c58a50');
  ring(g, C - 3, 4, '#5a3416');
  ring(g, C - 18, 3, '#4a2a10');
  ring(h, C - 9, 14, '#e0e0e0');
  ring(h, C - 18, 4, '#202020');
  // beaded inner ring
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2, x = C + Math.cos(a) * (C - 30), y = C + Math.sin(a) * (C - 30);
    g.fillStyle = '#e2ad74';
    g.beginPath();
    g.arc(x, y, 3.2, 0, Math.PI * 2);
    g.fill();
    h.fillStyle = '#b8b8b8';
    h.beginPath();
    h.arc(x, y, 3.2, 0, Math.PI * 2);
    h.fill();
  }
  // faceted star: each point split along its ridge into a lit and a shaded half
  const R = 72, r = 29;
  const pt = (k, rad) => {
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    return [C + Math.cos(a) * rad, C + Math.sin(a) * rad];
  };
  for (let k = 0; k < 10; k++) {
    const tip = k % 2 === 0;
    const [x1, y1] = pt(k, tip ? R : r), [x2, y2] = pt(k + 1, tip ? r : R);
    const mid = ((k + 0.5) * Math.PI) / 5 - Math.PI / 2;
    const lit = Math.cos(mid + Math.PI * 0.75) * 0.5 + 0.5; // light from the upper left
    const tone = Math.round(150 + lit * 95);
    g.fillStyle = `rgb(${tone}, ${Math.round(tone * 0.72)}, ${Math.round(tone * 0.45)})`;
    g.beginPath();
    g.moveTo(C, C);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.closePath();
    g.fill();
    // height: ridges high, valleys lower, center highest
    const hg = h.createLinearGradient(C, C, (x1 + x2) / 2, (y1 + y2) / 2);
    hg.addColorStop(0, '#ffffff');
    hg.addColorStop(1, '#a0a0a0');
    h.fillStyle = hg;
    h.beginPath();
    h.moveTo(C, C);
    h.lineTo(x1, y1);
    h.lineTo(x2, y2);
    h.closePath();
    h.fill();
  }
  g.strokeStyle = 'rgba(70,40,15,0.8)';
  g.lineWidth = 1.5;
  g.beginPath();
  for (let k = 0; k <= 10; k++) {
    const [x, y] = pt(k, k % 2 ? r : R);
    if (k) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.stroke();
  const map = new THREE.CanvasTexture(cm);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(ch);
  bump.anisotropy = 8;
  return { map, bump };
}

// a four-point glint (thin rays + pin-point core), not a glowing ball
function sparkleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'lighter';
  for (const [w, h] of [[30, 1.6], [1.6, 30], [12, 1], [1, 12]]) {
    const rot = w === 12 || h === 12 ? Math.PI / 4 : 0;
    g.save();
    g.translate(32, 32);
    g.rotate(rot);
    const grd = w > h ? g.createLinearGradient(-w, 0, w, 0) : g.createLinearGradient(0, -h, 0, h);
    grd.addColorStop(0, 'rgba(255,240,215,0)');
    grd.addColorStop(0.5, 'rgba(255,248,232,0.9)');
    grd.addColorStop(1, 'rgba(255,240,215,0)');
    g.fillStyle = grd;
    g.fillRect(-w, -h, w * 2, h * 2);
    g.restore();
  }
  const core = g.createRadialGradient(32, 32, 0, 32, 32, 6);
  core.addColorStop(0, 'rgba(255,255,245,1)');
  core.addColorStop(1, 'rgba(255,230,190,0)');
  g.fillStyle = core;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// speckled gray granite for the paving stone the plaque is set into
function graniteTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#8f8c88';
  g.fillRect(0, 0, 128, 128);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1400; i++) {
    const v = rnd();
    g.fillStyle = v < 0.45 ? 'rgba(40,38,36,0.55)' : v < 0.8 ? 'rgba(200,196,190,0.5)' : 'rgba(120,96,86,0.45)';
    g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1.3, 1.3);
  return t;
}

// a square granite paving stone (beveled edges) with a countersunk round recess for the plaque
function settingGeometry() {
  const S = 0.43, rr = 0.05;
  const sh = new THREE.Shape();
  sh.moveTo(-S + rr, -S);
  sh.lineTo(S - rr, -S);
  sh.quadraticCurveTo(S, -S, S, -S + rr);
  sh.lineTo(S, S - rr);
  sh.quadraticCurveTo(S, S, S - rr, S);
  sh.lineTo(-S + rr, S);
  sh.quadraticCurveTo(-S, S, -S, S - rr);
  sh.lineTo(-S, -S + rr);
  sh.quadraticCurveTo(-S, -S, -S + rr, -S);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.3, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.016, bevelSegments: 2, curveSegments: 40 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -0.016, 0); // top face 1.6 cm above the paving, the rest sunk into it
  return g;
}

// soft warm pool of light on the paving around the plaque (the plaque covers the bright center)
function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    grd.addColorStop(t, `rgba(255,255,255,${(Math.exp(-t * t * 4.5) * (1 - t * t)).toFixed(3)})`);
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function createCollectibles(game) {
  const { ctx, hud, markers } = game;
  const items = placeMedallions();
  const found = new Set(game.store.data.collectibles);
  const scene = ctx.engine.scene;
  // like the real trail markers: a bronze plaque set flush into the sidewalk (cap faces up)
  // a bronze plaque inset a few millimeters into a granite paving stone (cap faces up)
  const geo = new THREE.CylinderGeometry(0.29, 0.29, 0.03, 48, 1);
  const { map: face, bump: faceBump } = faceTextures();
  const side = new THREE.MeshStandardMaterial({ color: 0x8a5426, metalness: 0.9, roughness: 0.4, emissive: 0x1a0a02 });
  const cap = new THREE.MeshStandardMaterial({ map: face, bumpMap: faceBump, bumpScale: 6, metalness: 0.85, roughness: 0.34, emissive: 0x3a1a06, emissiveMap: face, emissiveIntensity: 0.3 });
  const mesh = new THREE.InstancedMesh(geo, [side, cap, cap], items.length);
  mesh.name = 'medallions';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const setGeo = settingGeometry();
  const graniteTex = graniteTexture();
  const setMat = new THREE.MeshStandardMaterial({ map: graniteTex, color: 0xb4b0aa, roughness: 0.72, metalness: 0.02 });
  const setting = new THREE.InstancedMesh(setGeo, setMat, items.length);
  setting.name = 'medallion-settings';
  setting.receiveShadow = true;
  setting.frustumCulled = false;
  scene.add(setting);
  const glowPos = new Float32Array(items.length * 3);
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
  const glowTex = sparkleTexture();
  const glowCol = new Float32Array(items.length * 3);
  glowGeo.setAttribute('color', new THREE.BufferAttribute(glowCol, 3));
  const glow = new THREE.Points(glowGeo, new THREE.PointsMaterial({ map: glowTex, size: 0.7, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xfff0dc, vertexColors: true, toneMapped: false }));
  glow.frustumCulled = false;
  glow.name = 'medallion-glint';
  scene.add(glow);
  const poolTex = poolTexture();
  const poolGeo = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffb56e, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const pool = new THREE.InstancedMesh(poolGeo, poolMat, items.length);
  pool.name = 'medallion-pool';
  pool.frustumCulled = false;
  pool.renderOrder = 4;
  pool.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(items.length * 3), 3);
  scene.add(pool);
  const SHOW = 46; // plaques (and their pools) only exist near the player unless a hint revealed them

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let time = 0, nearList = [], nearT = 0;
  const fwd = new THREE.Vector3();
  const reveal = []; // temporary hint markers
  const groundY = (x, z) => {
    const y = ctx.world?.groundHeight?.(x, z);
    return Number.isFinite(y) ? y : 0;
  };
  // sidewalk plaques sit on the raised walk even where groundHeight only reports the street level
  const walkY = Number(ctx.world?.sidewalkHeight) || 0.16;
  for (const it of items) it.y = it.sw ? Math.max(groundY(it.x, it.z), walkY) : groundY(it.x, it.z);

  // [perf] only plaques near the player are drawn, packed into the first instance slots with
  // mesh.count = their number: the 3 instanced meshes used to draw every medallion in the city
  // (zero-scaled when hidden), ~150k triangles in every view. Glints stay indexed by item.
  const slotOf = new Int32Array(items.length).fill(-1);
  let packDirty = true;
  function writeInstance(i, it) {
    packDirty = true;
    if (found.has(it.id) || !it.vis) {
      glowPos[i * 3 + 1] = -1000;
      return;
    }
    glowPos[i * 3] = it.x;
    glowPos[i * 3 + 1] = it.y + 0.07;
    glowPos[i * 3 + 2] = it.z;
  }
  function pack() {
    packDirty = false;
    let k = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (found.has(it.id) || !it.vis) {
        slotOf[i] = -1;
        continue;
      }
      slotOf[i] = k;
      // stone squared to the street; the plaque's star points along it
      q.setFromAxisAngle(up, it.yaw ?? i * 2.399);
      v.set(it.x, it.y, it.z);
      m4.compose(v, q, s.set(1, 1, 1));
      setting.setMatrixAt(k, m4);
      v.set(it.x, it.y - 0.003, it.z); // plaque top 4 mm below the stone's top face
      m4.compose(v, q, s.set(1, 1, 1));
      mesh.setMatrixAt(k, m4);
      m4.makeTranslation(it.x, it.y + 0.004, it.z);
      pool.setMatrixAt(k, m4);
      k++;
    }
    mesh.count = setting.count = pool.count = k;
  }
  const flush = () => {
    if (packDirty) pack();
    mesh.instanceMatrix.needsUpdate = true;
    setting.instanceMatrix.needsUpdate = true;
    pool.instanceMatrix.needsUpdate = true;
    glowGeo.attributes.position.needsUpdate = true;
  };
  // visibility by distance (re-evaluated twice a second); hint reveals keep far plaques shown
  function refreshVisibility(p) {
    let changed = false;
    const revealed = new Set(reveal.map((r) => r.id));
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const vis = !found.has(it.id) && (Math.hypot(it.x - p.x, it.z - p.z) < SHOW || revealed.has(it.id));
      if (vis !== it.vis) {
        it.vis = vis;
        writeInstance(i, it);
        changed = true;
      }
      if (!vis) glowCol[i * 3] = glowCol[i * 3 + 1] = glowCol[i * 3 + 2] = 0;
    }
    if (changed) flush();
    return changed;
  }
  items.forEach((it, i) => {
    it.vis = false;
    writeInstance(i, it);
  });
  flush();

  const api = {
    items,
    total: items.length,
    get found() {
      return found.size;
    },
    isFound: (id) => found.has(id),
    collect(id) {
      const i = items.findIndex((it) => it.id === id);
      if (i < 0 || found.has(id)) return false;
      const it = items[i];
      found.add(id);
      game.store.data.collectibles = [...found];
      game.store.data.stats.medallions = found.size;
      writeInstance(i, it);
      flush();
      for (const r of reveal) if (r.id === id) r.m.remove();
      game.audio?.play?.('medallion', { position: { x: it.x, y: it.y + 1, z: it.z } });
      game.addMoney(25, null);
      const name = `Bronze medallion ${found.size}/${items.length}`;
      // the UI layer toasts collectible:found itself; only draw our own feed without it
      if (typeof ctx.ui?.toast !== 'function') hud.feed({ text: name, sub: it.hint, amount: 25, icon: 'medallion', color: '#c98a4b' });
      const n = found.size;
      if (n >= 1) game.achievements.unlock('bronze_age');
      if (n >= 10) game.achievements.unlock('trail_blazer');
      if (n >= 25) game.achievements.unlock('hidden_history');
      if (n >= items.length) game.achievements.unlock('medallion_master');
      ctx.events.emit('collectible:found', { ...it, name, kind: 'medallion', count: n, total: items.length });
      game.autosave('collectible');
      return true;
    },
    revealNearest(n = 3, seconds = 240) {
      const p = game.pos();
      const list = items.filter((it) => !found.has(it.id)).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, n);
      for (const it of list) {
        const m = markers.add({ x: it.x, z: it.z, radius: 1.2, icon: 'medallion', color: '#c98a4b', small: true, beam: true, beamHeight: 30, kind: 'hint', label: 'Medallion', mapMarker: 'collectible' });
        reveal.push({ id: it.id, m, t: seconds });
      }
      nearT = 0;
      return list;
    },
    nearest(p = game.pos()) {
      let best = null, bd = Infinity;
      for (const it of items) {
        if (found.has(it.id)) continue;
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        if (d < bd) {
          bd = d;
          best = it;
        }
      }
      return best && { ...best, distance: bd };
    },
    update(dt) {
      time += dt;
      const p = game.pos();
      nearT -= dt;
      if (nearT <= 0) {
        nearT = 0.5;
        if (refreshVisibility(p) || nearList.length) {
          glowGeo.attributes.color.needsUpdate = true;
          pool.instanceColor.needsUpdate = true;
        }
        nearList = [];
        for (let i = 0; i < items.length; i++) if (items[i].vis) nearList.push(i);
      }
      // drive over it to grab it; on foot step onto it or press F when the prompt shows
      const pick = game.inVehicle() ? 3.2 : 0.6;
      const breathe = 0.85 + 0.15 * Math.sin(time * 1.6);
      // pool, shimmer and glint are play affordances: plain landmark/street captures only show the plaque
      const live = game.live ? 1 : 0;
      // a soft shimmer washes over every plaque in reach about every 3 s (one shared material: cheap)
      const sweep = Math.max(0, Math.sin(time * 2.1)) ** 10;
      cap.emissiveIntensity = 0.3 + 0.6 * sweep * live;
      const cam = ctx.engine.camera;
      cam.getWorldDirection(fwd);
      const onFoot = live && !game.inVehicle() && !game.ride.active;
      let promptIt = null, promptD = 3.0;
      for (const i of nearList) {
        const it = items[i];
        if (found.has(it.id)) continue;
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        // warm pool fades out between 12 and 40 m; a brief four-point glint now and then up close
        const f = Math.min(1, Math.max(0, 1 - (d - 12) / 28));
        const pv = (0.08 + 0.12 * f) * breathe * (d < SHOW ? f + 0.25 * (1 - f) : 1);
        if (slotOf[i] >= 0) pool.instanceColor.setXYZ(slotOf[i], pv * live, pv * live, pv * live);
        // the glint rides the tail of the shimmer, staggered a little per plaque
        const tw = Math.max(0, Math.sin(time * 2.1 - 0.45 - (i % 3) * 0.12)) ** 22 * Math.max(0, 1 - d / 30);
        glowCol[i * 3] = glowCol[i * 3 + 1] = glowCol[i * 3 + 2] = tw * live;
        if (game.live && !game.ride.active && d < pick) {
          api.collect(it.id);
          continue;
        }
        // world prompt: within reach of the player and in front of the camera
        const cx = it.x - cam.position.x, cz = it.z - cam.position.z;
        if (onFoot && d < promptD && (cx * fwd.x + cz * fwd.z) / (Math.hypot(cx, cz) || 1) > 0.5) {
          promptD = d;
          promptIt = it;
        }
      }
      if (promptIt) {
        game.requestPrompt(['F', `Medallion ${found.size + 1}/${items.length}`, 'collect', { x: promptIt.x, y: promptIt.y + 0.5, z: promptIt.z }], 'collect');
        if (game.promptOwner === 'collect' && ctx.input?.pressed?.('interact') && !hud.menuOpen) api.collect(promptIt.id);
      } else game.requestPrompt(null, 'collect');
      if (nearList.length) {
        glowGeo.attributes.color.needsUpdate = true;
        pool.instanceColor.needsUpdate = true;
      }
      for (let k = reveal.length - 1; k >= 0; k--) {
        if ((reveal[k].t -= dt) <= 0) {
          reveal[k].m.remove();
          reveal.splice(k, 1);
        }
      }
    },
    reloadFromSave() {
      found.clear();
      for (const id of game.store.data.collectibles) found.add(id);
      items.forEach((it, i) => writeInstance(i, it));
      flush();
    },
    dispose() {
      scene.remove(mesh, setting, glow, pool);
      setGeo.dispose();
      setMat.dispose();
      graniteTex.dispose();
      poolGeo.dispose();
      poolMat.dispose();
      poolTex.dispose();
      geo.dispose();
      side.dispose();
      cap.dispose();
      face.dispose();
      faceBump.dispose();
      glowGeo.dispose();
      glow.material.dispose();
      glowTex.dispose();
    },
  };
  return api;
}
