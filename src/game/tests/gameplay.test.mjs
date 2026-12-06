#!/usr/bin/env node
// Headless gameplay test: plays the whole story by teleporting to objectives, checks state
// transitions, economy, fail/retry, collectibles, discovery, achievements and the save system.
//   node src/game/tests/gameplay.test.mjs
import { withGame, check, failed } from './harness.mjs';

const t0 = Date.now();
await withGame('paused=1&save=1&newgame=1&quality=low&autostart=1', async ({ page, eval: ev, errors }) => {
  // helpers installed in the page
  await ev(() => {
    const g = window.__game;
    const M = () => g.ctx.missions;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__t = {
      info: () => M().activeInfo,
      press(code) {
        g.ctx.input.justDown.add(code);
        g.advance(1 / 60);
      },
      /** Teleport like the game does: keep the car when the step needs one. */
      go(x, z, h = 0) {
        M().game.teleport(x, z, h, { keepVehicle: true });
      },
      /** Drive the current step to completion like a player would (teleport to targets). */
      async drive() {
        const r = M().active;
        if (!r) return 'idle';
        const s = r.step;
        switch (s.type) {
          case 'goto':
            if (s.onFoot && g.ctx.vehicles?.current) g.ctx.vehicles.exitPlayerVehicle(false);
            this.go(r.data.at.x, r.data.at.z);
            g.advance(s.dwell ? s.dwell + 0.3 : 0.25);
            break;
          case 'interact':
            if (g.ctx.vehicles?.current) g.ctx.vehicles.exitPlayerVehicle(false);
            M().game.teleport(r.data.at.x, r.data.at.z, 0);
            g.advance(0.1);
            this.press('KeyF');
            break;
          case 'shop': {
            const shop = M().shops.get(s.shop);
            M().shops.buy(s.shop, s.item || shop.menu[0].id);
            g.advance(0.1);
            break;
          }
          case 'transit':
            M().transit.ride(s.from, s.to);
            g.advance(4);
            break;
          case 'checkpoints':
            for (const p of r.data.pts) {
              this.go(p.x, p.z);
              g.advance(0.25);
            }
            break;
          case 'vehicle': {
            // walk up to the mission car's door and press F: the vehicles system does the rest
            if (g.ctx.vehicles?.current) g.ctx.vehicles.exitPlayerVehicle(false);
            const car = r.data.parked, sp = r.data.spawn;
            const yaw = car?.yaw ?? sp.heading ?? 0;
            const W = car?.model?.dims?.W ?? 1.9;
            const cx = car?.x ?? sp.x, cz = car?.z ?? sp.z;
            M().game.teleport(cx - Math.cos(yaw) * (W / 2 + 0.6), cz + Math.sin(yaw) * (W / 2 + 0.6), yaw);
            g.advance(0.2);
            this.press('KeyF');
            for (let k = 0; k < 60 && !g.ctx.vehicles?.current; k++) {
              await sleep(50);
              g.advance(0.05);
            }
            window.__entered = (window.__entered || 0) + (g.ctx.vehicles?.current ? 1 : 0);
            g.advance(0.3);
            break;
          }
          case 'ride':
            g.advance(130);
            break;
          case 'talk':
            g.advance(30);
            break;
          default:
            g.advance(5);
        }
        return s.type;
      },
    };
  });

  console.log('Boot & first mission');
  let s = await ev(() => ({ money: __game.ctx.missions.money, st: __game.ctx.missions.state('welcome_home'), persistent: __game.ctx.missions.store.persistent }));
  check(s.money === 200, 'starting money is $200', JSON.stringify(s));
  check(s.persistent, 'save store is persistent (save=1)');
  await ev(() => __game.advance(1.6));
  s = await ev(() => __t.info());
  check(s && s.id === 'welcome_home' && s.type === 'goto', 'welcome_home auto-starts at the meeting-point step', JSON.stringify(s));
  const hasMarker = await ev(() => __game.ctx.missions.markers.some((m) => m.kind === 'objective'));
  check(hasMarker, 'objective marker is placed in the world');
  // with the UI layer merged, objective/subtitles/badge are drawn by ctx.ui (ours is the fallback)
  const dom = await ev(() => {
    const on = (a, b) => !!(document.querySelector(a)?.classList.contains('on') || document.querySelector(b)?.classList.contains('on'));
    return { card: on('.wf-obj', '#wfg .mission'), sub: on('.wf-sub', '#wfg .subs'), badge: on('.wf-wmark', '#wfg .mk'), dup: !!document.querySelector('#wfg .mission.on') && !!document.querySelector('.wf-obj.on') };
  });
  check(dom.card && dom.sub && dom.badge && !dom.dup, 'objective card, subtitles and marker badge are on screen', JSON.stringify(dom));

  console.log('Face-to-face dialogue');
  const talk = await ev(() => {
    const M = __game.ctx.missions, G = M.game, r = () => M.active;
    const at = r().data.at;
    G.teleport(at.x, at.z, 0);
    __game.advance(0.25); // reach Dot by the Frog Pond: the hug conversation is next
    const st0 = { type: r().step.type, npc: !!r().data.npc };
    G.teleport(at.x + 15, at.z, 0); // walk off before it starts
    __game.advance(4);
    const far = { talking: r().data.talking, conv: r().data.conv, inRange: M.talkTarget?.inRange };
    let car = null;
    if (__game.ctx.vehicles?.spawnPlayerVehicle) {
      __game.ctx.vehicles.spawnPlayerVehicle({ x: at.x + 7, z: at.z, heading: 0, model: 'sedan' });
      __game.advance(4);
      car = { talking: r().data.talking, conv: r().data.conv };
      __game.ctx.vehicles.exitPlayerVehicle(false);
    }
    G.teleport(at.x + 2.5, at.z, 0);
    __game.advance(3);
    return { st0, far, car, near: { talking: r().data.talking, conv: r().data.conv } };
  });
  check(talk.st0.type === 'talk' && talk.st0.npc, 'meeting Dot is a face-to-face conversation', JSON.stringify(talk.st0));
  check(!talk.far.talking && talk.far.conv === 'far' && talk.far.inRange === false, 'greeting waits while the player is out of range', JSON.stringify(talk.far));
  check(!talk.car || (!talk.car.talking && talk.car.conv === 'vehicle'), 'no on-foot greeting while the player is in a vehicle', JSON.stringify(talk.car));
  check(talk.near.talking, 'greeting plays once on foot within talking range', JSON.stringify(talk.near));

  console.log('Story chain');
  const seen = [];
  for (let i = 0; i < 120; i++) {
    const info = await ev(() => __t.info());
    if (!info) {
      // wait for auto-start or walk into the next start marker
      const next = await ev(() => {
        const M = __game.ctx.missions;
        const d = M.list.find((m) => !m.repeatable && M.state(m.id) === 'available');
        if (!d) return null;
        if (d.start) {
          const p = typeof d.start === 'function' ? d.start() : d.start;
          __game.ctx.missions.game.teleport(p.x, p.z, 0);
        }
        __game.advance(7);
        return d.id;
      });
      if (!next) break;
      continue;
    }
    if (!seen.includes(info.id)) seen.push(info.id);
    await ev(() => __t.drive());
  }
  const story = await ev(() => ({ done: __game.ctx.missions.store.data.story.completed, money: __game.ctx.missions.money, ach: __game.ctx.missions.store.data.achievements }));
  const expected = ['welcome_home', 'coffee_run', 'back_bay', 'freedom_trail', 'cannoli_run', 'storrow_sprint', 'taxi_fare', 'duck_tour'];
  check(expected.every((id) => story.done.includes(id)), 'all eight story missions complete in order', JSON.stringify(story.done));
  check(JSON.stringify(seen) === JSON.stringify(expected), 'missions started in story order', JSON.stringify(seen));
  check(story.money > 1500, `money accumulated ($${story.money})`);
  const entered = await ev(() => window.__entered || 0);
  check(entered >= 4, `vehicle steps ran through the real vehicles system (${entered} cars entered)`);
  for (const a of ['wicked_welcome', 'caffeinated', 'patriot', 'meters_running', 'wicked_local', 'quack']) check(story.ach.includes(a), `achievement ${a}`);

  await ev(() => __game.ctx.vehicles?.current && __game.ctx.vehicles.exitPlayerVehicle(false));
  console.log('Fail & retry');
  await ev(() => {
    __game.ctx.missions.start('job_sals');
    __game.advance(0.2);
  });
  let f = await ev(() => __t.info());
  check(f && f.id === 'job_sals' && f.type === 'vehicle', "side job starts at Sal's van", JSON.stringify(f));
  await ev(() => __t.drive());
  f = await ev(() => ({ ...__t.info(), car: __game.ctx.vehicles?.current?.type }));
  check(f && f.type === 'goto' && f.timeLeft > 0 && f.car === 'van', 'in the van with a timed delivery step', JSON.stringify(f));
  await ev((secs) => __game.advance(secs), f.timeLeft + 1.5);
  f = await ev(() => ({ active: __t.info(), failed: !!__game.ctx.missions.game.director.failed, banner: (document.querySelector('.wf-banner.on') || document.querySelector('#wfg .banner.fail'))?.textContent || '' }));
  check(!f.active && f.failed && /fail/i.test(f.banner), 'mission fails when the timer runs out', JSON.stringify(f));
  await ev(() => __t.press('KeyR'));
  await ev(() => __game.advance(0.3));
  f = await ev(() => __t.info());
  check(f && f.id === 'job_sals' && f.timeLeft > 0, 'press R retries the job with a fresh timer', JSON.stringify(f));
  await ev(() => {
    for (let k = 0; k < 4; k++) __game.ctx.events.emit('vehicle:collision', { intensity: 9, speed: 12, other: 'static' });
    __game.advance(0.1);
  });
  f = await ev(() => ({ active: __t.info(), reason: __game.ctx.missions.game.director.failed?.reason }));
  check(!f.active && !!f.reason, 'heavy collisions ruin the cargo and fail the job', JSON.stringify(f));
  await ev(() => __game.advance(13));

  await ev(() => {
    if (__game.ctx.vehicles?.current) __game.ctx.vehicles.exitPlayerVehicle(false);
    __game.advance(0.2);
  });
  console.log('Collectibles, shops, transit, discovery');
  const c = await ev(() => {
    const M = __game.ctx.missions;
    const before = { n: M.collectibles.found, money: M.money };
    const it = M.collectibles.items.find((x) => !M.collectibles.isFound(x.id));
    __game.teleport(it.x, it.z, 0);
    __game.advance(0.6);
    return { before, after: { n: M.collectibles.found, money: M.money }, total: M.collectibles.total, id: it.id, saved: JSON.parse(localStorage.getItem('wfb-save-v2')).collectibles.includes(it.id) };
  });
  check(c.total === 50, '50 medallions placed');
  check(c.after.n === c.before.n + 1 && c.after.money === c.before.money + 25, 'walking onto a medallion collects it (+$25)', JSON.stringify(c));
  check(c.saved, 'collected medallion is autosaved');
  const placement = await ev(async () => {
    const mod = await import('/src/game/collectibles.js');
    return JSON.stringify(mod.placeMedallions()) === JSON.stringify(mod.placeMedallions());
  });
  check(placement, 'medallion placement is deterministic');
  const shop = await ev(() => {
    const M = __game.ctx.missions;
    const m0 = M.money;
    const ok = M.shops.buy('dock_square_chowder', 'chowder');
    return { ok, delta: +(m0 - M.money).toFixed(2) };
  });
  check(shop.ok && shop.delta === 8.5, 'buying chowder costs $8.50', JSON.stringify(shop));
  const poor = await ev(() => {
    const M = __game.ctx.missions;
    const keep = M.money;
    M.store.data.money = 1;
    const ok = M.shops.buy('dock_square_chowder', 'lobster_roll');
    M.store.data.money = keep;
    return ok;
  });
  check(poor === false, 'cannot buy without enough cash');
  const tr = await ev(() => {
    const M = __game.ctx.missions;
    M.transit.unlock('kenmore');
    const m0 = M.money;
    M.transit.ride('park_street', 'kenmore');
    __game.advance(4);
    const p = __game.ctx.player.position;
    const k = M.transit.station('kenmore').pos;
    return { d: Math.hypot(p.x - k.x, p.z - k.z), fare: +(m0 - M.money).toFixed(2) };
  });
  check(tr.d < 6 && tr.fare === 2.4, 'T fast travel moves the player and charges $2.40', JSON.stringify(tr));
  const disc = await ev(async () => {
    const { LANDMARKS } = await import('/src/world/mapdata.js');
    for (const l of LANDMARKS.slice(0, 12)) {
      __game.teleport(l.pos.x + 30, l.pos.z, 0);
      __game.advance(0.3);
    }
    return { ...__game.ctx.missions.discoveries, ach: __game.ctx.missions.store.data.achievements };
  });
  check(disc.ach.includes('tourist'), 'achievement tourist (10 landmarks)');
  check(disc.landmarks.length >= 8 && disc.districts.length >= 5, `landmarks (${disc.landmarks.length}) and districts (${disc.districts.length}) discovered`);
  const evts = await ev(() => {
    const seenE = {};
    for (const e of ['money:changed', 'poi:enter', 'district:enter']) __game.ctx.events.on(e, () => (seenE[e] = true));
    __game.ctx.missions.addMoney(5, 'Test');
    const s2 = __game.ctx.missions.transit.station('copley').pos;
    __game.teleport(s2.x, s2.z, 0);
    __game.advance(0.6);
    return seenE;
  });
  check(evts['money:changed'] && evts['poi:enter'] && evts['district:enter'], 'money:changed, poi:enter and district:enter events fire', JSON.stringify(evts));

  console.log('Save system');
  const saved = await ev(() => {
    __game.ctx.missions.save();
    return JSON.parse(localStorage.getItem('wfb-save-v2'));
  });
  check(saved.version === 2 && saved.story.completed.length >= 8 && saved.money > 0, 'versioned save written', `v${saved.version}`);
  await page.goto(page.url().replace('&newgame=1', ''), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 180000, polling: 300 });
  const reloaded = await ev(() => ({ money: __game.ctx.missions.money, done: __game.ctx.missions.store.data.story.completed.length, medals: __game.ctx.missions.collectibles.found, fromDisk: __game.ctx.missions.store.loadedFromDisk }));
  check(reloaded.fromDisk && Math.abs(reloaded.money - saved.money) < 0.01 && reloaded.done === saved.story.completed.length && reloaded.medals >= 1, 'progress restored after reload', JSON.stringify(reloaded));
  const corrupt = await ev(() => {
    const st = __game.ctx.missions.store;
    localStorage.setItem('wfb-save-v2', '{"version":2,"money":12');
    const d = st.load();
    const backup = !!localStorage.getItem('wfb-save-v2-corrupt');
    localStorage.setItem('wfb-save-v2', JSON.stringify({ version: 2, money: 'lots', collectibles: [1, 'medal_01', null], story: { completed: 'x' }, settings: { volume: { master: 7 } } }));
    const d2 = st.load();
    localStorage.setItem('wfb-save-v2', JSON.stringify({ version: 1, money: 99, landmarks: ['statehouse'], volume: { music: 50 } }));
    const d3 = st.load();
    return { money: d.money, backup, err: !!st.lastError, d2: { money: d2.money, col: d2.collectibles, done: d2.story.completed, vol: d2.settings.volume.master }, d3: { money: d3.money, lm: d3.discoveries.landmarks, music: d3.settings.volume.music, v: d3.version } };
  });
  check(corrupt.money === 200 && corrupt.backup, 'corrupt JSON falls back to a fresh save and is backed up', JSON.stringify(corrupt));
  check(corrupt.d2.money === 200 && JSON.stringify(corrupt.d2.col) === '["medal_01"]' && corrupt.d2.done.length === 0 && corrupt.d2.vol === 1, 'malformed fields are sanitized', JSON.stringify(corrupt.d2));
  check(corrupt.d3.money === 99 && corrupt.d3.lm[0] === 'statehouse' && corrupt.d3.music === 0.5 && corrupt.d3.v === 2, 'v1 saves migrate to v2', JSON.stringify(corrupt.d3));
  const vol = await ev(() => {
    __game.ctx.audio.setVolume('music', 0.25);
    return __game.ctx.missions.store.data.settings.volume.music;
  });
  check(vol === 0.25, 'audio volume settings persist in the save');
  check(errors.length === 0, 'no console errors or warnings', errors.slice(0, 5).join('\n'));
});
console.log(`\n${failed() ? `${failed()} FAILED` : 'ALL PASSED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed() ? 1 : 0);
