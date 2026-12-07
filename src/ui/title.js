// Title screen: live 3D backdrop (slow cinematic camera moves across Boston postcard views via
// ctx.cameraOverride), logo lockup, main menu, side sheets and a trivia ticker.

import { frag, esc, lerp, easeInOut, setText } from './util.js';
import { logoHTML, ICONS } from './brand.js';
import { TITLE_SHOTS, TRIVIA } from './data.js';
import { settingsPanel, controlsPanel, missionsPanel, creditsPanel } from './panels.js';
import { version } from '../../package.json';
import { GROUP, groups } from '../core/physics.js';
import { DISTRICTS } from '../world/mapdata.js';

const NUM_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];

const VIEW_RAYS = groups(GROUP.CAMERA, GROUP.STATIC);
// [yaw offset (rad), minimum clear distance (m)]: the frame center must see far, the edges less so
const FAN = [[0, 110], [-0.35, 48], [0.35, 48], [-0.5, 32], [0.5, 32], [-0.62, 20], [0.62, 20]];

export function createTitle(ui, ctx) {
  const hasSave = (() => {
    try {
      return !!(ctx.missions?.hasSave?.() || localStorage.getItem('wfb-save-v1'));
    } catch {
      return false;
    }
  })();
  const items = [
    ['play', hasSave ? 'Continue' : 'Play', hasSave ? 'Pick up where you left off' : 'Story · Chapter 1: Welcome Home', true],
    ['free', 'Free Roam', `${NUM_WORDS[DISTRICTS.length] || DISTRICTS.length} neighborhoods, no rules`],
    ['missions', 'Missions', 'Chapters & side jobs'],
    ['settings', 'Settings', 'Graphics, audio, accessibility'],
    ['controls', 'Controls', 'Keyboard, gamepad and touch'],
    ['credits', 'Credits', 'The people behind the city'],
  ];
  const el = frag(`<div class="wf-title" hidden>
    <div class="wf-title-shade"></div>
    <div class="wf-title-grain"></div>
    <div class="wf-title-fade"></div>
    <div class="wf-title-main">
      ${logoHTML('lg')}
      <nav class="wf-title-menu" aria-label="Main menu">
        ${items
          .map(
            ([id, label, sub, primary], i) => `<button type="button" data-nav data-act="${id}" class="wf-mi ${primary ? 'primary' : ''}">
              <span class="n">${String(i + 1).padStart(2, '0')}</span>
              <span class="t"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>
              ${primary ? `<span class="go">${ICONS.play}</span>` : ''}
            </button>`,
          )
          .join('')}
      </nav>
    </div>
    <aside class="wf-title-shot"><span class="idx"></span><b></b><small></small><div class="pips">${TITLE_SHOTS.map(() => '<i></i>').join('')}</div></aside>
    <div class="wf-sheet"><button type="button" class="wf-sheet-x" data-nav aria-label="Close">${ICONS.close}</button><div class="wf-sheet-body"></div></div>
    <footer class="wf-title-ticker">
      <span class="lbl">Did you know?</span>
      <div class="txt"><span></span></div>
      <span class="ver">v${esc(version)} · Early access</span>
    </footer>
  </div>`);
  ui.root.append(el);
  const fade = el.querySelector('.wf-title-fade');
  const shotEl = el.querySelector('.wf-title-shot');
  const sheet = el.querySelector('.wf-sheet');
  const sheetBody = sheet.querySelector('.wf-sheet-body');
  const tick = el.querySelector('.wf-title-ticker .txt span');
  const capture = ctx.params.has('capture');

  const state = { active: false, shot: 0, t: 0, savedHours: null, savedScale: null, trivia: 0, triviaTimer: 0 };
  const menuScope = { root: el.querySelector('.wf-title-menu'), onBack: null };
  let sheetScope = null;

  // Does the world contain this landmark? Accepts ctx.world.landmarks as a Map, array or
  // object keyed by id, or a scene object named "landmark:<id>".
  // Shots are re-validated against what the world actually contains each time the title
  // opens: a camera path that clips through tree crowns is lifted, and dropped if still blocked.
  let shots = TITLE_SHOTS;
  function blocked(shot, lift) {
    return blockedByTrees(shot, lift) || blockedByArchitecture(shot, lift);
  }
  // Rapier ray fan against static architecture (buildings, landmarks) from a few points on the path.
  function blockedByArchitecture(shot, lift) {
    const phys = ctx.physics;
    if (!phys?.world || !phys.RAPIER) return false;
    const { RAPIER, world } = phys;
    for (const k of [0, 0.5, 1]) {
      const P = shot.from.pos.map((v, j) => lerp(v, shot.to.pos[j], k));
      const T = shot.from.target.map((v, j) => lerp(v, shot.to.target[j], k));
      P[1] += lift;
      const dx = T[0] - P[0], dy = T[1] - P[1], dz = T[2] - P[2];
      const flat = Math.hypot(dx, dz) || 1;
      const pitch = Math.atan2(dy, flat), yaw = Math.atan2(dx, dz);
      // the subject itself: nothing may stand in the first half of the line to the target
      {
        const len = Math.hypot(dx, dy, dz) || 1;
        const ray = new RAPIER.Ray({ x: P[0], y: P[1], z: P[2] }, { x: dx / len, y: dy / len, z: dz / len });
        if (world.castRay(ray, Math.min(len * 0.5, 220), true, undefined, VIEW_RAYS)) return true;
      }
      for (const [off, need] of FAN) {
        const a = yaw + off, c = Math.cos(pitch);
        const ray = new RAPIER.Ray({ x: P[0], y: P[1], z: P[2] }, { x: Math.sin(a) * c, y: Math.sin(pitch), z: Math.cos(a) * c });
        const hit = world.castRay(ray, need, true, undefined, VIEW_RAYS);
        if (hit) return true;
      }
    }
    return false;
  }
  function blockedByTrees(shot, lift) {
    const trees = ctx.vegetation?.trees;
    if (!trees?.length) return false;
    const pts = [];
    for (const k of [0, 0.33, 0.66, 1]) {
      const P = shot.from.pos.map((v, j) => lerp(v, shot.to.pos[j], k));
      const T = shot.from.target.map((v, j) => lerp(v, shot.to.target[j], k));
      P[1] += lift;
      const d = [T[0] - P[0], T[1] - P[1], T[2] - P[2]];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      for (const r of [0, 3, 7, 12, 18, 26, 36]) pts.push([P[0] + (d[0] / len) * r, P[1] + (d[1] / len) * r, P[2] + (d[2] / len) * r]);
    }
    for (const t of trees) {
      const sc = t.scale || 1, rad = 5.5 * sc + 1.5, top = 13.5 * sc;
      for (const q of pts) if (q[1] < top && Math.abs(q[0] - t.x) < rad && Math.abs(q[2] - t.z) < rad && Math.hypot(q[0] - t.x, q[2] - t.z) < rad) return true;
    }
    return false;
  }
  function validateShots() {
    const out = [];
    for (const sh of TITLE_SHOTS) {
      const lift = [0, 5, 10, 16].find((l) => !blocked(sh, l));
      if (lift == null) continue;
      if (!lift) out.push(sh);
      else {
        const up = (p) => [p[0], p[1] + lift, p[2]];
        const tl = (p) => [p[0], p[1] + lift * 0.4, p[2]];
        out.push({ ...sh, from: { pos: up(sh.from.pos), target: tl(sh.from.target) }, to: { pos: up(sh.to.pos), target: tl(sh.to.target) } });
      }
    }
    // lead with shots whose featured landmark exists (or that feature none)
    const rank = (sh) => (sh.lead ? -1 : !sh.landmark ? 1 : landmarkPresent(sh.landmark) ? 0 : 2);
    out.sort((a, b) => rank(a) - rank(b));
    shots = out.length ? out : TITLE_SHOTS;
    const pips = shotEl.querySelector('.pips');
    if (pips.children.length !== shots.length) pips.innerHTML = shots.map(() => '<i></i>').join('');
  }

  function landmarkPresent(id) {
    const L = ctx.landmarks || ctx.world?.landmarks;
    if (L) {
      if (L instanceof Map || L instanceof Set) return L.has(id);
      if (Array.isArray(L)) return L.some((l) => l === id || l?.id === id);
      if (typeof L === 'object') return !!L[id];
    }
    return !!ctx.scene?.getObjectByName?.(`landmark:${id}`);
  }

  function setShot(i) {
    state.shot = i % shots.length;
    state.t = 0;
    const s = shots[state.shot];
    ctx.sky?.setTime?.(s.time);
    setText(shotEl.querySelector('.idx'), `${String(state.shot + 1).padStart(2, '0')} / ${String(shots.length).padStart(2, '0')}`);
    const named = !s.landmark || landmarkPresent(s.landmark);
    setText(shotEl.querySelector('b'), named ? s.title : s.area || s.title);
    setText(shotEl.querySelector('small'), named ? s.sub : s.areaSub || s.sub);
    shotEl.querySelectorAll('.pips i').forEach((p, k) => p.classList.toggle('on', k === state.shot));
    shotEl.classList.remove('in');
    void shotEl.offsetWidth; // restart caption animation (once per shot, not per frame)
    shotEl.classList.add('in');
  }

  function camera() {
    const s = shots[state.shot];
    const k = easeInOut(Math.min(1, state.t / s.dur));
    const L = (a, b) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
    const ov = ctx.cameraOverride && ctx.cameraOverride._title ? ctx.cameraOverride : { _title: true };
    ov.pos = L(s.from.pos, s.to.pos);
    ov.target = L(s.from.target, s.to.target);
    ov.fov = s.fov;
    ctx.cameraOverride = ov;
  }

  function nextTrivia() {
    state.trivia = (state.trivia + 1) % TRIVIA.length;
    tick.classList.remove('in');
    void tick.offsetWidth;
    tick.textContent = TRIVIA[state.trivia];
    tick.classList.add('in');
  }

  function openSheet(kind) {
    let panel;
    if (kind === 'settings') panel = settingsPanel(ui, ctx);
    else if (kind === 'controls') panel = controlsPanel(ui, ctx);
    else if (kind === 'credits') panel = creditsPanel();
    else if (kind === 'missions') panel = missionsPanel(ui, ctx, (id) => start('mission', id));
    sheetBody.replaceChildren(panel);
    sheet.classList.toggle('full', kind === 'missions');
    sheet.classList.add('open');
    el.classList.add('sheet-open');
    if (sheetScope) ui.nav.pop(sheetScope);
    ui.nav.remember(menuScope);
    sheetScope = { root: sheet, onBack: closeSheet, onTab: panel.cycleTab, initial: sheetBody.querySelector('[data-nav]') || undefined };
    ui.nav.push(sheetScope);
  }
  function closeSheet() {
    sheet.classList.remove('open');
    el.classList.remove('sheet-open');
    if (sheetScope) ui.nav.pop(sheetScope);
    sheetScope = null;
  }

  function start(mode, missionId) {
    if (!state.active) return;
    title.hide();
    ui.beginPlay(mode, missionId);
  }

  el.addEventListener('click', (e) => {
    if (e.target.closest('.wf-sheet-x')) return closeSheet();
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'play') start(hasSave ? 'continue' : 'story');
    else if (act === 'free') start('free');
    else openSheet(act);
  });
  el.addEventListener('mouseover', (e) => {
    const b = e.target.closest('[data-nav]');
    if (b && document.activeElement !== b && !b.matches('input')) b.focus({ preventScroll: true });
  });

  // menu sub-lines read the canonical mission data (falls back to the map data before gameplay loads)
  function refreshCopy() {
    const m = ctx.missions;
    const counts = m?.counts;
    const nd = counts?.districts ?? DISTRICTS.length;
    const set = (act, text) => {
      const n = el.querySelector(`[data-act="${act}"] .t small`);
      if (n && text) n.textContent = text;
    };
    set('free', `${NUM_WORDS[nd] || nd} neighborhoods, no rules`);
    if (counts?.story != null) set('missions', `${counts.story} chapters · ${counts.sideJobs} side jobs`);
    const first = (m?.catalog || []).find((x) => x.kind === 'story' && x.status !== 'complete');
    if (first && !hasSave) {
      const i = (m.catalog || []).filter((x) => x.kind === 'story').indexOf(first) + 1;
      set('play', `Story · Chapter ${i}: ${first.title}`);
    }
  }

  const title = {
    el,
    get active() {
      return state.active;
    },
    show(panel) {
      state.active = true;
      el.hidden = false;
      el.classList.toggle('instant', capture);
      requestAnimationFrame(() => el.classList.add('on'));
      if (capture) el.classList.add('on');
      state.savedHours = ctx.sky?.hours ?? 16;
      state.savedScale = ctx.sky?.timeScale ?? 1;
      if (ctx.sky) ctx.sky.timeScale = 0;
      refreshCopy();
      validateShots();
      state.frames = 0;
      setShot(Math.max(0, parseInt(ctx.params.get('titleshot'), 10) || 0));
      camera();
      tick.textContent = TRIVIA[0];
      tick.classList.add('in');
      ui.setModal(true, 'title');
      ui.setHudVisible(false);
      ui.nav.push(menuScope);
      if (panel) openSheet(panel);
    },
    hide() {
      state.active = false;
      closeSheet();
      ui.nav.pop(menuScope);
      el.classList.remove('on');
      setTimeout(() => (el.hidden = true), capture ? 0 : 700);
      if (ctx.cameraOverride?._title) ctx.cameraOverride = null;
      if (ctx.sky) {
        ctx.sky.timeScale = state.savedScale ?? 1;
        if (state.savedHours != null) ctx.sky.setTime(state.savedHours);
      }
      ctx.cameraRig?.snap?.();
    },
    update(dt) {
      if (!state.active) return;
      // physics scene queries only see colliders after the first steps: re-check the shots once
      if (++state.frames === 3) {
        const cur = shots[state.shot]?.id;
        const before = shots.map((x) => x.id).join();
        validateShots();
        if (shots.map((x) => x.id).join() !== before) {
          setShot(Math.max(0, shots.findIndex((x) => x.id === cur)));
        }
      }
      const s = shots[state.shot];
      state.t += dt;
      if (state.t >= s.dur) setShot(state.shot + 1);
      // keep the shot's lighting even if something else (a view) changed the clock
      if (ctx.sky && Math.abs((ctx.sky.hours ?? s.time) - s.time) > 0.02) ctx.sky.setTime(s.time);
      if (ctx.sky && ctx.sky.timeScale !== 0) ctx.sky.timeScale = 0;
      camera();
      // dip to navy between shots
      const edge = Math.min(state.t, s.dur - state.t);
      const f = capture ? 0 : Math.max(0, 1 - edge / 0.7);
      fade.style.opacity = f.toFixed(3);
      state.triviaTimer += dt;
      if (state.triviaTimer > 8) {
        state.triviaTimer = 0;
        nextTrivia();
      }
    },
  };
  return title;
}
