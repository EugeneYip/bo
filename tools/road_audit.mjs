#!/usr/bin/env node
// Drivability audit: walks every lane of the road graph (edge lanes, junction connectors, bridges,
// highways) in the running game and reports, with world coordinates and the owner responsible:
//   a. surface   downward physics ray every `step` m must hit a STATIC drivable surface near the lane
//                profile: gaps / water, vertical steps > 0.25 m, slopes > 12 % off intended bridge ramps
//                (> 18 % on ramps), lanes running over curbs / sidewalks
//   b. collider  carriageway volume (lane width x step, 0.3-3.5 m above the surface) against STATIC
//                and PROP colliders (buildings, landmarks, props, layout walls/barriers)
//   c. visual    building / landmark triangles inside the same lane volume (with or without a
//                collider), trees standing in lanes, knockable props parked in lanes
//   d. bridges   deck-end heights vs approach heights, physical step at each deck end, ramp slope
//
//   node tools/road_audit.mjs [--quick | --medium] [--quality high] [--step 2] [--out .qa/road_audit]
//                             [--edges <name regex>] [--no-visual] [--url http://..]
//                             [--baseline <defects.json>]
//
// --baseline: compare with an earlier defects.json and list NEW and FIXED defects (matched by kind,
// owner, object and position within 6 m). With a baseline the exit code is 1 only when a NEW
// critical defect appears, so merges can be gated while known defects are being worked on.
// Committed baselines: .qa/baseline_YYYY-MM-DD.json (full audit on main that day), e.g.
//   node tools/road_audit.mjs --medium --baseline .qa/baseline_2026-12-07.json
// Defects of a pass that only one of the two runs made (e.g. trees / knockables, skipped by
// --quick) are listed as NOT COMPARED, never as NEW or FIXED.
//
// --quick:  3 m sampling, quality low, no tree/knockable pass (~45 s + slot wait).
// --medium: 2 m sampling, quality medium, all passes incl. trees and knockable props (~1-2 min).
// (default / full: 2 m, quality high, all passes.) Every mode prints RESULT PASS/FAIL and exits 1 on
// any critical defect. Writes <out>/defects.json (full list, most severe first) + summary.txt.
// Collider ownership comes from the boot-phase hook in tools/qa_common.mjs (no game code changes).
import fs from 'node:fs';
import path from 'node:path';
import { launchGame, parseArgs, root, ensureDir } from './qa_common.mjs';

