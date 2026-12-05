// 50 hidden bronze Freedom Trail medallions. Placement is deterministic (core/rng.js) and derived
// from the static map data only: one beside each landmark, one in each park/plaza, the rest along
// the cobbled lanes of Beacon Hill, the North End and the waterfront.
import * as THREE from 'three';
import { ROADS, ROAD_TYPES, PARKS, LANDMARKS } from '../world/mapdata.js';
import { pointInPoly } from '../world/geom.js';
import { RNG } from '../core/rng.js';
import { alongPolyline, polylineLength, roadClearance, inWater } from './geo.js';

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
    const off = t.width / 2 + (t.sidewalk || 2) * 0.62;
    for (let s = 6; s < L - 6; s += 8) {
      for (const side of [-1, 1]) {
        const p = alongPolyline(r.pts, s / L, side * off);
        if (roadClearance(p.x, p.z) < 0.35 || inWater(p.x, p.z) || inLandmark(p.x, p.z)) continue;
        cands.push({ x: p.x, z: p.z, road: r.name, lane: r.type === 'lane' });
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
    if (best && bd < 160) out.push({ x: best.x, z: best.z, hint: `Near ${l.name}`, area: l.id, sw: true });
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
      if (!pointInPoly(x, z, p.poly) || inWater(x, z) || roadClearance(x, z) < 4 || inLandmark(x, z) || taken(x, z)) continue;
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
    out.push({ x: c.x, z: c.z, hint: `On ${c.road}`, area: c.road, sw: true });
  }
  return out.slice(0, MEDALLION_COUNT).map((m, i) => ({ ...m, id: `medal_${String(i + 1).padStart(2, '0')}`, x: +m.x.toFixed(2), z: +m.z.toFixed(2) }));
}

function faceTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(54, 50, 6, 64, 64, 64);
  grd.addColorStop(0, '#e9b27a');
  grd.addColorStop(0.6, '#b8783f');
  grd.addColorStop(1, '#6e4220');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#5a3416';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 2;
  g.beginPath();
  g.arc(64, 64, 44, 0, Math.PI * 2);
  g.stroke();
  // star relief
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 13 : 30, a = -Math.PI / 2 + (i * Math.PI) / 5;
    g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  g.closePath();
  g.fillStyle = '#f3c58d';
  g.fill();
  g.strokeStyle = '#6a3d1a';
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,214,150,1)');
  grd.addColorStop(0.25, 'rgba(255,170,80,.55)');
  grd.addColorStop(1, 'rgba(255,140,40,0)');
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
  const geo = new THREE.CylinderGeometry(0.34, 0.36, 0.035, 32, 1);
  const face = faceTexture();
  const side = new THREE.MeshStandardMaterial({ color: 0xa8692f, metalness: 0.95, roughness: 0.3, emissive: 0x2a1204 });
  const cap = new THREE.MeshStandardMaterial({ map: face, metalness: 0.9, roughness: 0.34, emissive: 0x2a1204, emissiveMap: face, emissiveIntensity: 0.35 });
  const mesh = new THREE.InstancedMesh(geo, [side, cap, cap], items.length);
  mesh.name = 'medallions';
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const glowPos = new Float32Array(items.length * 3);
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
  const glowTex = glowTexture();
  const glowCol = new Float32Array(items.length * 3);
  glowGeo.setAttribute('color', new THREE.BufferAttribute(glowCol, 3));
  const glow = new THREE.Points(glowGeo, new THREE.PointsMaterial({ map: glowTex, size: 0.9, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffc890, vertexColors: true, toneMapped: false }));
  glow.frustumCulled = false;
  glow.name = 'medallion-glow';
  scene.add(glow);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let time = 0, nearList = [], nearT = 0;
  const reveal = []; // temporary hint markers
  const groundY = (x, z) => {
    const y = ctx.world?.groundHeight?.(x, z);
    return Number.isFinite(y) ? y : 0;
  };
  // sidewalk plaques sit on the raised walk even where groundHeight only reports the street level
  const walkY = Number(ctx.world?.sidewalkHeight) || 0.16;
  for (const it of items) it.y = it.sw ? Math.max(groundY(it.x, it.z), walkY) : groundY(it.x, it.z);

  function writeInstance(i, it) {
    if (found.has(it.id)) {
      m4.makeScale(0, 0, 0);
      glowPos[i * 3 + 1] = -1000;
    } else {
      q.setFromAxisAngle(up, i * 2.399);
      v.set(it.x, it.y + 0.012, it.z);
      m4.compose(v, q, s.set(1, 1, 1));
      glowPos[i * 3] = it.x;
      glowPos[i * 3 + 1] = it.y + 0.08;
      glowPos[i * 3 + 2] = it.z;
    }
    mesh.setMatrixAt(i, m4);
  }
  items.forEach((it, i) => writeInstance(i, it));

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
      mesh.instanceMatrix.needsUpdate = true;
      glowGeo.attributes.position.needsUpdate = true;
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
        nearList = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (!found.has(it.id) && Math.hypot(it.x - p.x, it.z - p.z) < 160) nearList.push(i);
        }
      }
      const pick = game.inVehicle() ? 3.2 : 1.7;
      for (const i of nearList) {
        const it = items[i];
        if (found.has(it.id)) continue;
        // a brief sun glint now and then, only when close enough to notice
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        const tw = Math.max(0, Math.sin(time * 1.3 + i * 1.7)) ** 24 * Math.max(0, 1 - d / 30);
        glowCol[i * 3] = glowCol[i * 3 + 1] = glowCol[i * 3 + 2] = 0.15 * Math.max(0, 1 - d / 12) + tw;
        if (game.live && !game.ride.active && Math.hypot(it.x - p.x, it.z - p.z) < pick) api.collect(it.id);
      }
      if (nearList.length) glowGeo.attributes.color.needsUpdate = true;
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
      mesh.instanceMatrix.needsUpdate = true;
      glowGeo.attributes.position.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh, glow);
      geo.dispose();
      side.dispose();
      cap.dispose();
      face.dispose();
      glowGeo.dispose();
      glow.material.dispose();
      glowTex.dispose();
    },
  };
  return api;
}
