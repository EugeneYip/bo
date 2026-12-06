// Seated café customers near the player. Feature-detected on two contracts from other systems:
//   streetprops: ctx.props.seats -> [{ x, y, z, rot, kind? }]  (café chairs, benches)
//   characters:  ctx.peds.spawnSeated({ x, y, z, rot, seed }) -> ped   (or spawnNamed(name, { seat, pose: 'sit' }))
//                ctx.peds.despawn(ped)
// Occupancy is deterministic per seat (and follows café hours), capped, and recycled with distance.
const MAX = 14, NEAR = 60, FAR = 90;
const hash = (i) => (((i + 1) * 2654435761) >>> 0) / 4294967296;

export function createPatrons(game) {
  const { ctx } = game;
  const active = new Map(); // seat index -> ped (null = chair stays empty this visit)
  let t = 0;
  const seats = () => ctx.props?.seats || ctx.props?.cafeSeats || null;
  const canSpawn = () => typeof ctx.peds?.spawnSeated === 'function' || typeof ctx.peds?.spawnNamed === 'function';

  function spawn(s, i) {
    const hr = ctx.sky?.hours ?? 13;
    const open = hr > 7 && hr < 23 ? (hr > 11.5 && hr < 14 ? 0.75 : hr > 17.5 && hr < 21.5 ? 0.7 : 0.45) : 0.05;
    if (s.kind && s.kind !== 'cafe' && s.kind !== 'bench') return null;
    if (hash(i) > open * (s.kind === 'bench' ? 0.5 : 1)) return null;
    const P = ctx.peds;
    try {
      if (typeof P.spawnSeated === 'function') return P.spawnSeated({ x: s.x, y: s.y, z: s.z, rot: s.rot, seed: i }) || null;
      return P.spawnNamed(`patron_${i}`, { x: s.x, z: s.z, heading: s.rot, seat: s, pose: 'sit', seed: i }) || null;
    } catch (e) {
      console.warn('[gameplay] patron spawn failed', e);
      return null;
    }
  }
  function release(ped) {
    if (!ped) return;
    try {
      if (typeof ctx.peds?.despawn === 'function') ctx.peds.despawn(ped);
      else ped.remove?.();
    } catch { /* ignore */ }
  }

  return {
    get supported() {
      return !!seats() && canSpawn();
    },
    get count() {
      let n = 0;
      for (const p of active.values()) if (p) n++;
      return n;
    },
    update(dt) {
      if ((t -= dt) > 0) return;
      t = 1;
      const list = seats();
      if (!list || !canSpawn()) return;
      const p = game.pos();
      for (const [i, ped] of active) {
        const s = list[i];
        if (!s || Math.hypot(s.x - p.x, s.z - p.z) > FAR) {
          release(ped);
          active.delete(i);
        }
      }
      let live = this.count;
      for (let i = 0; i < list.length && live < MAX; i++) {
        if (active.has(i)) continue;
        const s = list[i];
        if (Math.hypot(s.x - p.x, s.z - p.z) > NEAR) continue;
        const ped = spawn(s, i);
        active.set(i, ped);
        if (ped) live++;
      }
    },
    dispose() {
      for (const ped of active.values()) release(ped);
      active.clear();
    },
  };
}
