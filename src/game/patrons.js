// Extra seated people on benches near the player (Comm Ave mall, the Common, plazas), layered on
// top of the ambient sitters the characters module already places. Contracts used:
//   layout:     ctx.world.slots.bench -> [{ x, z, y, rot, heading, seatH, placed }]
//   characters: ctx.peds.spawnSeated({ x, z, y, heading, seatH, act, seed }) -> ticket | null
//               (null when an ambient sitter already holds the seat), ctx.peds.despawn(ticket)
// Occupancy is deterministic per bench and follows the hour; capped, and recycled with distance.
const MAX = 8, NEAR = 55, FAR = 85;
const ACTS = ['coffee', 'phone', 'feed', 'none', 'talk', 'coffee', 'none', 'phone'];
const hash = (i) => (((i + 1) * 2654435761) >>> 0) / 4294967296;

export function createPatrons(game) {
  const { ctx } = game;
  const active = new Map(); // bench index -> ticket (null = stays empty this visit)
  let t = 0;
  const seats = () => {
    const b = ctx.world?.slots?.bench;
    return Array.isArray(b) && b.length ? b : null;
  };
  const canSpawn = () => typeof ctx.peds?.spawnSeated === 'function';

  function spawn(s, i) {
    if (s.placed === false) return null;
    const hr = ctx.sky?.hours ?? 13;
    const busy = hr > 7 && hr < 21 ? (hr > 11.5 && hr < 14.5 ? 0.45 : hr > 16 && hr < 19 ? 0.4 : 0.25) : 0.04;
    if (hash(i) > busy) return null;
    try {
      return ctx.peds.spawnSeated({ x: s.x, z: s.z, y: s.y, heading: s.heading ?? s.rot ?? 0, seatH: s.seatH, act: ACTS[i % ACTS.length], seed: i }) ?? null;
    } catch (e) {
      console.warn('[gameplay] bench sitter failed', e);
      return null;
    }
  }
  function release(ticket) {
    if (ticket == null) return;
    try {
      ctx.peds?.despawn?.(ticket);
    } catch { /* already gone */ }
  }

  return {
    get supported() {
      return !!seats() && canSpawn();
    },
    get count() {
      let n = 0;
      for (const p of active.values()) if (p != null) n++;
      return n;
    },
    update(dt) {
      if ((t -= dt) > 0) return;
      t = 1;
      const list = seats();
      if (!list || !canSpawn()) return;
      const p = game.pos();
      for (const [i, ticket] of active) {
        const s = list[i];
        if (!s || Math.hypot(s.x - p.x, s.z - p.z) > FAR) {
          release(ticket);
          active.delete(i);
        }
      }
      let live = this.count;
      for (let i = 0; i < list.length && live < MAX; i++) {
        if (active.has(i)) continue;
        const s = list[i];
        if (Math.hypot(s.x - p.x, s.z - p.z) > NEAR) continue;
        const ticket = spawn(s, i);
        active.set(i, ticket);
        if (ticket != null) live++;
      }
    },
    dispose() {
      for (const ticket of active.values()) release(ticket);
      active.clear();
    },
  };
}
