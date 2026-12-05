// Traffic signal controller. Each signalised intersection runs a two-phase cycle:
//   axis 0 green -> yellow -> all-red -> axis 1 green -> yellow -> all-red
// offset by the intersection's phase (roadGraph node.signal.phase when the layout provides it).
// Drives the per-instance lens state of signal heads (0 red, 1 yellow, 2 green) and pedestrian
// heads (1 hand, 2 walk, 0 dark during the flashing-hand interval) and answers traffic queries.

export const CYCLE = { green: 14, yellow: 3.2, allRed: 1.6 };
const HALF = CYCLE.green + CYCLE.yellow + CYCLE.allRed;
const PERIOD = HALF * 2;
const WALK = 9; // seconds of steady WALK at the start of the parallel green

const STATE_NAMES = ['red', 'yellow', 'green'];

export function createSignalController(plan, headLayer, pedLayer) {
  const inters = plan.intersections;

  function phaseOf(it, t) {
    const u = (((t + it.phase) % PERIOD) + PERIOD) % PERIOD;
    const axis = u < HALF ? 0 : 1;
    const v = u - axis * HALF;
    return { axis, v };
  }

  /** 0 red, 1 yellow, 2 green for the given axis at time t. */
  function lensState(it, axis, t) {
    const { axis: active, v } = phaseOf(it, t);
    if (active !== axis) return 0;
    if (v < CYCLE.green) return 2;
    if (v < CYCLE.green + CYCLE.yellow) return 1;
    return 0;
  }

  /** Pedestrian head state for crossings parallel to `axis`: 2 walk, 1 hand, 0 (flash off). */
  function pedState(it, axis, t) {
    const { axis: active, v } = phaseOf(it, t);
    if (active !== axis) return 1;
    if (v < WALK) return 2;
    if (v < CYCLE.green + CYCLE.yellow) return Math.floor(v * 2) % 2 ? 1 : 0;
    return 1;
  }

  const api = {
    intersections: inters.map((it) => ({
      id: it.id,
      x: it.x,
      z: it.z,
      roads: it.roads.map((r) => r.name),
      axes: [0, 1].map((ax) => {
        const arm = it.it.arms.find((a) => it.axisOf(a.road) === ax);
        return arm ? { x: arm.dx, z: arm.dz } : null;
      }),
    })),
    time: 0,
    /** State of intersection `id` for traffic travelling along (dirX, dirZ): 'red' | 'yellow' | 'green'. */
    stateFor(id, dirX, dirZ) {
      const it = inters[id];
      if (!it) return 'green';
      return STATE_NAMES[lensState(it, axisForDir(it, dirX, dirZ), api.time)];
    },
    /**
     * Next signal ahead of a vehicle at (x, z) heading (dirX, dirZ) within maxDist metres.
     * Returns { id, state, distance, stopX, stopZ } or null. stop point = intersection edge.
     */
    query(x, z, dirX, dirZ, maxDist = 45) {
      let best = null, bd = maxDist;
      for (const it of inters) {
        const dx = it.x - x, dz = it.z - z;
        const along = dx * dirX + dz * dirZ;
        if (along <= 0 || along > bd) continue;
        const lateral = Math.abs(dx * -dirZ + dz * dirX);
        if (lateral > 14) continue;
        bd = along;
        best = it;
      }
      if (!best) return null;
      const ax = axisForDir(best, dirX, dirZ);
      const cross = best.roads.find((r) => best.axisOf(r) !== ax) || best.roads[0];
      const back = (cross ? cross.w / 2 : 6) + 2.5;
      return {
        id: best.id,
        state: STATE_NAMES[lensState(best, ax, api.time)],
        distance: bd - back,
        stopX: best.x - dirX * back,
        stopZ: best.z - dirZ * back,
      };
    },
    update(t) {
      api.time = t;
      if (headLayer) {
        for (const h of plan.signalHeads) headLayer.attr.iState[h.layerId] = lensState(inters[h.inter], h.axis, t);
        headLayer.syncAttrs();
      }
      if (pedLayer) {
        for (const h of plan.pedHeads) pedLayer.attr.iState[h.layerId] = pedState(inters[h.inter], h.axis, t);
        pedLayer.syncAttrs();
      }
      // mirror onto roadGraph nodes for consumers that read the graph directly
      for (const it of inters) {
        if (it.node && it.node.signal) {
          it.node.signal.state = [lensState(it, 0, t), lensState(it, 1, t)].map((s) => STATE_NAMES[s]);
          it.node.signal.roads = it.roads.map((r) => r.name);
        }
      }
    },
  };

  function axisForDir(it, dirX, dirZ) {
    let best = 0, bd = -1;
    for (const arm of it.it.arms) {
      const d = Math.abs(arm.dx * dirX + arm.dz * dirZ);
      if (d > bd) {
        bd = d;
        best = it.axisOf(arm.road);
      }
    }
    return best;
  }

  return api;
}
