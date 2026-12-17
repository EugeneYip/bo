// Gameplay entry point: wires save, economy, HUD, markers, missions, shops, T fast travel,
// collectibles, discovery, achievements, the duck-boat ride and audio into ctx.missions / ctx.audio.
//
// Public API (ctx.missions):
//   money, addMoney(n, reason), spend(n, reason) -> bool, canAfford(n)
//   start(id), abandon(), retry(), state(id), active, list, objective, waypoint, markers
//   collectibles { total, found, items, nearest() }, achievements { list, has(id) }, discoveries
//   shops { list, open(id), buy(shop,item) }, transit { stations, ride(from,to), discovered(id) }
//   log [{ time, speaker, text }] (recent dialogue, newest last), save(), resetSave(), store
// Events emitted: money:changed(total, delta, reason), mission:start/update/complete/fail(run),
//   collectible:found(item), landmark:discovered(def), district:enter(d), poi:enter(poi),
//   achievement:unlocked(a), shop:purchase(data), transit:arrive(data), waypoint:changed(p)
import { createSaveStore } from './save.js';
import { createHud } from './hud.js';
import { createMarkers } from './markers.js';
import { createMissionDirector } from './missions.js';
import { MISSIONS, SPEAKERS } from './story.js';
import { createShops } from './shops.js';
import { createTransit } from './transit.js';
import { createCollectibles } from './collectibles.js';
import { createPatrons } from './patrons.js';
import { createGates } from './gates.js';
import { createDiscovery } from './discovery.js';
import { createAchievements } from './achievements.js';
import { createRide } from './duckboat.js';
import { createAudio } from '../audio/audio.js';
import { fmtMoney } from './geo.js';
import { GROUP, groups } from '../core/physics.js';
import { DISTRICTS } from '../world/mapdata.js';

const LOS_GROUPS = groups(GROUP.CAMERA, GROUP.STATIC); // solid architecture blocks line of sight

const MODEL_PREFS = {
  van: ['van', 'pickup', 'suv', 'sedan'],
  scooter: ['scooter', 'moped', 'motorbike', 'bike', 'hatch', 'compact', 'sedan'],
  sports: ['sports', 'hatch', 'coupe', 'muscle', 'sedan'],
  taxi: ['taxi', 'cab', 'sedan'],
  sedan: ['sedan', 'hatch', 'compact', 'suv'],
};

