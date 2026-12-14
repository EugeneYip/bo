// Traffic signal controller. Every signalised intersection carries a phase plan
//   sig = { phases: [{ green, yellow, edges? }], allRed, cycle, offset }
// which is the layout's own roadGraph node.signal when the world provides one (so the drawn heads,
// the road graph and every traffic consumer agree), else a synthetic two-phase plan.
// Vehicle heads bind to a phase (0 red, 1 yellow, 2 green). Pedestrian heads bind to the phase of
// the road they cross: WALK while any other phase is green, flashing hand through its clearance.

const WALK = 9; // seconds of steady WALK at the start of a phase
const STATE_NAMES = ['red', 'yellow', 'green'];

/**
 * Active phase index and seconds into it (time inside the cycle, layout formula).
 * [perf] Returns one shared scratch object (read it before the next call): this runs for every
 * signal and pedestrian head every frame and a fresh object each time was ~2.4 MB/s of garbage.
 */
const _phase = { i: 0, v: 0 };
function activePhase(sig, t) {
  let u = (((t + (sig.offset || 0)) % sig.cycle) + sig.cycle) % sig.cycle;
  for (let i = 0; i < sig.phases.length; i++) {
    const p = sig.phases[i];
    const len = p.green + p.yellow + sig.allRed;
    if (u < len) {
      _phase.i = i;
      _phase.v = u;
      return _phase;
    }
    u -= len;
  }
  _phase.i = 0;
  _phase.v = 0;
  return _phase;
}

/** 0 red, 1 yellow, 2 green for phase `p`. */
function lensState(sig, p, t) {
  if (p < 0) return 2;
  const a = activePhase(sig, t);
  if (a.i !== p) return 0;
  const ph = sig.phases[p];
  return a.v < ph.green ? 2 : a.v < ph.green + ph.yellow ? 1 : 0;
}

/** Pedestrian head crossing the road served by phase `p`: 2 walk, 1 hand, 0 (flash off). */
function pedState(sig, p, t) {
  const a = activePhase(sig, t);
  if (a.i === p || p < 0) return 1;
  const ph = sig.phases[a.i];
  if (a.v < Math.min(WALK, ph.green * 0.6)) return 2;
  if (a.v < ph.green + ph.yellow) return Math.floor(a.v * 2) % 2 ? 1 : 0;
  return 1;
}