const args = parseArgs();
const quick = !!args.quick;
const medium = !quick && !!args.medium;
const mode = quick ? 'quick' : medium ? 'medium' : 'full';
const out = ensureDir(path.resolve(root, args.out || `.qa/road_audit${mode === 'full' ? '' : `_${mode}`}`));
const opts = {
  step: +(args.step || (quick ? 3 : 2)),
  edges: args.edges || null,
  visual: !args['no-visual'],
  extras: !quick && !args['no-extras'],
};
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// ------------------------------------------------------------------------------------------------
// In-page audit (serialised into the page; must not reference node-scope variables)
async function pageAudit(o) {
  const ctx = window.__game.ctx;
  const { RAPIER, world } = ctx.physics;
  const W = ctx.world;
  const RG = W.roadGraph;
  const tags = window.__qa ? window.__qa.tags : new Map();
  const STATIC = 1, PROP = 2;
  const qg = (m, f) => ((m & 0xffff) << 16) | (f & 0xffff);
  const F = RAPIER.QueryFilterFlags;
  const FLAGS = F.EXCLUDE_DYNAMIC | F.EXCLUDE_KINEMATIC | F.EXCLUDE_SENSORS;
  const G_STATIC = qg(0xffff, STATIC), G_BLOCK = qg(0xffff, STATIC | PROP);
  const edgeRe = o.edges ? new RegExp(o.edges, 'i') : null;
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const timing = {};
  let tt = performance.now();
  const lap = (k) => {
    const n = performance.now();
    timing[k] = Math.round(n - tt);
    tt = n;
  };

  // ---------- ownership lookups ----------
  const pip = (x, z, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
    return inside;
  };
  const segDist = (px, pz, a, b) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / L2));
    return Math.hypot(px - a.x - dx * t, pz - a.z - dz * t);
  };
  const lots = W.lots || [];
  const LC = 40;
  const lotGrid = new Map();
  lots.forEach((lot, i) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of lot.poly) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    for (let gx = Math.floor((minX - 8) / LC); gx <= Math.floor((maxX + 8) / LC); gx++)
      for (let gz = Math.floor((minZ - 8) / LC); gz <= Math.floor((maxZ + 8) / LC); gz++) {
        const k = gx * 100003 + gz;
        if (!lotGrid.has(k)) lotGrid.set(k, []);
        lotGrid.get(k).push(i);
      }
  });
  function lotAt(x, z) {
    const cand = lotGrid.get(Math.floor(x / LC) * 100003 + Math.floor(z / LC)) || [];
    let best = null, bd = 1e9;
    for (const i of cand) {
      const poly = lots[i].poly;
      if (pip(x, z, poly)) return { i, d: 0 };
      for (let k = 0; k < poly.length; k++) {
        const d = segDist(x, z, poly[k], poly[(k + 1) % poly.length]);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    }
    return best == null ? null : { i: best, d: bd };
  }
  const lotDesc = (hit) => {
    if (!hit) return null;
    const L = lots[hit.i];
    return { lot: hit.i, district: L.district, style: L.style, lotCenter: { x: r1(L.center.x), z: r1(L.center.z) }, distToLot: r1(hit.d), lotPoly: L.poly.map((p) => [r1(p.x), r1(p.z)]) };
  };

  const lmList = [];
  if (ctx.landmarks) {
    for (const [id, e] of ctx.landmarks) {
      const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      e.object.updateMatrixWorld(true);
      e.object.traverse((m) => {
        if (!m.isMesh || !m.geometry) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox;
        for (const cx of [bb.min.x, bb.max.x])
          for (const cz of [bb.min.z, bb.max.z]) {
            const v = { x: cx, y: 0, z: cz };
            const el = m.matrixWorld.elements;
            const wx = el[0] * v.x + el[8] * v.z + el[12], wz = el[2] * v.x + el[10] * v.z + el[14];
            b.minX = Math.min(b.minX, wx); b.maxX = Math.max(b.maxX, wx); b.minZ = Math.min(b.minZ, wz); b.maxZ = Math.max(b.maxZ, wz);
          }
      });
      lmList.push({ id, pos: e.def.pos, b, name: e.def.name || id });
    }
  }
  function landmarkAt(x, z) {
    let best = null, bd = 1e9;
    for (const L of lmList) {
      const inside = x >= L.b.minX - 2 && x <= L.b.maxX + 2 && z >= L.b.minZ - 2 && z <= L.b.maxZ + 2;
      const d = Math.hypot(x - L.pos.x, z - L.pos.z) * (inside ? 0.25 : 1);
      if (d < bd) {
        bd = d;
        best = L;
      }
    }
    return best ? best.id : null;
  }

  // props: instance positions of every layer
  const propPts = [];
  const PC = 4;
  const propGrid = new Map();
  if (ctx.props && ctx.props.layers) {
    for (const [name, L] of Object.entries(ctx.props.layers)) {
      if (!L || !L.mats || !L.count) continue;
      for (let i = 0; i < L.count; i++) {
        const e = L.mats;
        const x = e[i * 16 + 12], y = e[i * 16 + 13], z = e[i * 16 + 14];
        const p = { layer: name, id: i, x, y, z };
        propPts.push(p);
        const k = Math.floor(x / PC) * 100003 + Math.floor(z / PC);
        if (!propGrid.has(k)) propGrid.set(k, []);
        propGrid.get(k).push(p);
      }
    }
  }
  function propAt(x, z, r = 2.5) {
    let best = null, bd = r;
    for (let gx = Math.floor((x - r) / PC); gx <= Math.floor((x + r) / PC); gx++)
      for (let gz = Math.floor((z - r) / PC); gz <= Math.floor((z + r) / PC); gz++)
        for (const p of propGrid.get(gx * 100003 + gz) || []) {
          const d = Math.hypot(p.x - x, p.z - z);
          if (d < bd) {
            bd = d;
            best = p;
          }
        }
    return best ? { layer: best.layer, instance: best.id, dist: r2(bd) } : null;
  }

  const LAYOUT_SEQ = ['ground base trimesh', 'street trimesh (curbs, sidewalks, medians, barriers, walls)', 'bridge deck trimesh', 'riverbed box'];
  const colCache = new Map();
  function colInfo(c) {
    let r = colCache.get(c.handle);
    if (r) return r;
    const tg = tags.get(c.handle) || { phase: 'unknown', seq: -1 };
    const t = c.translation();
    const st = c.shape.type;
    const shapeName = { 0: 'ball', 1: 'cuboid', 2: 'capsule', 6: 'trimesh', 10: 'cylinder', 12: 'roundCuboid' }[st] || `shape${st}`;
    const member = c.collisionGroups() >>> 16;
    r = { handle: c.handle, phase: tg.phase, seq: tg.seq, shape: shapeName, group: member & STATIC ? 'STATIC' : member & PROP ? 'PROP' : `0x${member.toString(16)}`, x: r1(t.x), y: r1(t.y), z: r1(t.z) };
    if (st === 1 || st === 12) {
      const h = c.halfExtents();
      r.half = { x: r2(h.x), y: r2(h.y), z: r2(h.z) };
      const q = c.rotation();
      r.yawDeg = Math.round((2 * Math.atan2(q.y, q.w) * 180) / Math.PI);
      r.top = r1(t.y + h.y);
      r.bottom = r1(t.y - h.y);
    }
    if (st === 10) {
      r.radius = r2(c.radius());
      r.halfHeight = r2(c.halfHeight());
    }
    let owner = tg.phase;
    let what = shapeName;
    if (tg.phase === 'layout') {
      what = LAYOUT_SEQ[tg.seq] || (st === 1 ? 'placeholder building box' : 'layout collider');
    } else if (tg.phase === 'buildings') {
      const L = lotDesc(lotAt(t.x, t.z));
      r.building = L;
      what = c.collisionGroups() >>> 16 & PROP ? 'building stoop/ramp plate' : 'building collider';
    } else if (tg.phase === 'landmarks') {
      r.landmark = landmarkAt(t.x, t.z);
      what = `landmark ${r.landmark} collider`;
    } else if (tg.phase === 'props') {
      r.prop = propAt(t.x, t.z);
      what = `prop ${r.prop ? r.prop.layer : '?'} collider`;
      owner = 'props';
    }
    r.owner = owner === 'layout' ? 'layout' : owner === 'atmosphere' ? 'atmosphere' : owner;
    r.what = what;
    colCache.set(c.handle, r);
    return r;
  }

  // ---------- deck profile ----------
  // Lane polylines on straight bridges carry only their end heights, so the expected surface on a
  // bridge comes from the layout's own deck profile (roads.deckHeight, imported from the same
  // module instance the game uses) at the closest centreline parameter.
  // window.__game.deckHeight works on dev and production (vite preview) builds alike; the source
  // import below only resolves on a dev server and is kept for builds older than that hook.
  let deckHeight = typeof window.__game.deckHeight === 'function' ? window.__game.deckHeight : null;
  if (!deckHeight) {
    try {
      deckHeight = (await import('/src/world/roads.js')).deckHeight;
    } catch (err) {
      deckHeight = null;
    }
  }
  if (typeof deckHeight !== 'function') console.warn('road_audit: layout deck profile unavailable; using the fallback ramp model (bridge results are approximate)');
  if (typeof deckHeight !== 'function') {
    deckHeight = (e, s) => {
      if (!e.bridge || !e.bridge.deck) return 0;
      const D = e.bridge.deck, lo = e.setA || 0, hi = e.length - (e.setB || 0);
      const ramp = Math.min((hi - lo) * 0.42, Math.max(30, D * 9));
      const sm = (x) => {
        const t = Math.max(0, Math.min(1, x));
        return t * t * (3 - 2 * t);
      };
      return D * Math.min(sm((s - lo) / ramp), sm((hi - s) / ramp));
    };
  }
  const edgeParam = (e, x, z) => {
    let best = 0, bd = Infinity;
    for (let i = 1; i < e.pts.length; i++) {
      const a = e.pts[i - 1], b = e.pts[i];
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      if (d < bd) {
        bd = d;
        best = e.cum[i - 1] + t * (e.cum[i] - e.cum[i - 1]);
      }
    }
    return best;
  };
  const laneIsBridge = (id) => {
    const l = id != null ? RG.lanes[id] : null;
    return !!(l && l.edge != null && RG.edges[l.edge].bridge);
  };

  // ---------- lane sampling ----------
  const samples = []; // flat list
  const laneRuns = []; // per lane: [startIndex, count]
  const step = o.step;
  for (const L of RG.lanes) {
    const e = L.edge != null ? RG.edges[L.edge] : null;
    if (edgeRe) {
      const names = e ? [e.name] : [];
      if (!e && L.prev != null) {
        const A = RG.lanes[L.prev];
        if (A && A.edge != null) names.push(RG.edges[A.edge].name);
        const B = RG.lanes[L.next[0]];
        if (B && B.edge != null) names.push(RG.edges[B.edge].name);
      }
      if (!names.some((n) => edgeRe.test(n || ''))) continue;
    }
    const P = L.pts;
    if (!P || P.length < 2) continue;
    const cum = [0];
    for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z));
    const total = cum[cum.length - 1];
    if (total < 0.3) continue;
    const n = Math.max(1, Math.round(total / step));
    const ds = total / n;
    const start = samples.length;
    let seg = 1;
    for (let k = 0; k <= n; k++) {
      const s = Math.min(total, k * ds);
      while (seg < P.length - 1 && cum[seg] < s) seg++;
      const a = P[seg - 1], b = P[seg];
      const sl = cum[seg] - cum[seg - 1] || 1;
      const t = Math.max(0, Math.min(1, (s - cum[seg - 1]) / sl));
      const tx = (b.x - a.x) / sl, tz = (b.z - a.z) / sl;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const yLane = (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t;
      const isBridge = !!(e && e.bridge);
      const yE = isBridge && e.bridge.deck ? deckHeight(e, edgeParam(e, x, z)) : yLane;
      samples.push({
        lane: L.id, edge: L.edge, junction: L.junction ?? null, s, x, z, yE, yLane, tx, tz, hw: (L.width || 3.2) / 2, hl: ds / 2, bridge: isBridge,
        bridgeAdj: !e && (laneIsBridge(L.prev) || laneIsBridge(L.next && L.next[0])), yS: null, hit: null,
      });
    }
    laneRuns.push([L.id, start, samples.length - start]);
  }
  lap('sample');

  // ---------- physics queries ----------
  const down = { x: 0, y: -1, z: 0 };
  const shapes = new Map();
  const obst = []; // {si, col}
  for (let si = 0; si < samples.length; si++) {
    const S = samples[si];
    const ray = new RAPIER.Ray({ x: S.x, y: S.yE + 2.5, z: S.z }, down);
    const h = world.castRay(ray, 60, true, FLAGS, G_STATIC);
    if (h) {
      S.yS = S.yE + 2.5 - h.timeOfImpact;
      S.hit = h.collider.handle;
      colInfo(h.collider);
    }
    const ybase = S.yS != null && Math.abs(S.yS - S.yE) < 1 ? Math.max(S.yS, S.yE) : S.yE;
    const hwBox = Math.max(0.6, S.hw * 0.85);
    const key = `${r2(hwBox)}:${r2(S.hl)}`;
    let shape = shapes.get(key);
    if (!shape) shapes.set(key, (shape = new RAPIER.Cuboid(hwBox, 1.6, Math.max(0.3, S.hl))));
    const a = Math.atan2(S.tx, S.tz);
    const rot = { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) };
    // the box is not pitched: on a ramp lift it by grade x half-length so its ends stay above the deck
    const P0 = samples[si - 1] && samples[si - 1].lane === S.lane ? samples[si - 1] : S;
    const P1 = samples[si + 1] && samples[si + 1].lane === S.lane ? samples[si + 1] : S;
    const run = Math.hypot(P1.x - P0.x, P1.z - P0.z);
    const lift = run > 0.1 ? Math.min(1, (Math.abs(P1.yE - P0.yE) / run) * Math.max(0.3, S.hl)) : 0;
    world.intersectionsWithShape({ x: S.x, y: ybase + 1.9 + lift, z: S.z }, rot, shape, (c) => {
      const ci = colInfo(c);
      if (ci.phase === 'vehicles' || ci.phase === 'characters' || ci.phase === 'gameplay' || ci.phase === 'runtime') return true;
      const ob = { si, h: c.handle };
      if (ci.owner === 'buildings') {
        const lh = lotAt(S.x, S.z);
        ob.inLot = !!(lh && lh.d === 0);
        if (ob.inLot) ob.lot = lh.i;
      }
      obst.push(ob);
      return true;
    }, FLAGS, G_BLOCK);
  }
  lap('physics');

  // ---------- surface classification ----------
  const surf = []; // {si, kind, val, h}
  const solidHit = (S) => {
    const c = S.hit != null ? colCache.get(S.hit) : null;
    return !!(c && (c.owner === 'buildings' || c.owner === 'landmarks' || c.owner === 'props') && S.yS - S.yE > 0.3);
  };
  for (const [, start, count] of laneRuns) {
    for (let k = 0; k < count; k++) {
      const si = start + k;
      const S = samples[si];
      const ci = S.hit != null ? colCache.get(S.hit) : null;
      if (S.bridge && Math.abs(S.yLane - S.yE) > 0.5) surf.push({ si, kind: 'lane-profile', val: r2(S.yLane - S.yE), h: null });
      if (S.yS == null || S.yS < S.yE - 1.0) {
        const water = (ci && /riverbed/.test(ci.what)) || (W.isWater && W.isWater(S.x, S.z));
        surf.push({ si, kind: S.bridgeAdj ? 'bridge-approach' : water ? 'water' : 'gap', val: S.yS == null ? null : r2(S.yE - S.yS), h: S.hit });
        continue;
      }
      const dev = S.yS - S.yE;
      if (solidHit(S)) {
        // ray started inside a solid: reported by the collider pass
      } else if (Math.abs(dev) > 0.3) surf.push({ si, kind: S.bridgeAdj ? 'bridge-approach' : 'mismatch', val: r2(dev), h: S.hit });
      else if (dev > 0.1 && ci && /street trimesh/.test(ci.what)) surf.push({ si, kind: 'curb', val: r2(dev), h: S.hit });
      if (k > 0) {
        const P = samples[si - 1];
        if (P.yS != null && P.yS >= P.yE - 1.0 && !solidHit(S) && !solidHit(P)) {
          const d = Math.hypot(S.x - P.x, S.z - P.z) || 1;
          const dPhys = S.yS - P.yS, dExp = S.yE - P.yE;
          if (Math.abs(dPhys - dExp) > 0.25 && Math.abs(dPhys) > 0.25) surf.push({ si, kind: 'step', val: r2(dPhys), h: S.hit, from: r2(P.yS), to: r2(S.yS) });
          const slope = Math.abs(dPhys) / d;
          const lim = S.bridge || P.bridge ? 0.18 : 0.12;
          if (slope > lim && Math.abs(dPhys) <= 0.25 + Math.abs(dExp) && d > 0.8) surf.push({ si, kind: 'steep', val: r2(slope), h: S.hit });
        }
      }
    }
  }
  lap('surface');

  // ---------- lane sample spatial index (for visual pass) ----------
  const GC = 4;
  const sGrid = new Map();
  const cellKey = (gx, gz) => gx * 100003 + gz;
  for (let si = 0; si < samples.length; si++) {
    const S = samples[si];
    const r = Math.max(S.hw, S.hl) + 0.5;
    for (let gx = Math.floor((S.x - r) / GC); gx <= Math.floor((S.x + r) / GC); gx++)
      for (let gz = Math.floor((S.z - r) / GC); gz <= Math.floor((S.z + r) / GC); gz++) {
        const k = cellKey(gx, gz);
        let c = sGrid.get(k);
        if (!c) sGrid.set(k, (c = []));
        c.push(si);
      }
  }
  // returns sample index whose lane volume contains (x,y,z), or -1. y band rel to surface [lo, hi]
  function inLane(x, y, z, lo, hi, latFrac = 0.9) {
    const c = sGrid.get(cellKey(Math.floor(x / GC), Math.floor(z / GC)));
    if (!c) return -1;
    for (const si of c) {
      const S = samples[si];
      const dx = x - S.x, dz = z - S.z;
      const along = dx * S.tx + dz * S.tz;
      if (along > S.hl + 0.01 || along < -S.hl - 0.01) continue;
      const lat = -dx * S.tz + dz * S.tx;
      if (Math.abs(lat) > S.hw * latFrac) continue;
      const ys = S.yS != null && Math.abs(S.yS - S.yE) < 1 ? Math.max(S.yS, S.yE) : S.yE;
      const rel = y - ys;
      if (rel < lo || rel > hi) continue;
      return si;
    }
    return -1;
  }

  // ---------- visual pass: building / landmark triangles inside the lane volume ----------
  const vis = []; // {si, owner, key, x,y,z, mesh}
  let trisScanned = 0, trisTested = 0;
  if (o.visual) {
    const scene = ctx.engine.scene;
    scene.updateMatrixWorld(true);
    const targets = [];
    scene.traverse((m) => {
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) return;
      let owner = null, lmId = null, tier = null;
      for (let p = m; p; p = p.parent) {
        if (p.name === 'far' || p.name === 'mid' || p.name === 'near' || p.name === 'base') tier = tier || p.name;
        if (p.name && p.name.startsWith('landmark:')) {
          owner = 'landmarks';
          lmId = p.name.slice(9);
        }
        if (p.name === 'buildings') owner = owner || 'buildings';
        if (p.name === 'placeholder-buildings') owner = 'layout-placeholder';
      }
      if (!owner) return;
      if (owner === 'landmarks' && tier === 'far') return; // distant impostor
      targets.push({ m, owner, lmId });
    });
    const v = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const tmpM = new Float32Array(16);
    for (const { m, owner, lmId } of targets) {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const nTri = idx ? idx.count / 3 : pos.count / 3;
      const inst = m.isInstancedMesh ? m.count : 1;
      const mw = m.matrixWorld.elements;
      for (let ii = 0; ii < inst; ii++) {
        let el = mw;
        if (m.isInstancedMesh) {
          // world = matrixWorld * instanceMatrix
          const im = m.instanceMatrix.array, o16 = ii * 16;
          for (let r = 0; r < 4; r++)
            for (let cc = 0; cc < 4; cc++) {
              let s = 0;
              for (let k = 0; k < 4; k++) s += mw[k * 4 + r] * im[o16 + cc * 4 + k];
              tmpM[cc * 4 + r] = s;
            }
          el = tmpM;
        }
        for (let t = 0; t < nTri; t++) {
          trisScanned++;
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (let k = 0; k < 3; k++) {
            const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
            const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
            const wx = el[0] * x + el[4] * y + el[8] * z + el[12];
            const wy = el[1] * x + el[5] * y + el[9] * z + el[13];
            const wz = el[2] * x + el[6] * y + el[10] * z + el[14];
            v[k * 3] = wx; v[k * 3 + 1] = wy; v[k * 3 + 2] = wz;
            if (wx < minX) minX = wx; if (wx > maxX) maxX = wx; if (wy < minY) minY = wy; if (wy > maxY) maxY = wy; if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
          }
          if (maxY < 0.25 - 3 || minY > 22) continue;
          // any lane cell overlapping the triangle bbox?
          let any = false;
          for (let gx = Math.floor(minX / GC); gx <= Math.floor(maxX / GC) && !any; gx++)
            for (let gz = Math.floor(minZ / GC); gz <= Math.floor(maxZ / GC); gz++)
              if (sGrid.has(cellKey(gx, gz))) {
                any = true;
                break;
              }
          if (!any) continue;
          trisTested++;
          const e1 = Math.hypot(v[3] - v[0], v[4] - v[1], v[5] - v[2]), e2 = Math.hypot(v[6] - v[0], v[7] - v[1], v[8] - v[2]), e3 = Math.hypot(v[6] - v[3], v[7] - v[4], v[8] - v[5]);
          const n = Math.min(80, Math.max(1, Math.ceil(Math.max(e1, e2, e3) / 0.45)));
          let found = -1, fx = 0, fy = 0, fz = 0;
          for (let i = 0; i <= n && found < 0; i++)
            for (let j = 0; j <= n - i; j++) {
              const a = i / n, b = j / n, c = 1 - a - b;
              const x = v[0] * c + v[3] * a + v[6] * b, y = v[1] * c + v[4] * a + v[7] * b, z = v[2] * c + v[5] * a + v[8] * b;
              const si = inLane(x, y, z, 0.3, 3.5);
              if (si >= 0) {
                found = si;
                fx = x; fy = y; fz = z;
                break;
              }
            }
          if (found >= 0) {
            const lh = owner === 'buildings' ? lotAt(fx, fz) : null;
            vis.push({ si: found, owner, lmId, x: fx, y: fy, z: fz, mesh: m.name || m.parent?.name || '', inLot: !!(lh && lh.d === 0) });
          }
        }
      }
    }
  }
  lap('visual');

  // ---------- extras: trees and knockable props standing in lanes ----------
  const extras = [];
  if (o.extras) {
    ctx.engine.scene.traverse((m) => {
      if (!m.isInstancedMesh || !/^trees?[-:]/i.test(m.name || '') || !/bark|trunk/i.test(m.name)) return;
      const im = m.instanceMatrix.array;
      for (let i = 0; i < m.count; i++) {
        const x = im[i * 16 + 12], y = im[i * 16 + 13], z = im[i * 16 + 14];
        const si = inLane(x, y + 1.0, z, 0.3, 3.5, 1.0);
        if (si >= 0) extras.push({ si, kind: 'tree', owner: 'atmosphere', x, y, z, what: `tree instance ${m.name}#${i}` });
      }
    });
    const KNOCK = /^(hydrant|cone|drum|barricade|compactor|compactorBlue|bench|newsrowA|newsrowB|mailbox|meter|paystation|cafeTable|cafeChair|bike|signStand|aframe|trashBags)$/;
    for (const p of propPts) {
      if (!KNOCK.test(p.layer)) continue;
      const si = inLane(p.x, p.y + 0.5, p.z, 0.3, 3.5, 0.9);
      if (si >= 0) extras.push({ si, kind: 'prop-knockable', owner: 'props', x: p.x, y: p.y, z: p.z, what: `knockable ${p.layer}#${p.id}` });
    }
  }
  lap('extras');

  // ---------- bridges ----------
  const bridges = [];
  for (const e of RG.edges) {
    if (!e.bridge) continue;
    if (edgeRe && !edgeRe.test(e.name)) continue;
    const ends = [];
    for (const [end, nodeId] of [[0, e.a], [1, e.b]]) {
      const N = RG.nodes[nodeId];
      const laneIds = [...(e.lanesFwd || []), ...(e.lanesBack || [])];
      let deckY = null, ex = 0, ez = 0;
      for (const lid of laneIds) {
        const L = RG.lanes[lid];
        const fromThisEnd = (L.dir > 0) === (end === 0);
        const p = fromThisEnd ? L.pts[0] : L.pts[L.pts.length - 1];
        deckY = Math.max(deckY ?? -1e9, p.y ?? 0);
        ex = p.x; ez = p.z;
      }
      // physical heights across the deck end: 3 m before (junction side) and 1 m after (deck side)
      const dirx = (e.pts[end ? e.pts.length - 2 : 1].x - e.pts[end ? e.pts.length - 1 : 0].x), dirz = (e.pts[end ? e.pts.length - 2 : 1].z - e.pts[end ? e.pts.length - 1 : 0].z);
      const dl = Math.hypot(dirx, dirz) || 1;
      const ux = dirx / dl, uz = dirz / dl;
      const setb = end ? e.setB : e.setA;
      const cx = N.x + ux * setb, cz = N.z + uz * setb;
      const probe = (x, z) => {
        const h = world.castRay(new RAPIER.Ray({ x, y: 40, z }, down), 80, true, FLAGS, G_STATIC);
        return h ? r2(40 - h.timeOfImpact) : null;
      };
      const before = probe(cx - ux * 3, cz - uz * 3), after = probe(cx + ux * 1, cz + uz * 1), at = probe(cx + ux * 0.2, cz + uz * 0.2);
      const approach = N.edges.filter((id) => id !== e.id).map((id) => RG.edges[id].name);
      ends.push({ node: nodeId, x: r1(cx), z: r1(cz), deckLaneY: deckY == null ? null : r2(deckY), surfBefore: before, surfAfter: after, surfAt: at, step: before != null && after != null ? r2(after - before) : null, approach, setback: r1(setb), laneEnd: { x: r1(ex), z: r1(ez) } });
    }
    // max slope along the lanes
    let maxSlope = 0;
    for (const lid of [...(e.lanesFwd || [])]) {
      const P = RG.lanes[lid].pts;
      for (let i = 1; i < P.length; i++) {
        const d = Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
        if (d > 0.5) maxSlope = Math.max(maxSlope, Math.abs((P[i].y ?? 0) - (P[i - 1].y ?? 0)) / d);
      }
    }
    bridges.push({ edge: e.id, name: e.name, deck: e.bridge.deck, structure: e.bridge.structure || null, length: r1(e.length), maxRampSlope: r2(maxSlope), ends });
  }
  lap('bridges');

  // ---------- serialise ----------
  const sampleOut = (si) => {
    const S = samples[si];
    const e = S.edge != null ? RG.edges[S.edge] : null;
    let name = e ? e.name : null;
    if (!e) {
      const L = RG.lanes[S.lane];
      const A = L.prev != null ? RG.lanes[L.prev] : null, B = L.next && L.next.length ? RG.lanes[L.next[0]] : null;
      const an = A && A.edge != null ? RG.edges[A.edge].name : '?', bn = B && B.edge != null ? RG.edges[B.edge].name : '?';
      name = `junction ${S.junction}: ${an} -> ${bn} (${L.turn || 'conn'})`;
    }
    return { lane: S.lane, edge: S.edge, junction: S.junction, road: name, s: r1(S.s), x: r1(S.x), z: r1(S.z), yE: r2(S.yE), yS: S.yS == null ? null : r2(S.yS), bridge: S.bridge, connector: S.edge == null };
  };
  const usedCols = new Set();
  for (const ob of obst) usedCols.add(ob.h);
  for (const s of surf) if (s.h != null) usedCols.add(s.h);
  const cols = {};
  for (const h of usedCols) cols[h] = colCache.get(h);
  // visual owners: attach building lot
  for (const vv of vis) {
    if (vv.owner === 'buildings') vv.building = lotDesc(lotAt(vv.x, vv.z));
    vv.x = r2(vv.x); vv.y = r2(vv.y); vv.z = r2(vv.z);
  }
  for (const x of extras) {
    x.x = r2(x.x); x.y = r2(x.y); x.z = r2(x.z);
  }
  const sampleIdx = new Set([...obst.map((q) => q.si), ...surf.map((q) => q.si), ...vis.map((q) => q.si), ...extras.map((q) => q.si)]);
  const smp = {};
  for (const si of sampleIdx) smp[si] = sampleOut(si);
  return {
    counts: { lanes: laneRuns.length, connectors: laneRuns.filter(([id]) => RG.lanes[id].edge == null).length, samples: samples.length, km: r1(samples.reduce((s, S) => s + S.hl * 2, 0) / 1000), colliders: world.colliders.len ? world.colliders.len() : null, trisScanned, trisTested },
    timing,
    obst,
    surf,
    vis,
    extras,
    bridges,
    cols,
    smp,
  };
}

