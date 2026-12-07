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
      let best = null, bd = Infinity, bArm = null;
      for (const it of inters) {
        const dx = it.x - x, dz = it.z - z;
        if (Math.abs(dx) > maxDist + 30 || Math.abs(dz) > maxDist + 30) continue;
        const along = dx * dirX + dz * dirZ;
        if (along <= 0) continue;
        const arm = armFor(it, dirX, dirZ);
        if (!arm) continue;
        const lateral = Math.abs(dx * -dirZ + dz * dirX);
        if (lateral > Math.max(14, arm.halfW + 2)) continue;
        const dist = along - arm.stop;
        if (dist > maxDist || along >= bd) continue;
        bd = along;
        best = it;
        bArm = arm;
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
