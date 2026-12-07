// Mission director: a small state machine that runs story missions and side jobs made of steps.
//
// Mission definition (see story.js):
//   { id, title, tag, color, giver, summary, reward, requires:[ids], autoStart, start:{x,z,icon,label},
//     repeatable, steps:[step...], onComplete(game, run), achievement }
// Step types: talk | goto | interact | shop | vehicle | transit | checkpoints | ride | wait | custom
//   common: objective, sub, say:[[speaker,text,secs]], hint:[title, body], timeLimit, checkpoint,
//           at:{x,z}|fn(game,run), radius, icon, label, color, beam, inVehicle, onEnter, onComplete
// Mission states per id: locked -> available -> active -> complete (failed runs go back to available).
// Events: mission:start(run) mission:update(run) mission:complete(run) mission:fail(run)
import { fmtDistance, fmtTime } from './geo.js';

const resolve = (v, game, run) => (typeof v === 'function' ? v(game, run) : v);

export function createMissionDirector(game, defs) {
  const { ctx, hud, markers } = game;
  const byId = new Map(defs.map((d) => [d.id, d]));
  let run = null; // active run
  let failed = null; // { def, checkpoint, t }
  let pendingStart = null; // { id, t }
  const startMarkers = new Map();

  const director = {
    defs,
    /** face-to-face talk partner while a conversation waits for the player: { name, x, y, z, inRange } | null */
    talkTarget: null,
    get active() {
      return run;
    },
    get failed() {
      return failed;
    },
    state(id) {
      const d = byId.get(id);
      if (!d) return 'unknown';
      if (run && run.def.id === id) return 'active';
      if (!d.repeatable && game.store.data.story.completed.includes(id)) return 'complete';
      if ((d.requires || []).every((r) => game.store.data.story.completed.includes(r))) return 'available';
      return 'locked';
    },
    start(id, opts = {}) {
      const def = byId.get(id);
      if (!def) return null;
      if (run) end(false);
      failed = null;
      hud.clearBanner();
      const params = def.generate ? def.generate(game, opts.seed ?? game.store.data.stats[`${id}_runs`] ?? 0) : {};
      run = {
        def, params, stepIndex: -1, step: null, t: 0, stepT: 0, data: {}, state: 'active', checkpoint: 0,
        timer: null, marks: [], damage: 0, results: {},
      };
      if (!def.repeatable) {
        game.store.data.story.active = id;
        game.store.data.story.checkpoint = opts.step || 0;
      }
      clearStartMarkers();
      if (!opts.silent) {
        game.audio?.play?.('missionStart', { volume: 0.55 });
        game.audio?.music?.stinger?.('intro');
        hud.banner({ kind: 'info', kicker: def.tag === 'Side job' ? 'SIDE JOB' : 'STORY MISSION', title: def.title, small: def.summary || '', seconds: 3.4 });
      }
      // story characters in place before the first step (e.g. Dot waiting by the Frog Pond)
      for (const c of def.cast || []) {
        const at = resolve(c.at, game, run);
        if (!at) continue;
        const h = game.cast?.claim(c.id, { ...at, heading: c.heading ?? at.heading ?? 0, act: c.act });
        // a name tag over the character (fades out past ~40 m) so "meet Dot" has someone to find
        if (h && c.name) (run.castMarks ||= []).push(markers.add({ x: at.x, z: at.z, y: (h.position?.y ?? 0) + 0.15, iconHeight: 1.85, nametag: true, label: c.name, color: def.color || '#ffb547', kind: 'npc', ring: false, beam: false, minimap: false, ...(typeof ctx.ui?.setObjectiveTarget === 'function' ? { maxDistance: 7.5, fadeRange: 1.5 } : { maxDistance: 40 }) }));
      }
      ctx.events.emit('mission:start', run);
      gotoStep(opts.step || 0, opts);
      game.autosave?.('mission-start');
      return run;
    },
    /** Jump straight to a step (debug / capture views). */
    debugStart(id, step = 0, seed) {
      return director.start(id, { step, silent: true, debug: true, seed });
    },
    completeStep() {
      if (run) nextStep();
    },
    fail(reason) {
      if (!run || run.state !== 'active') return;
      const def = run.def;
      const cp = run.checkpoint;
      run.state = 'failed';
      ctx.events.emit('mission:fail', run);
      end(false);
      failed = { def, checkpoint: cp, t: 0, reason };
      game.audio?.play?.('fail');
      game.audio?.music?.stinger?.('fail');
      hud.banner({ kind: 'fail', kicker: 'MISSION FAILED', title: def.title, small: `${reason} — press [R] to retry`, seconds: 9 });
      game.clearDialogue?.();
    },
    retry() {
      if (!failed) return false;
      const { def, checkpoint } = failed;
      failed = null;
      hud.clearBanner();
      director.start(def.id, { step: checkpoint, silent: true, retry: true });
      return true;
    },
    abandon() {
      if (!run) return;
      end(false);
      game.store.data.story.active = null;
      refreshStartMarkers();
    },
    /** Called by systems that emit gameplay signals (shop purchases, transit, vehicle events). */
    signal(name, data) {
      if (!run || !run.step) return;
      if (name === 'vehicle:collision' && run.step.damage) {
        // prefer relative impact speed (m/s); otherwise derive it from the impulse (N*s for a
        // ~1.2 t car when large, a normalized 0..~40 strength when small)
        // vehicles report `intensity` = impact delta-v (m/s); `speed` there is the car's own speed
        const imp = Number(data?.impulse ?? data?.strength);
        const dv = Number(data?.intensity ?? data?.relativeSpeed) || (Number.isFinite(imp) ? (imp > 100 ? imp / (data?.mass || 1200) : imp / 4) : Number(data?.speed) * 0.4 || 4);
        if (data?.other === 'prop') return; // hydrants and signs are not worth a ruined cannoli
        if (run.t < (run.noDamageUntil || 0)) return; // a capture view's rolling start settling in
        const add = Math.min(0.45, Math.max(0, (dv - 1) / 12));
        if (add > 0.01) {
          run.damage = Math.min(1, run.damage + add);
          run.meter = 1 - run.damage;
          if (run.damage >= 1) return director.fail(run.step.crushText || 'The cargo is ruined');
        }
      }
      const h = HANDLERS[run.step.type];
      h?.signal?.(run, run.step, name, data);
    },
    update(dt) {
      if (pendingStart && (pendingStart.t -= dt) <= 0) {
        const id = pendingStart.id;
        pendingStart = null;
        if (!run && director.state(id) === 'available') director.start(id);
      }
      if (failed) {
        failed.t += dt;
        if (ctx.input?.pressed?.('reset') && !hud.menuOpen) director.retry();
        else if (failed.t > 12) {
          failed = null;
          refreshStartMarkers();
        }
      }
      if (!run) {
        checkStartMarkers();
        return;
      }
      run.t += dt;
      run.stepT += dt;
      const step = run.step;
      if (!step) return;
      // mission-wide timer
      if (run.timer) {
        run.timer.left -= dt;
        const warn = run.timer.left < 10;
        hud.timer({ label: run.timer.label, text: fmtTime(run.timer.left), warn, goal: run.timer.goal });
        if (warn && Math.ceil(run.timer.left) !== Math.ceil(run.timer.left + dt) && run.timer.left > 0) game.audio?.play?.('tick');
        if (run.timer.left <= 0) {
          director.fail(run.timer.failText || "Time's up");
          return;
        }
      } else if (run.raceClock != null) {
        run.raceClock += dt;
        hud.timer({ label: 'TIME', text: fmtTime(run.raceClock), goal: run.raceGoal || '' });
      }
      if (step.chatter) {
        for (const c of step.chatter) if (run.stepT - dt < c[0] && run.stepT >= c[0]) game.say(c[1], c[2], c[3]);
      }
      if (step.failAfter && run.raceClock != null && run.raceClock > step.failAfter) {
        director.fail(step.failText || 'Too slow');
        return;
      }
      const h = HANDLERS[step.type];
      const done = h?.update ? h.update(run, step, dt) : false;
      if (run && run.step === step) present(step);
      if (done && run && run.step === step) nextStep();
    },
    refresh: () => refreshStartMarkers(),
    queueStart(id, delay = 2.5) {
      pendingStart = { id, t: delay };
    },
    reset() {
      if (run) end(false);
      failed = null;
      pendingStart = null;
      refreshStartMarkers();
    },
  };

  // ---------------------------------------------------------------------------------------------
  function gotoStep(i, opts = {}) {
    if (!run) return;
    if (run.step) exitStep(run.step);
    run.stepIndex = i;
    run.stepT = 0;
    const step = run.def.steps[i];
    if (!step) return completeMission();
    run.step = step;
    if (step.checkpoint || i === 0) {
      run.checkpoint = i;
      if (!run.def.repeatable) game.store.data.story.checkpoint = i;
    }
    if (opts.retry && step.retryAt) {
      const p = resolve(step.retryAt, game, run);
      game.teleport(p.x, p.z, p.heading ?? 0);
    }
    if (step.timeLimit) {
      const tl = resolve(step.timeLimit, game, run) * (step.inVehicle && !game.hasVehicles ? game.footFactor : 1);
      run.timer = { left: tl, total: tl, label: step.timerLabel || 'TIME LEFT', goal: step.timerGoal || '', failText: step.failText };
    } else if (step.keepTimer !== true) {
      run.timer = null;
      hud.timer(null);
    }
    if (step.damage) {
      run.meter = 1 - run.damage;
      run.meterLabel = step.meterLabel || 'CARGO CONDITION';
    } else run.meter = null;
    step.onEnter?.(game, run);
    HANDLERS[step.type]?.enter?.(run, step, opts);
    if (step.say) for (const l of resolve(step.say, game, run)) game.say(l[0], l[1], l[2]);
    if (step.hint && !game.capture) game.hud.hint(step.hint[0], step.hint[1], step.hint[2] || 10);
    present(step);
    ctx.events.emit('mission:update', run);
  }

  function exitStep(step) {
    HANDLERS[step.type]?.exit?.(run, step);
    for (const m of run.marks) m.remove();
    run.marks = [];
    game.setWaypoint(null);
  }

  function nextStep() {
    const step = run.step;
    step.onComplete?.(game, run);
    if (!run || run.step !== step) return;
    if (step.type !== 'talk' && step.type !== 'wait') game.audio?.play?.('objective');
    gotoStep(run.stepIndex + 1);
  }

  function completeMission() {
    const def = run.def;
    const r = run;
    r.state = 'complete';
    hud.timer(null);
    const reward = Math.round(resolve(def.reward, game, r) || 0);
    const st = game.store.data.story;
    if (!def.repeatable && !st.completed.includes(def.id)) st.completed.push(def.id);
    if (!def.repeatable) {
      st.active = null;
      st.checkpoint = 0;
    }
    game.store.data.stats[`${def.id}_runs`] = (game.store.data.stats[`${def.id}_runs`] || 0) + 1;
    def.onComplete?.(game, r);
    if (reward) game.addMoney(reward, def.title);
    const extra = r.results.bannerSmall || def.completeText || '';
    hud.banner({ kind: 'complete', kicker: def.tag === 'Side job' ? 'JOB DONE' : 'MISSION COMPLETE', title: def.title, small: extra, reward: reward ? `+$${reward.toLocaleString('en-US')}` : '', seconds: 5 });
    game.audio?.music?.stinger?.(def.tag === 'Side job' ? 'job' : 'complete');
    if (reward > 0) game.audio?.payout?.(reward);
    if (def.achievement) game.achievements.unlock(def.achievement);
    r.title = def.title;
    r.reward = reward;
    ctx.events.emit('mission:complete', r);
    end(true);
    game.autosave?.('mission-complete');
    if (def.next && director.state(def.next) === 'available') {
      const nd = byId.get(def.next);
      if (nd.autoStart) director.queueStart(def.next, def.nextDelay ?? 5.5);
      else refreshStartMarkers();
    } else refreshStartMarkers();
  }

  function end() {
    if (!run) return;
    if (run.step) exitStep(run.step);
    for (const c of run.def.cast || []) game.cast?.release(c.id);
    for (const m of run.castMarks || []) m.remove();
    run.def.cleanup?.(game, run);
    run = null;
    hud.timer(null);
    hud.prompt(null);
    game.presentObjective(null);
  }

  function present(step) {
    if (!run) return;
    const obj = resolve(step.objective, game, run);
    if (step.type === 'talk' && !obj) {
      // keep showing the previous objective while characters talk
      if (!run.lastObj) return;
    }
    const target = run.marks[0];
    const distance = target && step.showDistance !== false ? fmtDistance(target._dist || game.distTo(target.x, target.z)) : '';
    let sub = resolve(step.sub, game, run) || '';
    if (step.inVehicle && game.hasVehicles && !game.inVehicle() && run.stepT > 0.5) sub = step.exitSub || 'Get back in the vehicle.';
    if (step.onFoot && game.inVehicle() && game.distTo(target?.x ?? 0, target?.z ?? 0) < 120) sub = 'Park and step out — press [F].';
    if (step.type === 'talk' && run.data.npc && !run.data.talking && run.data.conv !== 'ok') {
      sub = run.data.conv === 'vehicle' ? `Step out of the car to talk to ${run.data.npc.name} — press [F].` : `Walk up to ${run.data.npc.name}.`;
    }
    const info = {
      tag: run.def.tag || 'Story', title: run.def.title, color: run.def.color, objective: obj || run.lastObj || '', sub, distance,
      steps: run.def.steps.filter((s) => s.type !== 'talk' && s.type !== 'wait').length,
      step: run.def.steps.slice(0, run.stepIndex).filter((s) => s.type !== 'talk' && s.type !== 'wait').length,
      meter: run.meter != null ? run.meter : null, meterLabel: run.meterLabel,
    };
    if (obj) run.lastObj = obj;
    game.presentObjective(info);
  }

  // ---------------------------------------------------------------------------------------------
  function addTargetMarker(run, step, at, extra = {}) {
    const m = markers.add({
      x: at.x, z: at.z, radius: step.icon === 'person' ? Math.min(2.2, resolve(step.radius, game, run) || 4) : resolve(step.radius, game, run) || 4,
      icon: step.icon || 'star', color: step.color || run.def.color || '#ffb547',
      label: resolve(step.label, game, run) || '', beam: step.beam !== false, kind: 'objective',
      // the UI layer draws its own badge + route for the objective target
      badge: typeof ctx.ui?.setObjectiveTarget !== 'function', ...extra,
    });
    run.marks.push(m);
    game.setWaypoint({ x: at.x, z: at.z, label: m.label, color: m.color, person: step.icon === 'person' });
    return m;
  }

  function reached(run, step, at) {
    const r = resolve(step.radius, game, run) || 4;
    if (step.inVehicle && game.hasVehicles && !game.inVehicle()) return false;
    if (step.onFoot && game.inVehicle()) return false;
    const d = game.distTo(at.x, at.z);
    if (d > r) return false;
    if (step.stop && game.speed() > 2.5) return false;
    return true;
  }

  const HANDLERS = {
    // Conversation. With `npc: { at, name, range }` it is face to face: the lines wait until the
    // player is on foot, within ~6 m and in line of sight, then start on [F] (or after a beat).
    talk: {
      enter(run, step) {
        run.data.talkLines = resolve(step.lines, game, run) || [];
        const who = step.npc?.cast ? game.cast?.get(step.npc.cast) : null;
        const wp = who?.position;
        run.data.who = who;
        run.data.npcAct = step.npc?.act || 'talk';
        run.data.npc = step.npc ? { ...(wp ? { x: wp.x, y: wp.y, z: wp.z } : resolve(step.npc.at, game, run)), name: step.npc.name || 'them' } : null;
        run.data.talking = false;
        run.data.ready = 0;
        if (run.data.npc) {
          addTargetMarker(run, { icon: 'person', label: run.data.npc.name, radius: 1.6, beam: false }, run.data.npc, { maxDistance: 6, facing: true });
          run.data.conv = game.canConverse(run.data.npc, step.npc.range || 6);
        } else startTalk(run);
      },
      update(run, step, dt) {
        if (!run.data.talking) {
          const npc = run.data.npc;
          const c = (run.data.conv = game.canConverse(npc, step.npc.range || 6));
          director.talkTarget = { name: npc.name, x: npc.x, y: npc.y ?? 0, z: npc.z, inRange: c === 'ok' };
          game.requestPrompt(c === 'ok' ? ['F', `Talk to ${npc.name}`, 'mission', { x: npc.x, y: (npc.y ?? 0) + 2.1, z: npc.z }] : null, 'mission');
          if (c !== 'ok') {
            run.data.ready = 0;
            return false;
          }
          run.data.ready += dt;
          if ((ctx.input?.pressed?.('interact') && !hud.menuOpen) || run.data.ready > 2.5) {
            game.requestPrompt(null, 'mission');
            director.talkTarget = null;
            startTalk(run);
          }
          return false;
        }
        if (ctx.input?.pressed?.('interact') && !hud.menuOpen) game.skipLine();
        return game.dialogueIdle();
      },
      exit(run) {
        director.talkTarget = null;
        game.requestPrompt(null, 'mission');
        try {
          run?.data.who?.setAction?.('none');
          run?.data.who?.lookAt?.(null);
        } catch { /* cosmetic */ }
      },
    },
    wait: { update: (run, step) => run.stepT >= (step.seconds || 1) },
    goto: {
      enter(run, step) {
        run.data.at = resolve(step.at, game, run);
        addTargetMarker(run, step, run.data.at);
        run.data.dwell = 0;
      },
      update(run, step, dt) {
        if (!reached(run, step, run.data.at)) {
          run.data.dwell = 0;
          return false;
        }
        run.data.dwell += dt;
        return run.data.dwell >= (step.dwell || 0);
      },
    },
    interact: {
      enter(run, step) {
        run.data.at = resolve(step.at, game, run);
        addTargetMarker(run, step, run.data.at);
      },
      update(run, step) {
        const near = reached(run, step, run.data.at);
        game.requestPrompt(near ? ['F', resolve(step.prompt, game, run) || 'Interact', 'mission'] : null, 'mission');
        if (near && ctx.input?.pressed?.('interact') && !hud.menuOpen) {
          game.requestPrompt(null, 'mission');
          return true;
        }
        return false;
      },
      exit() {
        game.requestPrompt(null, 'mission');
      },
    },
    shop: {
      enter(run, step) {
        const shop = game.shops.get(step.shop);
        run.data.at = shop ? { x: shop.pos.x, z: shop.pos.z } : game.pos();
        addTargetMarker(run, { icon: shop?.kind === 'food' ? 'food' : 'coffee', radius: 3, label: shop?.name, ...step }, run.data.at);
        run.data.bought = false;
        game.shops.focus = step.shop;
      },
      signal(run, step, name, data) {
        if (name === 'shop:purchase' && data.shop === step.shop && (!step.item || data.item === step.item)) run.data.bought = true;
      },
      update: (run) => run.data.bought,
      exit() {
        game.shops.focus = null;
      },
    },
    vehicle: {
      enter(run, step) {
        const sp = resolve(step.spawn, game, run);
        run.data.spawn = sp;
        run.data.entered = false;
        if (!game.hasVehicles) {
          run.data.entered = true;
          return;
        }
        if (game.inVehicle() && step.allowCurrent) {
          run.data.entered = true;
          return;
        }
        run.data.parked = game.spawnParked(sp);
        addTargetMarker(run, { icon: step.icon || 'car', radius: 3.2, label: step.label || 'Car', ...step, beam: false }, sp, { iconHeight: 2.6 });
      },
      signal(run, step, name) {
        if (name === 'vehicle:enter') run.data.entered = true;
      },
      update(run, step) {
        if (run.data.entered) return true;
        if (game.inVehicle() && run.stepT > 0.2) return true;
        const sp = run.data.spawn;
        // the vehicles system recycles loose cars far from the player: bring ours back when needed
        const cars = ctx.vehicles?.cars;
        if (run.data.parked && cars?.has && !cars.has(run.data.parked) && game.distTo(sp.x, sp.z) < 220) run.data.parked = game.spawnParked(sp);
        const near = game.distTo(sp.x, sp.z) < 3.6;
        if (!run.data.parked) {
          game.requestPrompt(near ? ['F', step.prompt || 'Get in', 'mission'] : null, 'mission');
          if (near && ctx.input?.pressed?.('interact') && !hud.menuOpen) {
            game.requestPrompt(null, 'mission');
            game.spawnVehicle(sp, true);
            return true;
          }
        }
        return false;
      },
      exit() {
        game.requestPrompt(null, 'mission');
      },
    },
    transit: {
      enter(run, step) {
        const st = game.transit.station(step.from);
        run.data.arrived = false;
        game.transit.unlock(step.from);
        game.transit.unlock(step.to);
        game.transit.suggest = step.to;
        if (st) addTargetMarker(run, { icon: 'tstation', radius: 3.5, label: st.name, color: '#3d8bff', ...step }, { x: st.pos.x, z: st.pos.z });
      },
      signal(run, step, name, data) {
        if (name === 'transit:arrive' && (!step.to || data.id === step.to)) run.data.arrived = true;
      },
      update: (run) => run.data.arrived,
      exit() {
        game.transit.suggest = null;
      },
    },
    checkpoints: {
      enter(run, step) {
        run.data.pts = resolve(step.points, game, run);
        run.data.i = 0;
        run.raceClock = step.raceClock ? 0 : null;
        run.raceGoal = step.raceGoal || '';
        showCheckpoint(run, step);
      },
      update(run, step) {
        const p = run.data.pts[run.data.i];
        if (reached(run, { ...step, radius: step.radius || 10 }, p)) {
          run.data.i++;
          // chimes climb a semitone per gate; the last gate gets its own flourish
          const last = run.data.i >= run.data.pts.length;
          game.audio?.play?.(last ? 'finish' : 'checkpoint', { channel: 'ui', rate: last ? 1 : 2 ** (Math.min(run.data.i - 1, 12) / 12), priority: 3 });
          // the gate just crossed flashes and folds away; the rest is rebuilt for the next one
          const crossed = run.data.gate;
          crossed?.pass?.();
          for (const m of run.marks) if (m !== crossed) m.remove();
          run.marks = [];
          run.data.gate = null;
          if (run.data.i >= run.data.pts.length) {
            run.results.time = run.raceClock ?? run.t;
            run.raceClock = null;
            return true;
          }
          showCheckpoint(run, step);
        }
        return false;
      },
    },
    ride: {
      enter(run, step) {
        run.data.done = false;
        game.ride.start(resolve(step.path, game, run), { speed: step.speed || 9, onDone: () => (run.data.done = true), camera: step.camera });
      },
      update(run, step, dt) {
        if (ctx.input?.pressed?.('horn') || ctx.input?.pressed?.('interact')) game.ride.honk?.();
        return run.data.done;
      },
      exit(run) {
        if (!run.data.done) game.ride.stop();
      },
    },
    custom: {
      enter(run, step) {
        step.enter?.(game, run);
      },
      update: (run, step, dt) => !!step.update?.(game, run, dt),
      signal(run, step, name, data) {
        step.signal?.(game, run, name, data);
      },
      exit(run, step) {
        step.exit?.(game, run);
      },
    },
  };

  function startTalk(run) {
    run.data.talking = true;
    const who = run.data.who;
    if (who) {
      try {
        const p = game.pos();
        who.lookAt?.(p.x, (p.y ?? 0) + 1.6, p.z);
        who.setAction?.(run.data.npcAct || 'talk');
      } catch { /* cosmetic */ }
    }
    for (const l of run.data.talkLines) game.say(l[0], l[1], l[2]);
  }

  function showCheckpoint(run, step) {
    const pts = run.data.pts;
    const i = run.data.i;
    const last = i === pts.length - 1;
    const color = step.color || run.def.color || '#5fd4ff';
    if (!game.gates) {
      addTargetMarker(run, { ...step, icon: last ? 'checkered' : 'flag', label: last ? 'Finish' : `${i + 1}/${pts.length}`, radius: step.radius || 10 }, pts[i]);
      return;
    }
    // the gates themselves mark the course: no ground ring, no floating quest badge, no second
    // distance readout; the minimap still gets a pin for the next gate
    if (!run.data.start) run.data.start = { x: game.pos().x, z: game.pos().z };
    const at = (k) => (k < 0 ? run.data.start : pts[k]);
    const hw = step.gateHalfWidth || Math.min(step.radius || 10, 9);
    const label = (k) => (k === pts.length - 1 ? 'FINISH' : `CHECKPOINT  ${k + 1} / ${pts.length}`);
    const gateAt = (k) => {
      const nx = pts[k + 1] || pts[k], pv = at(k - 1);
      const dir = { x: nx.x - pv.x, z: nx.z - pv.z };
      if (!pts[k + 1]) {
        dir.x = pts[k].x - pv.x;
        dir.z = pts[k].z - pv.z;
      }
      return game.gates.add({ x: pts[k].x, z: pts[k].z, dir, halfWidth: hw, color, label: label(k), finish: k === pts.length - 1 });
    };
    run.marks.push(markers.add({ x: pts[i].x, z: pts[i].z, radius: hw, ring: false, beam: false, badge: false, kind: 'objective', icon: last ? 'checkered' : 'flag', color, label: last ? 'Finish' : `${i + 1}/${pts.length}`, mapMarker: 'mission' }));
    game.setWaypoint(null);
    run.data.gate = gateAt(i);
    run.marks.push(run.data.gate);
    if (!last) run.marks.push(gateAt(i + 1));
    run.marks.push(game.gates.chevrons({ from: at(i - 1), to: pts[i], color }));
  }

  // ---- mission start markers (walk-in) --------------------------------------------------------
  function clearStartMarkers() {
    for (const m of startMarkers.values()) m.remove();
    startMarkers.clear();
  }
  function refreshStartMarkers() {
    clearStartMarkers();
    if (run || game.capture) return;
    for (const d of defs) {
      if (!d.start || director.state(d.id) !== 'available') continue;
      if (d.autoStart && !d.repeatable) continue;
      const s = resolve(d.start, game);
      const m = markers.add({ x: s.x, z: s.z, radius: 2.4, icon: s.icon || 'person', color: d.color || '#ffb547', label: s.label || d.title, beam: !d.repeatable, kind: 'start', small: !!d.repeatable, maxDistance: 5, facing: true, mapMarker: d.repeatable ? null : 'mission' });
      m.def = d;
      startMarkers.set(d.id, m);
    }
  }
  function checkStartMarkers() {
    if (failed || hud.menuOpen) return;
    for (const [id, m] of startMarkers) {
      const d = byId.get(id);
      const close = game.distTo(m.x, m.z) < (d.repeatable ? 3 : 2.6);
      if (!close) continue;
      if (d.startOnFoot !== false && game.inVehicle() && !d.allowVehicleStart) continue;
      director.start(id);
      return;
    }
  }

  return director;
}