// ------------------------------------------------------------------------------------------------
// Node side: aggregate raw hits into defects
const SEV_RANK = { critical: 0, major: 1, minor: 2, info: 3 };
function aggregate(R) {
  const defects = [];
  const S = R.smp;
  const roadsOf = (list) => [...new Set(list.map((si) => S[si].road))].slice(0, 6);
  const bbox = (pts) => {
    const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  };
  const centre = (pts) => ({ x: +(pts.reduce((s, p) => s + p.x, 0) / pts.length).toFixed(1), z: +(pts.reduce((s, p) => s + p.z, 0) / pts.length).toFixed(1) });
  const downgrade = (sev) => (sev === 'critical' ? 'major' : sev === 'major' ? 'minor' : sev);

  // (b) collider obstructions grouped by collider
  const byCol = new Map();
  for (const o of R.obst) {
    if (!byCol.has(o.h)) byCol.set(o.h, []);
    byCol.get(o.h).push(o.si);
  }
  for (const [h, list] of byCol) {
    const c = R.cols[h];
    const pts = list.map((si) => S[si]);
    const edgeHits = pts.filter((p) => !p.connector);
    const onlyConn = edgeHits.length === 0;
    let sev = c.owner === 'buildings' || c.owner === 'landmarks' ? 'critical' : c.owner === 'layout' ? 'critical' : c.owner === 'props' ? 'major' : 'major';
    if (/stoop|ramp plate/.test(c.what)) sev = 'major';
    if (onlyConn) sev = downgrade(sev);
    if (c.owner === 'layout' && /trimesh/.test(c.what) && pts.every((p) => p.bridge)) sev = 'critical';
    let owner = c.owner, cause = null;
    if (c.owner === 'buildings') {
      const obs = R.obst.filter((q) => q.h === h);
      const inLot = obs.filter((q) => q.inLot).length / (obs.length || 1);
      if (inLot >= 0.5) {
        owner = 'layout';
        cause = `world.lots polygon overlaps the carriageway (lot #${obs.find((q) => q.inLot).lot}); the building fills its lot`;
      } else cause = 'building footprint extends beyond its world.lots polygon into the road (buildings/lots.js frontage runs / gap bridging)';
    }
    defects.push({
      kind: 'collider-obstruction', severity: sev, owner, object: c.owner, cause, what: c.what, at: centre(pts), samples: list.length,
      lengthM: +(list.length * 2).toFixed(0), roads: roadsOf(list), onlyJunctionConnectors: onlyConn, bbox: bbox(pts), collider: c,
      examples: pts.slice(0, 3),
    });
  }

  // (a) surface defects grouped by kind + road + proximity
  const groups = [];
  for (const s of R.surf) {
    const p = S[s.si];
    let g = groups.find((q) => q.kind === s.kind && q.roadKey === (p.edge ?? `j${p.junction}`) && Math.hypot(q.last.x - p.x, q.last.z - p.z) < 12);
    if (!g) groups.push((g = { kind: s.kind, roadKey: p.edge ?? `j${p.junction}`, list: [], last: p }));
    g.list.push(s);
    g.last = p;
  }
  for (const g of groups) {
    const pts = g.list.map((s) => S[s.si]);
    const vals = g.list.map((s) => s.val).filter((v) => v != null);
    const maxAbs = vals.length ? vals.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0) : null;
    let sev;
    switch (g.kind) {
      case 'gap':
      case 'water':
        sev = 'critical';
        break;
      case 'step':
        sev = Math.abs(maxAbs) >= 0.4 ? 'critical' : 'major';
        break;
      case 'mismatch':
        sev = Math.abs(maxAbs) >= 1 ? 'major' : 'minor';
        break;
      case 'steep':
        sev = maxAbs > 0.25 ? 'major' : 'minor';
        break;
      case 'curb':
        sev = 'minor';
        break;
      case 'lane-profile':
        sev = 'major';
        break;
      case 'bridge-approach':
        sev = 'major';
        break;
      default:
        sev = 'minor';
    }
    if (pts.every((p) => p.connector) && !/gap|water|step|bridge-approach/.test(g.kind)) sev = downgrade(sev);
    const note = g.kind === 'lane-profile' ? 'lane polyline y ignores the deck profile (only end heights): AI traffic / lane consumers get the wrong height on the bridge'
      : g.kind === 'bridge-approach' ? 'junction connector to a bridge expects the raised deck-end height but the junction is at grade (see bridge-end-step)' : null;
    const hs = [...new Set(g.list.map((s) => s.h).filter((h) => h != null))].slice(0, 3).map((h) => R.cols[h]);
    let owner = 'layout';
    if (hs[0] && hs[0].owner && hs[0].owner !== 'layout') owner = hs[0].owner;
    defects.push({
      kind: `surface-${g.kind}`, severity: sev, owner, note, what: hs[0] ? hs[0].what : g.kind === 'lane-profile' ? 'lane data' : 'no surface', at: centre(pts), samples: g.list.length,
      value: maxAbs, roads: roadsOf(g.list.map((s) => s.si)), onlyJunctionConnectors: pts.every((p) => p.connector), bbox: bbox(pts),
      surfaceColliders: hs, examples: g.list.slice(0, 4).map((s) => ({ ...S[s.si], val: s.val, from: s.from, to: s.to })),
    });
  }

  // (c) visual: group by owner object
  const byOwner = new Map();
  for (const v of R.vis) {
    const key = v.owner === 'landmarks' ? `landmark:${v.lmId}` : v.owner === 'buildings' ? `lot:${v.building ? v.building.lot : '?'}` : v.owner;
    if (!byOwner.has(key)) byOwner.set(key, []);
    byOwner.get(key).push(v);
  }
  const colliderOwners = new Set(defects.filter((d) => d.kind === 'collider-obstruction').map((d) => (d.collider.landmark ? `landmark:${d.collider.landmark}` : d.collider.building ? `lot:${d.collider.building.lot}` : null)).filter(Boolean));
  for (const [key, list] of byOwner) {
    const pts = list.map((v) => ({ x: v.x, z: v.z }));
    const sis = [...new Set(list.map((v) => v.si))];
    const ys = list.map((v) => v.y - S[v.si].yE);
    const onlyConn = sis.every((si) => S[si].connector);
    const hasCollider = colliderOwners.has(key);
    let sev = sis.length >= 2 || !onlyConn ? 'major' : 'minor';
    if (onlyConn) sev = downgrade(sev);
    let owner = list[0].owner, cause = null;
    if (owner === 'buildings') {
      const f = list.filter((v) => v.inLot).length / list.length;
      if (f >= 0.5) {
        owner = 'layout';
        cause = 'world.lots polygon overlaps the carriageway; the building mesh fills its lot';
      } else cause = 'building mesh extends beyond its lot into the road';
    }
    defects.push({
      kind: hasCollider ? 'visual-obstruction' : 'visual-obstruction-no-collider', severity: sev, owner, object: list[0].owner, cause, what: key, at: centre(pts), samples: sis.length, triangles: list.length,
      heightAboveRoad: { min: +Math.min(...ys).toFixed(2), max: +Math.max(...ys).toFixed(2) }, roads: roadsOf(sis), onlyJunctionConnectors: onlyConn, bbox: bbox(pts),
      building: list[0].building || null, landmark: list[0].lmId || null, meshes: [...new Set(list.map((v) => v.mesh))].slice(0, 4), examples: sis.slice(0, 3).map((si) => S[si]),
    });
  }

  // extras
  const byExtra = new Map();
  for (const x of R.extras) {
    const k = x.what;
    if (!byExtra.has(k)) byExtra.set(k, []);
    byExtra.get(k).push(x);
  }
  for (const [k, list] of byExtra) {
    const sis = [...new Set(list.map((v) => v.si))];
    const onlyConn = sis.every((si) => S[si].connector);
    defects.push({
      kind: list[0].kind === 'tree' ? 'tree-in-lane' : 'knockable-prop-in-lane',
      // cones / drums / barricades in a lane are the props work zones (intended)
      severity: list[0].kind === 'tree' ? (onlyConn ? 'minor' : 'major') : /knockable (cone|drum|barricade)#/.test(k) ? 'info' : 'minor', owner: list[0].owner, what: k,
      at: { x: list[0].x, z: list[0].z }, samples: sis.length, roads: roadsOf(sis), onlyJunctionConnectors: onlyConn, examples: sis.slice(0, 2).map((si) => S[si]),
    });
  }

  // (d) bridges
  for (const b of R.bridges) {
    for (const e of b.ends) {
      const step = e.step;
      const laneStep = e.deckLaneY;
      if ((step != null && Math.abs(step) > 0.25) || (laneStep != null && laneStep > 0.25)) {
        defects.push({
          kind: 'bridge-end-step', severity: Math.max(Math.abs(step || 0), laneStep || 0) >= 0.4 ? 'critical' : 'major', owner: 'layout',
          what: `${b.name} deck end at node ${e.node} (approach: ${e.approach.join(', ')})`, at: { x: e.x, z: e.z }, value: step,
          deckLaneY: laneStep, surfBefore: e.surfBefore, surfAfter: e.surfAfter, roads: [b.name, ...e.approach], bridge: b.name,
        });
      }
    }
    if (b.maxRampSlope > 0.18) defects.push({ kind: 'bridge-ramp-steep', severity: 'minor', owner: 'layout', what: `${b.name} ramp`, value: b.maxRampSlope, at: b.ends[0] ? { x: b.ends[0].x, z: b.ends[0].z } : null, roads: [b.name] });
  }

  const kindRank = (k) => (/bridge-end|gap|water|step/.test(k) ? 0 : /collider/.test(k) ? 1 : /visual/.test(k) ? 2 : 3);
  defects.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || kindRank(a.kind) - kindRank(b.kind) || (b.samples || 0) - (a.samples || 0));
  defects.forEach((d, i) => (d.id = i + 1));
  return defects;
}