export function createGameplay(ctx) {
  const params = ctx.params || new URLSearchParams(location.search);
  const capture = params.has('capture');
  const saveEnabled = params.get('save') === '1' || (!capture && params.get('nosave') !== '1');
  const store = createSaveStore({ enabled: saveEnabled });
  store.load();
  if (params.get('newgame') === '1') store.reset();

  const hud = createHud(ctx);
  const markers = createMarkers(ctx, hud);
  const audio = createAudio(ctx, {
    volumes: store.data.settings.volume,
    onSettings: (v) => {
      store.data.settings.volume = v;
      game.autosave('settings', true);
    },
  });
  ctx.audio = audio;

  // ---- shared gameplay services ------------------------------------------------------------------
  const prompts = new Map();
  const dlg = { queue: [], cur: null, t: 0, shown: 0 };
  const log = [];
  let saveT = 45, lastSave = -10, statPos = null;
  let countdown = null;

  const game = {
    ctx, hud, markers, store, audio, capture,
    viewActive: false, // a capture view that requested gameplay state is showing
    viewDialogue: false,
    /** Real play (or a gameplay capture view): prompts, pickups, discovery and markers run. */
    get live() {
      return game.started || game.viewActive;
    },
    started: false,
    footFactor: 3.2,
    buffs: {},
    promptOwner: null,
    get money() {
      return store.data.money;
    },
    get hasVehicles() {
      return typeof ctx.vehicles?.spawnPlayerVehicle === 'function';
    },
    inVehicle: () => !!ctx.vehicles?.current,
    vehiclePos() {
      const v = ctx.vehicles?.current;
      return v?.position || v?.object?.position || v?.mesh?.position || v?.group?.position || (typeof v?.x === 'number' ? v : null);
    },
    pos() {
      if (game.inVehicle()) {
        const p = game.vehiclePos();
        if (p) return p;
      }
      return ctx.player?.position || ctx.engine.camera.position;
    },
    distTo(x, z) {
      const p = game.pos();
      return Math.hypot(x - p.x, z - p.z);
    },
    /** Can the player hold a face-to-face conversation with someone standing at `at`?
     *  'ok' | 'vehicle' (on-foot NPCs don't chat through a windshield) | 'far' | 'blocked' (no line of sight) */
    canConverse(at, range = 6) {
      if (!at) return 'ok';
      if (game.inVehicle()) return 'vehicle';
      const p = game.pos();
      const d = Math.hypot(at.x - p.x, at.z - p.z);
      if (d > range) return 'far';
      const phys = ctx.physics;
      if (!phys?.RAPIER || !phys.world || d < 0.5) return 'ok';
      try {
        const py = (p.y ?? 0) + 1.5, ty = (at.y ?? p.y ?? 0) + 1.5;
        const dx = at.x - p.x, dy = ty - py, dz = at.z - p.z, len = Math.hypot(dx, dy, dz);
        const ray = new phys.RAPIER.Ray({ x: p.x, y: py, z: p.z }, { x: dx / len, y: dy / len, z: dz / len });
        const hit = phys.world.castRay(ray, len, true, undefined, LOS_GROUPS);
        return hit && hit.timeOfImpact < len - 1 ? 'blocked' : 'ok'; // ignore the NPC's own spot (a bandstand post, a café table)
      } catch {
        return 'ok';
      }
    },
    speed() {
      const v = ctx.vehicles?.current;
      if (v) {
        if (typeof v.speedMph === 'number') return v.speedMph * 0.44704;
        if (typeof v.speed === 'number') return Math.abs(v.speed);
        const vel = v.velocity || v.body?.linvel?.() || v.rigidBody?.linvel?.();
        return vel ? Math.hypot(vel.x, vel.z) : 0;
      }
      const pv = ctx.player?.velocity;
      return pv ? Math.hypot(pv.x, pv.z) : 0;
    },
    /** Move the player; with keepVehicle the current car is moved instead of being left behind. */
    teleport(x, z, heading = 0, { keepVehicle = false } = {}) {
      const car = ctx.vehicles?.current;
      if (car && keepVehicle && car.body?.teleport) {
        const gy = ctx.world?.groundHeight?.(x, z) ?? 0;
        car.body.teleport(x, gy + 0.6, z, heading);
        car.x = x;
        car.z = z;
        car.yaw = heading;
        return;
      }
      if (car) ctx.vehicles.exitPlayerVehicle?.(true);
      ctx.player?.teleport?.(x, z, heading);
    },
    pickModel(want) {
      const m = ctx.vehicles?.models;
      const names = Array.isArray(m) ? m.map((x) => (typeof x === 'string' ? x : x.id || x.name)) : m ? Object.keys(m) : [];
      if (!names.length) return want;
      for (const pref of MODEL_PREFS[want] || [want]) {
        const hit = names.find((n) => String(n).toLowerCase().includes(pref));
        if (hit) return hit;
      }
      return names[0];
    },
    spawnVehicle(sp, enter = true) {
      if (!game.hasVehicles) return null;
      try {
        const model = game.pickModel(sp.model || 'sedan');
        if (!enter && ctx.vehicles.spawnParked) return ctx.vehicles.spawnParked({ x: sp.x, z: sp.z, heading: sp.heading || 0, model });
        return ctx.vehicles.spawnPlayerVehicle({ x: sp.x, z: sp.z, heading: sp.heading || 0, model });
      } catch (e) {
        console.warn('[gameplay] vehicle spawn failed', e);
        return null;
      }
    },
    spawnParked(sp) {
      if (typeof ctx.vehicles?.spawnParked !== 'function') return null;
      return game.spawnVehicle(sp, false);
    },
    // ---- economy ----
    addMoney(n, reason = null) {
      const d = Math.round(n * 100) / 100;
      if (!d) return store.data.money;
      store.data.money = Math.max(0, Math.round((store.data.money + d) * 100) / 100);
      if (ctx.ui && 'money' in ctx.ui) ctx.ui.money = Math.floor(store.data.money);
      ctx.events.emit('money:changed', store.data.money, d, reason);
      if (reason && d > 0) hud.feed({ text: reason, amount: d, icon: 'money', color: '#8ef0a0' });
      return store.data.money;
    },
    spend(n, reason = null) {
      if (store.data.money + 1e-6 < n) return false;
      game.addMoney(-n, null);
      if (reason) ctx.events.emit('money:spent', n, reason);
      return true;
    },
    // ---- dialogue ----
    say(speaker, text, secs, force = false) {
      // capture views stay clean: story lines only when the view asked for them
      if (capture && !force && !game.viewDialogue) return;
      dlg.queue.push({ speaker, text, secs: secs ?? Math.min(9, Math.max(2.6, 1.4 + text.length * 0.055)) });
    },
    dialogueIdle: () => !dlg.cur && dlg.queue.length === 0,
    skipLine() {
      if (dlg.cur && dlg.shown > 0.5) dlg.t = 0;
    },
    clearDialogue() {
      dlg.queue.length = 0;
      dlg.cur = null;
      hud.clearSubtitle();
      audio.duck(1);
    },
    // ---- presenters (use the UI agent's HUD when available) ----
    presentObjective(info) {
      hud.mission(info); // hands off to ctx.ui.objective when the UI layer exists
    },
    requestPrompt(p, owner) {
      if (p) prompts.set(owner, p);
      else prompts.delete(owner);
    },
    setWaypoint(p) {
      const prev = api.waypoint;
      api.waypoint = p;
      if (prev === p || (prev && p && prev.x === p.x && prev.z === p.z)) return;
      // objective target (not the player's own map waypoint): drives the UI's GPS route + badge
      if (typeof ctx.ui?.setObjectiveTarget === 'function') ctx.ui.setObjectiveTarget(p ? { x: p.x, z: p.z, ...(p.person ? { label: p.label || '', person: true } : {}) } : null);
      ctx.events.emit('waypoint:changed', p);
    },
    countdown(run) {
      run.data.goTime = false;
      countdown = { run, t: 3.6, last: 4 };
    },
    autosave(reason, force = false) {
      if (!store.persistent) return;
      const now = ctx.engine.time;
      if (!force && now - lastSave < 2 && reason !== 'mission-complete') return;
      lastSave = now;
      const p = ctx.player?.position;
      // perf s10: only once play has begun: before beginPlay the player still stands at the boot spawn, and a
      // save then (the volume settings applied at game:ready, a hidden tab during the load) overwrote the
      // saved position that beginPlay restores (found by tools/perf_ctxloss.mjs: every reload came back at spawn)
      if (game.started && p && !game.inVehicle() && !game.ride.active && ctx.player?.active !== false) store.data.player ={ x: +p.x.toFixed(2), z: +p.z.toFixed(2), heading: +(ctx.player.heading || 0).toFixed(3) };
      store.save();
    },
  };

  game.achievements = createAchievements(game);
  game.ride = createRide(game);
  game.shops = createShops(game);
  game.transit = createTransit(game);
  game.collectibles = createCollectibles(game);
  game.discovery = createDiscovery(game);
  game.patrons = createPatrons(game);
  game.gates = createGates(ctx); // race checkpoint gates
  // Story cast: named characters (ctx.peds.spawnNamed) that missions place in the world. A released
  // character lingers a moment so back-to-back missions with the same person don't make them blink.
  const castMap = new Map();
  game.cast = {
    claim(id, o) {
      const e = castMap.get(id);
      try {
        if (e) {
          e.linger = -1;
          e.h.setPosition?.(o.x, o.z, o.heading ?? 0);
          e.h.setAction?.(o.act || 'none');
          return e.h;
        }
        if (typeof ctx.peds?.spawnNamed !== 'function') return null;
        const h = ctx.peds.spawnNamed(id, { x: o.x, z: o.z, heading: o.heading ?? 0, act: o.act });
        if (h) castMap.set(id, { h, linger: -1 });
        return h || null;
      } catch (err) {
        console.warn('[gameplay] cast spawn failed', id, err);
        return null;
      }
    },
    get: (id) => castMap.get(id)?.h || null,
    release(id, delay = 2.5) {
      const e = castMap.get(id);
      if (e) e.linger = delay;
    },
    update(dt) {
      for (const [id, e] of castMap) {
        if (e.linger >= 0 && (e.linger -= dt) <= 0) {
          try { e.h.remove?.(); } catch { /* already gone */ }
          castMap.delete(id);
        }
      }
    },
  }; // seated café customers (needs ctx.props.seats + ctx.peds)
  game.director = createMissionDirector(game, MISSIONS);
  game.shops.init();
  markers.setEnabled(!capture); // capture views show markers only when they request gameplay state
  game.transit.unlock('park_street');
  if (ctx.ui && 'money' in ctx.ui) ctx.ui.money = Math.floor(store.data.money);

  // ---- public API --------------------------------------------------------------------------------
  const api = {
    get money() {
      return store.data.money;
    },
    addMoney: (n, reason) => game.addMoney(n, reason),
    spend: (n, reason) => game.spend(n, reason),
    canAfford: (n) => store.data.money >= n,
    start: (id, opts) => game.director.start(id, opts),
    abandon: () => game.director.abandon(),
    retry: () => game.director.retry(),
    fail: (reason) => game.director.fail(reason),
    completeStep: () => game.director.completeStep(),
    state: (id) => game.director.state(id),
    get active() {
      return game.director.active;
    },
    /** Face-to-face talk partner while a conversation waits for the player (anchor an [F] Talk prompt here). */
    get talkTarget() {
      return game.director.talkTarget;
    },
    /** True while big title cards would get in the way: a race or timed step is running, or the
     *  player is driving faster than ~25 mph. The UI should skip "Now entering" banners then. */
    get quietBanners() {
      const r = game.director.active;
      return !!(r && (r.raceClock != null || r.timer)) || (game.inVehicle() && game.speed() > 11);
    },
    get activeInfo() {
      const r = game.director.active;
      return r && { id: r.def.id, title: r.def.title, step: r.stepIndex, type: r.step?.type, objective: r.lastObj,
        // races report the time left before the fail-after cutoff, so the UI keeps title cards off the race HUD
        timeLeft: r.timer?.left ?? (r.raceClock != null && r.step?.failAfter ? Math.max(0, r.step.failAfter - r.raceClock) : null) };
    },
    list: MISSIONS,
    /** Mission list for the UI layer's Missions panel. */
    // Canonical copy for mission cards: every string comes from the mission definitions in story.js.
    get catalog() {
      return MISSIONS.map((m) => {
        const st = game.director.state(m.id);
        const first = m.steps.find((s) => typeof s.objective === 'string');
        return {
          id: m.id, title: m.title, district: m.tag || 'Story', kind: m.repeatable || m.tag === 'Side job' ? 'job' : 'story',
          desc: m.summary || '', description: m.summary || '', giver: m.giver || null, objective: first?.objective || '',
          reward: typeof m.reward === 'number' ? m.reward : undefined,
          status: st === 'complete' ? 'complete' : st === 'locked' ? 'locked' : 'available',
        };
      });
    },
    /** Canonical totals so the UI never hard-codes them. */
    get counts() {
      const story = MISSIONS.filter((m) => !(m.repeatable || m.tag === 'Side job')).length;
      return { story, sideJobs: MISSIONS.length - story, missions: MISSIONS.length, districts: DISTRICTS.length, medallions: game.collectibles.total };
    },
    hasSave: () => store.loadedFromDisk && (store.data.story.completed.length > 0 || !!store.data.story.active || store.data.collectibles.length > 0),
    waypoint: null,
    get markers() {
      return markers.list.filter((m) => m.minimap).map((m) => ({ x: m.x, z: m.z, kind: m.kind, icon: m.icon, color: m.color, label: m.label }));
    },
    collectibles: game.collectibles,
    achievements: game.achievements,
    get discoveries() {
      return store.data.discoveries;
    },
    shops: game.shops,
    transit: game.transit,
    ride: game.ride,
    log,
    store,
    hud,
    game,
    save: () => game.autosave('manual', true),
    resetSave() {
      store.reset();
      game.collectibles.reloadFromSave();
      game.director.reset();
    },
    beginPlay: () => beginPlay(),
  };
  ctx.missions = api;

  // ---- flow -------------------------------------------------------------------------------------
  function beginPlay(mode = 'story') {
    if (game.started) return;
    game.started = true;
    markers.setEnabled(true);
    audio.music.stop(2.5);
    const d = store.data;
    if (store.loadedFromDisk && d.player && !params.has('view')) ctx.player?.teleport?.(d.player.x, d.player.z, d.player.heading);
    if (store.loadedFromDisk) hud.feed({ text: 'Welcome back', sub: `${fmtMoney(d.money)} · ${d.story.completed.length} missions done`, icon: 'star', color: '#ffb547' });
    if (ctx.ui && 'money' in ctx.ui) ctx.ui.money = Math.floor(d.money);
    ctx.events.emit('money:changed', d.money, 0, 'load');
    if (mode === 'mission' || mode === 'free') game.director.refresh(); // the UI starts the chosen mission
    else if (d.story.active && game.director.state(d.story.active) !== 'complete') {
      const id = d.story.active, cp = d.story.checkpoint;
      setTimeout(() => game.director.start(id, { step: cp, retry: true }), 900);
    } else if (!d.story.completed.length) game.director.queueStart('welcome_home', 1.2);
    else game.director.refresh();
  }

  const hasTitle = () => !!ctx.ui && (ctx.ui.state === 'title' || typeof ctx.ui.returnToTitle === 'function' || 'titleOpen' in ctx.ui || typeof ctx.ui.showTitle === 'function');
  ctx.events.on('game:start', (e) => {
    if (!capture) beginPlay(e?.mode);
  });
  ctx.events.on('game:ready', () => {
    if (capture) return;
    if (params.has('autostart') || !hasTitle()) beginPlay();
  });
  ctx.events.on('audio:ready', () => {
    if (!game.started && !capture) audio.music.play('title');
  });
  // bridge vehicle events into missions
  for (const e of ['vehicle:enter', 'vehicle:exit', 'vehicle:collision']) ctx.events.on(e, (d) => game.director.signal(e, d));
  ctx.events.on('mission:update', (run) => {
    const racing = run?.step?.type === 'checkpoints';
    if (racing) audio.music.play('race');
    else if (audio.music.current === 'race') audio.music.stop(2);
  });
  for (const e of ['mission:complete', 'mission:fail']) ctx.events.on(e, () => audio.music.current === 'race' && audio.music.stop(1.5));
  ctx.events.on('mission:complete', (r) => {
    if (r.def.id === 'welcome_home') game.achievements.unlock('wicked_welcome');
  });
  ctx.events.on('audio:bells', ({ distance }) => {
    if (distance < 160) game.achievements.unlock('bells');
  });
  ctx.events.on('audio:horn', () => {
    store.data.stats.honks = (store.data.stats.honks || 0) + 1;
  });
  addEventListener('pagehide', () => game.autosave('pagehide', true));
  document.addEventListener('visibilitychange', () => document.hidden && game.autosave('hidden', true));

  // ---- capture-mode views (core/views.js [gameplay] section) -------------------------------------
  ctx.events.on('view:applied', (v) => {
    if (!capture && !v.gameplay) return;
    game.viewActive = !!v.gameplay;
    game.viewDialogue = !!v.gameplay?.dialogue;
    markers.setEnabled(game.live);
    game.director.reset();
    game.ride.stop();
    game.clearDialogue();
    hud.clearBanner();
    hud.hint(null);
    hud.timer(null);
    prompts.clear();
    if (hud.menuOpen) hud.closeMenu(true);
    const g = v.gameplay;
    if (!g) return;
    if (g.money != null) store.data.money = g.money;
    if (g.mission) {
      const run = game.director.debugStart(g.mission, g.step || 0, g.seed);
      if (run && g.elapsed) run.stepT = g.elapsed;
      if (run && g.timeLeft != null && run.timer) run.timer.left = g.timeLeft;
      if (run && g.raceClock != null) run.raceClock = g.raceClock;
      if (run) run.noDamageUntil = run.t + 3;
      if (run && g.damage != null) {
        run.damage = g.damage;
        run.meter = 1 - g.damage;
      }
    }
    if (g.clearDialogue) game.clearDialogue();
    if (g.say) for (const l of g.say) game.say(l[0], l[1], l[2] || 8, true);
    if (g.hint) hud.hint(g.hint[0], g.hint[1], 30, true);
    if (g.rideAt != null) game.ride.seek(g.rideAt);
    if (g.shopMenu) game.shops.open(g.shopMenu);
    if (g.transitMenu) {
      for (const s of game.transit.stations.slice(0, 9)) game.transit.unlock(s.id);
      game.transit.open(g.transitMenu);
    }
    if (g.feed) for (const f of g.feed) hud.feed({ ...f, seconds: 30 });
    if (g.banner) hud.banner({ ...g.banner, seconds: 30 });
    if (g.prompt) prompts.set('view', g.prompt);
  });

  // ---- per-frame --------------------------------------------------------------------------------
  const system = {
    name: 'gameplay',
    update(dt) {
      if (!dt) return;
      store.data.playTime += dt;
      // dialogue queue
      if (dlg.cur) {
        dlg.t -= dt;
        dlg.shown += dt;
        if (dlg.t <= 0) {
          dlg.cur = null;
          if (!dlg.queue.length) audio.duck(1);
        }
      }
      if (!dlg.cur && dlg.queue.length) {
        const l = (dlg.cur = dlg.queue.shift());
        dlg.t = l.secs;
        dlg.shown = 0;
        const color = SPEAKERS[l.speaker] || '#9fe0ff';
        hud.subtitle(l.speaker, l.text, l.secs + 0.2, color); // ctx.ui.dialogue when present
        const h = ctx.sky?.hours ?? 12;
        log.push({ time: `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`, speaker: l.speaker, text: l.text, color });
        if (log.length > 40) log.shift();
        audio.play('blip', { channel: 'ui', volume: 0.5 });
        audio.duck(0.72);
      }
      // race countdown
      if (countdown) {
        countdown.t -= dt;
        const n = Math.ceil(countdown.t - 0.6);
        if (n !== countdown.last && n >= 0) {
          countdown.last = n;
          if (n > 0) {
            hud.banner({ kind: 'count', kicker: 'GET READY', title: String(n), seconds: 0.9 });
            audio.play('beep');
          } else {
            hud.banner({ kind: 'count', kicker: '', title: 'GO!', seconds: 1 });
            audio.play('go');
            countdown.run.data.goTime = true;
            countdown = null;
          }
        }
      }
      // buffs
      if (game.buffs.caffeine > 0 && (game.buffs.caffeine -= dt) <= 0) ctx.events.emit('player:buff', { type: 'caffeine', seconds: 0, multiplier: 1 });
      if (ctx.player && 'speedMultiplier' in ctx.player) ctx.player.speedMultiplier = game.buffs.caffeine > 0 ? 1.18 : 1;
      // subsystems
      game.ride.update(dt);
      game.director.update(dt);
      if (game.live) {
        game.transit.update(dt);
        game.shops.update(dt);
      }
      game.collectibles.update(dt);
      game.gates.update(dt);
      game.cast.update(dt);
      game.discovery.update(dt);
      if (game.live) game.patrons.update(dt);
      markers.update(dt);
      hud.update(dt);
      // prompt arbitration: mission > transit > shop
      let top = null;
      for (const o of ['view', 'mission', 'collect', 'transit', 'shop']) {
        if (prompts.has(o)) {
          top = o;
          break;
        }
      }
      game.promptOwner = top;
      const pr = top && !hud.menuOpen && game.live ? prompts.get(top) : null;
      hud.prompt(pr?.[0], pr?.[1], pr?.[3]); // ctx.ui.prompt when present (pr[3]: pin to a world point)
      if (hud.menuOpen) audio.duck(0.6);
      // distance stats
      const p = game.pos();
      if (statPos) {
        const dd = Math.hypot(p.x - statPos.x, p.z - statPos.z);
        if (dd < 30) store.data.stats[game.inVehicle() ? 'driven' : 'walked'] += dd;
      }
      statPos = { x: p.x, z: p.z };
      if ((saveT -= dt) <= 0) {
        saveT = 45;
        if (game.started) game.autosave('interval');
      }
    },
    lateUpdate(dt) {
      markers.lateUpdate(dt);
    },
    dispose() {
      hud.dispose();
      markers.dispose();
      game.collectibles.dispose();
      audio.dispose();
    },
  };
  // audio lateUpdate runs after the camera rig (order 950 vs 900)
  return { system, audio };
}