export function createSignalController(plan, headLayer, pedLayer) {
  const inters = plan.intersections;

  /** Approach arm of `it` for traffic travelling along (dirX, dirZ). */
  function armFor(it, dirX, dirZ) {
    let best = null, bd = -2;
    for (const arm of it.arms) {
      const d = -(arm.dx * dirX + arm.dz * dirZ); // arm points away from the node
      if (d > bd) {
        bd = d;
        best = arm;
      }
    }
    return best;
  }
  const armForEdge = (it, edgeId) => it.arms.find((a) => a.edge === edgeId) || null;
  // intersection index by 64 m cell (built on the first query), for query(): small-integer keys for
  // cells within +-QK of the origin; anything else (or a non-finite position) takes the full scan
  const QG = 64, QK = 8192;
  let qGrid = null, qAll = null, qScan = false;
  const buildQGrid = () => {
    qGrid = new Map();
    qAll = inters.map((_, idx) => idx);
    for (let idx = 0; idx < inters.length; idx++) {
      const it = inters[idx], gi = Math.floor(it.x / QG), gj = Math.floor(it.z / QG);
      if (!(gi >= -QK && gi < QK && gj >= -QK && gj < QK)) {
        qScan = true; // (never in practice: an intersection the cells cannot hold)
        continue;
      }
      const k = (gi + QK) * (2 * QK) + gj + QK;
      let c = qGrid.get(k);
      if (!c) qGrid.set(k, (c = []));
      c.push(idx);
    }
  };
  const stateOf = (it, arm, t) => STATE_NAMES[lensState(it.sig, arm ? arm.phase : -1, t)];

  const api = {
    intersections: inters.map((it) => ({ id: it.id, x: it.x, z: it.z, node: it.node ? it.node.id : null, roads: it.roads.slice() })),
    time: 0,
    /** State of intersection `id` for traffic travelling along (dirX, dirZ): 'red' | 'yellow' | 'green'. */
    stateFor(id, dirX, dirZ) {
      const it = inters[id];
      if (!it) return 'green';
      return stateOf(it, armFor(it, dirX, dirZ), api.time);
    },
    /**
     * Next signal ahead of a vehicle at (x, z) heading (dirX, dirZ) within maxDist metres.
     * Returns { id, node, state, distance, stopX, stopZ } or null; distance is to the stop line
     * (behind the crosswalk on layout junctions).
     */
    query(x, z, dirX, dirZ, maxDist = 45) {
      // [perf] through a grid of the intersections instead of a scan of all of them (every traffic
      // car calls this every frame, a populate on every attempt): the same candidates and the same
      // winner (nearest along the heading, the earliest-listed one on a tie, as the scan picked)
      if (!qGrid) buildQGrid();
      const R = maxDist + 30;
      let i0 = Math.floor((x - R) / QG), i1 = Math.floor((x + R) / QG), j0 = Math.floor((z - R) / QG), j1 = Math.floor((z + R) / QG);
      const all = qScan || !(i0 >= -QK && i1 < QK && j0 >= -QK && j1 < QK);
      if (all) i0 = i1 = j0 = j1 = 0; // one pass over every intersection in order: the original scan
      let best = null, bd = Infinity, bArm = null, bi = -1;
      for (let gi = i0; gi <= i1; gi++) for (let gj = j0; gj <= j1; gj++) {
        const cell = all ? qAll : qGrid.get((gi + QK) * (2 * QK) + gj + QK);
        if (!cell) continue;
        for (let n = 0; n < cell.length; n++) {
          const idx = cell[n], it = inters[idx];
          const dx = it.x - x, dz = it.z - z;
          if (Math.abs(dx) > R || Math.abs(dz) > R) continue;
          const along = dx * dirX + dz * dirZ;
          if (along <= 0) continue;
          const arm = armFor(it, dirX, dirZ);
          if (!arm) continue;
          const lateral = Math.abs(dx * -dirZ + dz * dirX);
          if (lateral > Math.max(14, arm.halfW + 2)) continue;
          const dist = along - arm.stop;
          if (dist > maxDist || along > bd || (along === bd && idx > bi)) continue;
          bd = along;
          best = it;
          bArm = arm;
          bi = idx;
        }
      }
      if (!best) return null;
      return {
        id: best.id,
        node: best.node ? best.node.id : null,
        state: stateOf(best, bArm, api.time),
        distance: bd - bArm.stop,
        stopX: best.x - dirX * bArm.stop,
        stopZ: best.z - dirZ * bArm.stop,
      };
    },
    update(t) {
      api.time = t;
      if (headLayer) {
        for (const h of plan.signalHeads) headLayer.attr.iState[h.layerId] = lensState(inters[h.inter].sig, h.phase, t);
        headLayer.syncAttrs();
      }
      if (pedLayer) {
        for (const h of plan.pedHeads) pedLayer.attr.iState[h.layerId] = pedState(inters[h.inter].sig, h.crossPhase, t);
        pedLayer.syncAttrs();
      }
    },
  };

  // graph consumers (vehicles' lane fallback) read node.signal.state(edgeId, heading, time)
  for (const it of inters) {
    if (!it.node || !it.node.signal) continue;
    it.node.signal.state = (edgeId, heading, time) => {
      const arm = (edgeId != null && armForEdge(it, edgeId)) || armFor(it, -Math.sin(heading || 0), -Math.cos(heading || 0));
      return stateOf(it, arm, time ?? api.time);
    };
  }

  return api;
}