function summarize(defects, R, meta) {
  const by = {};
  for (const d of defects) {
    const k = `${d.severity} ${d.kind} [${d.owner}]`;
    by[k] = (by[k] || 0) + 1;
  }
  const crit = defects.filter((d) => d.severity === 'critical').length;
  const major = defects.filter((d) => d.severity === 'major').length;
  const lines = [];
  lines.push(`road_audit (${meta.mode})  quality=${meta.quality} step=${meta.step}m  ${R.counts.lanes} lanes (${R.counts.connectors} junction connectors), ${R.counts.samples} samples, ${R.counts.km} km`);
  lines.push(`timing: load ${(meta.loadMs / 1000).toFixed(0)}s, audit ${JSON.stringify(R.timing)}`);
  lines.push(`RESULT: ${crit ? 'FAIL' : 'PASS'}  critical=${crit} major=${major} total=${defects.length}`);
  lines.push('');
  lines.push('Totals (severity kind [owner]):');
  for (const [k, n] of Object.entries(by).sort((a, b) => SEV_RANK[a[0].split(' ')[0]] - SEV_RANK[b[0].split(' ')[0]] || b[1] - a[1])) lines.push(`  ${String(n).padStart(4)}  ${k}`);
  lines.push('');
  lines.push('Bridges (deck-end lane y / physical step at deck end):');
  for (const b of R.bridges) lines.push(`  ${b.name.padEnd(28)} deck ${b.deck} m  ramp max ${(b.maxRampSlope * 100).toFixed(0)}%  ` + b.ends.map((e) => `end@(${e.x},${e.z}) laneY=${e.deckLaneY} step=${e.step}`).join('  '));
  lines.push('');
  lines.push('Top defects:');
  for (const d of defects.slice(0, meta.top || 40)) {
    const ex = d.examples && d.examples[0];
    lines.push(`  #${d.id} ${d.severity.toUpperCase()} ${d.kind} [${d.owner}] at (${d.at?.x}, ${d.at?.z})  ${d.what}${d.value != null ? `  value=${d.value}` : ''}  samples=${d.samples ?? '-'}  roads: ${(d.roads || []).join(' | ')}`);
    if (d.collider) lines.push(`      collider ${d.collider.shape} @(${d.collider.x},${d.collider.y},${d.collider.z})${d.collider.half ? ` half=(${d.collider.half.x},${d.collider.half.y},${d.collider.half.z}) yaw=${d.collider.yawDeg}` : ''}${d.collider.building ? ` lot#${d.collider.building.lot} ${d.collider.building.district}/${d.collider.building.style} lotCenter=(${d.collider.building.lotCenter.x},${d.collider.building.lotCenter.z})` : ''}${d.collider.landmark ? ` landmark=${d.collider.landmark}` : ''}${d.collider.prop ? ` prop=${d.collider.prop.layer}#${d.collider.prop.instance}` : ''}`);
    if (d.building) lines.push(`      building lot#${d.building.lot} ${d.building.district}/${d.building.style} lotCenter=(${d.building.lotCenter.x},${d.building.lotCenter.z}) height above road ${d.heightAboveRoad?.min}..${d.heightAboveRoad?.max}`);
    if (ex && !d.collider) lines.push(`      e.g. lane ${ex.lane} s=${ex.s} (${ex.x},${ex.z}) laneY=${ex.yE} surfY=${ex.yS}`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------
const quality = args.quality || (quick ? 'low' : medium ? 'medium' : 'high');
log(`launching game (quality ${quality})`);
const game = await launchGame({ quality, url: args.url, label: `qa road_audit ${mode}` });
let code = 0;
try {
  log(`game ready in ${(game.loadMs / 1000).toFixed(0)}s; auditing (step ${opts.step} m${opts.visual ? ', visual' : ''})`);
  const R = await game.page.evaluate(pageAudit, opts);
  log(`audit done: ${R.counts.samples} samples, ${R.obst.length} obstruction hits, ${R.surf.length} surface hits, ${R.vis.length} visual hits, ${R.extras.length} extras`);
  const defects = aggregate(R);
  const passes = { surface: true, colliders: true, visual: opts.visual, extras: opts.extras, bridges: true };
  const meta = { mode, quick, quality, step: opts.step, edges: opts.edges, passes, loadMs: game.loadMs, top: mode === 'full' ? 40 : 20 };
  const summary = summarize(defects, R, meta);
  fs.writeFileSync(path.join(out, 'defects.json'), JSON.stringify({ meta: { ...meta, date: new Date().toISOString(), commit: process.env.GIT_COMMIT || null, errors: game.errors }, counts: R.counts, timing: R.timing, bridges: R.bridges, defects }, null, 1));
  fs.writeFileSync(path.join(out, 'summary.txt'), summary + '\n');
  console.log('\n' + summary);
  console.log(`\nwrote ${path.join(out, 'defects.json')}`);
  if (game.errors.length) console.log(`console errors: ${game.errors.slice(0, 5).join(' | ')}`);
  code = defects.some((d) => d.severity === 'critical') ? 1 : 0;
  if (args.baseline) {
    const B = JSON.parse(fs.readFileSync(path.resolve(root, args.baseline), 'utf8'));
    // which passes each run made (older baselines: infer from the quick flag)
    const bm = B.meta || {};
    const bp = bm.passes || { visual: true, extras: !bm.quick };
    const passOf = (d) => (d.kind === 'tree-in-lane' || d.kind === 'knockable-prop-in-lane' ? 'extras' : /^visual-/.test(d.kind) ? 'visual' : null);
    const both = (d) => {
      const ps = passOf(d);
      return !ps || (!!bp[ps] && !!passes[ps]);
    };
    const all = B.defects || [];
    const base = all.filter(both);
    const cur = defects.filter(both);
    const skippedBase = all.length - base.length, skippedCur = defects.length - cur.length;
    const key = (d) => `${d.kind}|${d.owner}|${d.collider ? `${d.collider.what}` : d.what}`;
    // per-bridge kinds follow their bridge when its geometry moves (re-aimed / re-profiled bridges)
    const sameRoad = (a, b) => /lane-profile|^bridge-/.test(a.kind) && !!(a.roads && a.roads[0]) && !!(b.roads && a.roads[0] === b.roads[0]);
    const near = (a, b) => !a.at || !b.at || Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z) < 6;
    const used = new Set();
    const fresh = [];
    const match = (d, pred) => base.findIndex((b, bi) => !used.has(bi) && key(b) === key(d) && pred(b, d));
    // position matches first, then same-bridge matches for what is left
    const pending = [];
    for (const d of cur) {
      const i = match(d, near);
      if (i >= 0) used.add(i);
      else pending.push(d);
    }
    for (const d of pending) {
      const i = match(d, sameRoad);
      if (i >= 0) used.add(i);
      else fresh.push(d);
    }
    const fixed = base.filter((b, bi) => !used.has(bi));
    const sev = (l, v) => l.filter((d) => d.severity === v).length;
    console.log(`\nvs baseline ${args.baseline} (${bm.mode || (bm.quick ? 'quick' : 'full')}, quality ${bm.quality || '?'}): NEW ${fresh.length} (critical ${sev(fresh, 'critical')}, major ${sev(fresh, 'major')}), FIXED ${fixed.length} (critical ${sev(fixed, 'critical')}, major ${sev(fixed, 'major')})`);
    if (skippedBase || skippedCur) console.log(`  NOT COMPARED (pass made by only one run): ${skippedBase} baseline, ${skippedCur} current defects`);
    if (bm.quality && bm.quality !== quality) console.log(`  note: quality differs (baseline ${bm.quality}, now ${quality}); prop / tree counts can differ between tiers`);
    for (const d of fresh.filter((x) => x.severity !== 'minor' && x.severity !== 'info').slice(0, 20)) console.log(`  NEW   ${d.severity} ${d.kind} [${d.owner}] at (${d.at?.x}, ${d.at?.z}) ${d.what} roads: ${(d.roads || []).slice(0, 3).join(' | ')}`);
    for (const d of fixed.filter((x) => x.severity !== 'minor' && x.severity !== 'info').slice(0, 20)) console.log(`  FIXED ${d.severity} ${d.kind} [${d.owner}] at (${d.at?.x}, ${d.at?.z}) ${d.what}`);
    fs.writeFileSync(path.join(out, 'baseline_diff.json'), JSON.stringify({ baseline: args.baseline, notCompared: { baseline: skippedBase, current: skippedCur }, new: fresh, fixed }, null, 1));
    code = fresh.some((d) => d.severity === 'critical') ? 1 : 0;
    console.log(`GATE: ${code ? 'FAIL (new critical defects)' : 'PASS (no new critical defects)'}`);
  }
} catch (e) {
  console.error('audit failed:', e);
  code = 2;
} finally {
  await game.close();
}
log('done');
process.exit(code);
