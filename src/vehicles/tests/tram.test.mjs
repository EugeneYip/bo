#!/usr/bin/env node
// Headless traffic / tram check: a traffic car holds short of a tram crossing while a tram is on it
// and drives on once it clears; a traffic car queues behind a tram standing in its lane and moves off
// once it has gone. Runs against a stub ctx.transit (a real one is swapped out for the test and put
// back), so it needs no particular tram line in the map.
//   node src/vehicles/tests/tram.test.mjs
import { withGame, check, failed } from '../../game/tests/harness.mjs';

const t0 = Date.now();
await withGame('paused=1&quality=low&autostart=1', async ({ eval: ev, errors }) => {
  const r = await ev(() => {
    const g = window.__game, ctx = g.ctx, V = ctx.vehicles, net = ctx.traffic.net;
    for (let i = 0; i < 24; i++) g.advance(0.25);
    const fwd = (c) => [-Math.sin(c.yaw), -Math.cos(c.yaw)];
    // a moving traffic car near the camera with a straight run of lane `ahead` m in front
    // (clear: no other car on its lane up to 12 m past the stub, and the stub 20 m short of the junction,
    // so the stub never lands on a car and the queue behind it is this car alone)
    const pick = (ahead, clear = false) => {
      for (let tries = 0; tries < 12; tries++) {
        const cam = ctx.engine.camera.position;
        for (const c of V.cars) {
          if (c.role !== 'traffic' || !c.seg || !c.seg.lane || c.v < 2 || c.seg.len - c.s < ahead + (clear ? 20 : 8)) continue;
          if (clear && [...V.cars].some((o) => o !== c && o.seg && o.seg.path === c.seg.path && o.s > c.s && o.s - c.s < ahead + 12)) continue;
          // in front of the camera and near it, so the traffic system never recycles it mid-test
          const me = ctx.engine.camera.matrixWorld.elements;
          if (Math.hypot(c.x - cam.x, c.z - cam.z) > 110 || (c.x - cam.x) * -me[8] + (c.z - cam.z) * -me[10] < 5) continue;
          const [hx, hz] = fwd(c);
          const ok = [0.5, 1].every((u) => {
            const n = net.nearest(c.x + hx * ahead * u, c.z + hz * ahead * u, 2.0, c.yaw);
            return n && n.dist < 2.0;
          });
          if (!ok) continue;
          // (no lane change during the test: the car stays on the lane the stub sits on)
          c.lcT = 1e6;
          return c;
        }
        for (let i = 0; i < 8; i++) g.advance(0.25);
      }
      return null;
    };
    const along = (c, x, z) => {
      const [hx, hz] = fwd(c);
      return (x - c.x) * hx + (z - c.z) * hz - c.spec.L / 2; // from the front bumper
    };
    const real = ctx.transit;
    let X = null, S = null;
    ctx.transit = {
      stub: true,
      layouts: [],
      reservationAt: () => null,
      isTramBody: () => false,
      crossings: () => (X ? [X] : []),
      trams: () => (S ? [{ id: 1, x: S.x, z: S.z, yaw: S.yaw, v: 0, a: 0, len: 45.55, halfWidth: 1.345, holdIn: 0, sections: [S], bodies: [], path: () => [] }] : []),
    };
    const out = { n: V.cars.size };
    try {
      // 1. an occupied crossing 26 m ahead, its track across the car's lane
      const a = pick(26);
      if (!a) return { skip: 'crossing', n: V.cars.size };
      const [ax, az] = fwd(a);
      X = { x: a.x + ax * 26, z: a.z + az * 26, yaw: a.yaw + Math.PI / 2, halfLen: 4, halfWidth: 3.6, occupied: true, eta: 0 };
      for (let i = 0; i < 60; i++) g.advance(0.2);
      out.held = { alive: V.cars.has(a), v: +a.v.toFixed(2), gap: +along(a, X.x, X.z).toFixed(2) };
      X.occupied = false;
      X.eta = Infinity;
      for (let i = 0; i < 40; i++) g.advance(0.2);
      out.goneOnA = { alive: V.cars.has(a), gap: +along(a, X.x, X.z).toFixed(2) };
      X = null;
      // 2. a tram standing in the lane 26 m ahead
      const b = pick(26, true);
      if (!b) return { ...out, skip: 'tram' };
      const [bx, bz] = fwd(b);
      S = { x: b.x + bx * 26, z: b.z + bz * 26, yaw: b.yaw, halfLen: 5.45, halfWidth: 1.345 };
      let minGap = 1e9;
      for (let i = 0; i < 60 && V.cars.has(b); i++) {
        g.advance(0.2);
        minGap = Math.min(minGap, along(b, S.x, S.z));
      }
      out.queued = { alive: V.cars.has(b), v: +b.v.toFixed(2), gap: +along(b, S.x, S.z).toFixed(2), minGap: +minGap.toFixed(2) };
      const sx = S.x, sz = S.z, x0 = b.x, z0 = b.z;
      S = null;
      // (up to 90 s, a full signal cycle: the queue may also be waiting out a red light just ahead)
      let moved = 0;
      for (let i = 0; i < 450 && V.cars.has(b) && moved < 6; i++) {
        g.advance(0.2);
        moved = Math.hypot(b.x - x0, b.z - z0);
      }
      const sq = ctx.props?.signals?.query?.(b.x, b.z, -Math.sin(b.yaw), -Math.cos(b.yaw), 60);
      out.goneOnB = { alive: V.cars.has(b), gap: +along(b, sx, sz).toFixed(2), moved: +moved.toFixed(2), v: +b.v.toFixed(2), signal: sq ? sq.state + '@' + (sq.distance - b.spec.L / 2).toFixed(1) : null };
      if (moved < 6 && V.cars.has(b)) {
        // what is in its way: anything within 3.5 m of its lane over the next 25 m
        const [hx, hz] = fwd(b), seen = [];
        const look = (kind, x, z, v) => {
          const al = (x - b.x) * hx + (z - b.z) * hz - b.spec.L / 2, lat = (x - b.x) * hz - (z - b.z) * hx;
          if (al > -1 && al < 25 && Math.abs(lat) < 3.5) seen.push(kind + '@' + al.toFixed(1) + '/' + lat.toFixed(1) + (v ? ' v' + v.toFixed(1) : ''));
        };
        for (const o of V.cars) if (o !== b) look(o.role + ':' + (o.type || o.spec?.id), o.x, o.z, o.v);
        if (ctx.player?.position) look('player', ctx.player.position.x, ctx.player.position.z);
        for (const p of ctx.peds?.nearby?.(b, 60) || []) look('ped', (p.position || p).x, (p.position || p).z);
        out.goneOnB.ahead = seen;
        out.goneOnB.state = { wait: +(b.wait || 0).toFixed(1), toEnd: +(b.seg.len - b.s).toFixed(1), next: !!b.nextSeg, blockers: b.blockers?.size };
      }
    } finally {
      ctx.transit = real;
    }
    return out;
  });
  if (r.skip) {
    check(false, `found a moving traffic car on a straight lane (${r.skip})`, JSON.stringify(r));
    return;
  }
  check(r.held.alive && r.held.v < 0.4 && r.held.gap > 3.6 && r.held.gap < 3.6 + 14, 'a car approaching an occupied tram crossing stops short of it', JSON.stringify(r.held));
  check(!r.goneOnA.alive || r.goneOnA.gap < r.held.gap - 6, 'it drives on over the crossing once the tram has cleared', JSON.stringify(r.goneOnA));
  check(r.queued.alive && r.queued.v < 0.4 && r.queued.gap > 5.45 && r.queued.gap < 5.45 + 14, 'a car queues behind a tram standing in its lane', JSON.stringify(r.queued));
  check(!r.goneOnB.alive || r.goneOnB.moved >= 6, 'it moves off once the tram has gone', JSON.stringify({ ...r.goneOnB, queuedGap: r.queued.gap }));
  check(errors.length === 0, 'no console errors or warnings', errors.slice(0, 5).join('\n'));
});
console.log(`\n${failed() ? `${failed()} FAILED` : 'ALL PASSED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed() ? 1 : 0);
