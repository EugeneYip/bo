// Panels shared by the title screen and the pause menu: Settings, Controls, Missions, Credits.

import { frag, esc } from './util.js';
import { key, ICONS, logoHTML } from './brand.js';
import { FALLBACK_CHAPTERS, MISSION_ART } from './data.js';
import { postcard } from './postcards.js';
import { QUALITY_PRESETS } from '../core/quality.js';

function seg(id, options, value) {
  return `<div class="wf-seg" data-setting="${id}">${options
    .map(([v, label]) => `<button type="button" data-nav data-seg="${esc(v)}" class="${String(v) === String(value) ? 'on' : ''}">${label}</button>`)
    .join('')}</div>`;
}
function slider(id, min, max, step, value, fmt) {
  return `<div class="wf-slider"><input type="range" data-nav data-setting="${id}" min="${min}" max="${max}" step="${step}" value="${value}"><output>${fmt(value)}</output></div>`;
}
const pct = (v) => `${Math.round(v * 100)}%`;

export function settingsPanel(ui, ctx) {
  const S = ui.settings;
  const v = S.values;
  const tier = ctx.quality?.tier || 'high';
  const tiers = Object.keys(QUALITY_PRESETS).map((t) => [t, t[0].toUpperCase() + t.slice(1)]);
  const el = frag(`<section class="wf-panel wf-settings">
    <header class="wf-panel-h"><span class="wf-eyebrow">Options</span><h2>Settings</h2></header>
    <div class="wf-panel-body">
      <h3>Graphics</h3>
      <div class="wf-row"><label>Quality</label>${seg('quality', tiers, tier)}</div>
      <p class="wf-hint-line">Auto-detected for this device: <b>${esc(ctx.quality?.auto || tier)}</b>. Lower tiers trade shadows, crowds and draw distance for speed.</p>
      <div class="wf-row"><label>Render scale</label>${slider('renderScale', 0.5, 1, 0.05, v.renderScale, pct)}</div>
      <h3>Audio</h3>
      <div class="wf-row"><label>Master</label>${slider('masterVolume', 0, 1, 0.05, v.masterVolume, pct)}</div>
      <div class="wf-row"><label>Music</label>${slider('musicVolume', 0, 1, 0.05, v.musicVolume, pct)}</div>
      <div class="wf-row"><label>Effects</label>${slider('sfxVolume', 0, 1, 0.05, v.sfxVolume, pct)}</div>
      <div class="wf-row"><label>City ambience</label>${slider('ambienceVolume', 0, 1, 0.05, v.ambienceVolume, pct)}</div>
      <h3>Controls</h3>
      <div class="wf-row"><label>Look sensitivity</label>${slider('sensitivity', 0.3, 2.5, 0.05, v.sensitivity, (x) => `${(+x).toFixed(2)}×`)}</div>
      <div class="wf-row"><label>Invert look Y</label>${seg('invertY', [['false', 'Off'], ['true', 'On']], String(v.invertY))}</div>
      <div class="wf-row"><label>Camera shake</label>${seg('cameraShake', [['true', 'On'], ['false', 'Off']], String(v.cameraShake))}</div>
      <h3>Interface</h3>
      <div class="wf-row"><label>Subtitles</label>${seg('subtitles', [['true', 'On'], ['false', 'Off']], String(v.subtitles))}</div>
      <div class="wf-row"><label>Subtitle size</label>${seg('subtitleSize', [['small', 'S'], ['medium', 'M'], ['large', 'L']], v.subtitleSize)}</div>
      <div class="wf-row"><label>Minimap</label>${seg('minimapRotate', [['true', 'Rotate'], ['false', 'North up']], String(v.minimapRotate))}</div>
      <div class="wf-row"><label>Units</label>${seg('units', [['imperial', 'Feet · mph'], ['metric', 'Meters · km/h']], v.units)}</div>
    </div>
  </section>`);

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-seg]');
    if (!b) return;
    const group = b.closest('.wf-seg');
    const id = group.dataset.setting;
    for (const o of group.querySelectorAll('button')) o.classList.toggle('on', o === b);
    const raw = b.dataset.seg;
    if (id === 'quality') {
      ctx.quality?.set?.(raw);
      ui.refreshFrozenFrame();
      return;
    }
    S.set(id, raw === 'true' ? true : raw === 'false' ? false : raw);
    ui.refreshFrozenFrame();
  });
  el.addEventListener('input', (e) => {
    const r = e.target.closest('input[type=range]');
    if (!r) return;
    const id = r.dataset.setting;
    const val = +r.value;
    r.nextElementSibling.textContent = id === 'sensitivity' ? `${val.toFixed(2)}×` : pct(val);
    S.set(id, val);
    r.style.setProperty('--fill', `${((val - r.min) / (r.max - r.min)) * 100}%`);
  });
  for (const r of el.querySelectorAll('input[type=range]')) r.style.setProperty('--fill', `${((r.value - r.min) / (r.max - r.min)) * 100}%`);
  el.addEventListener('change', () => ui.refreshFrozenFrame());
  return el;
}

const CONTROL_SETS = {
  keyboard: [
    ['Move', `${key('W')}${key('A')}${key('S')}${key('D')}`],
    ['Look around', `${key('Mouse', 'wide')}`],
    ['Sprint', key('Shift', 'wide')],
    ['Jump · Handbrake', key('Space', 'xwide')],
    ['Enter / exit vehicle · Talk', `${key('F')}`],
    ['Horn', key('H')],
    ['Look behind', key('Q')],
    ['Change camera', key('C')],
    ['Zoom camera', key('Wheel', 'wide')],
    ['City map', key('M')],
    ['Pause', `${key('Esc', 'wide')}${key('P')}`],
  ],
  gamepad: [
    ['Move · Steer', key('L', 'pad')],
    ['Look around', key('R', 'pad')],
    ['Accelerate · Brake', `${key('RT', 'pad')}${key('LT', 'pad')}`],
    ['Jump · Handbrake', key('A', 'pad a')],
    ['Sprint', `${key('B', 'pad b')}${key('L3', 'pad')}`],
    ['Enter / exit vehicle · Talk', key('Y', 'pad y')],
    ['Horn', key('R3', 'pad')],
    ['Look behind', key('LB', 'pad')],
    ['City map', key('View', 'pad wide')],
    ['Pause', key('Menu', 'pad wide')],
  ],
  touch: [
    ['Move · Steer', 'Drag the left side of the screen'],
    ['Look around', 'Drag the right side of the screen'],
    ['Jump', `<span class="wf-touchglyph">${ICONS.jump}</span>`],
    ['Sprint', `<span class="wf-touchglyph">${ICONS.run}</span>`],
    ['Enter / exit vehicle', `<span class="wf-touchglyph">${ICONS.car}</span>`],
    ['Horn', `<span class="wf-touchglyph">${ICONS.horn}</span>`],
    ['City map · Pause', `<span class="wf-touchglyph">${ICONS.map}</span><span class="wf-touchglyph">${ICONS.pause}</span>`],
  ],
};

export function controlsPanel(ui, ctx) {
  const dev = ctx.input?.lastDevice === 'gamepad' ? 'gamepad' : ctx.input?.lastDevice === 'touch' || ui.touchMode ? 'touch' : 'keyboard';
  const tabs = [['keyboard', 'Keyboard & mouse'], ['gamepad', 'Controller'], ['touch', 'Touch']];
  const el = frag(`<section class="wf-panel wf-controls">
    <header class="wf-panel-h"><span class="wf-eyebrow">How to play</span><h2>Controls</h2></header>
    <div class="wf-tabs">${tabs.map(([id, l]) => `<button type="button" data-nav data-tab="${id}" class="${id === dev ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="wf-panel-body"><div class="wf-ctl-list"></div></div>
  </section>`);
  const list = el.querySelector('.wf-ctl-list');
  const show = (id) => {
    for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === id);
    list.innerHTML = CONTROL_SETS[id].map(([a, k]) => `<div class="wf-ctl"><span>${a}</span><span class="keys">${k}</span></div>`).join('');
    el.dataset.tab = id;
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) show(b.dataset.tab);
  });
  el.cycleTab = (d) => {
    const ids = tabs.map((t) => t[0]);
    show(ids[(ids.indexOf(el.dataset.tab) + d + ids.length) % ids.length]);
  };
  show(dev);
  return el;
}

const DISTRICT_SCENE = { 'downtown crossing': 'downtown', 'back bay': 'backbay', 'north end': 'northend', fenway: 'fenway', 'beacon hill': 'beaconhill', seaport: 'seaport', chinatown: 'chinatown', charlestown: 'charlestown', cambridge: 'cambridge', 'financial district': 'financial', 'government center': 'govcenter', 'south end': 'southend', kenmore: 'kenmore', 'west end': 'westend', 'copley square': 'copley' };
const LOCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 10V7.5a5 5 0 0 1 10 0V10h1.5v11h-13V10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/></svg>';

export function missionsPanel(ui, ctx, onStart) {
  const cat = ctx.missions?.catalog;
  const live = Array.isArray(cat) && cat.length > 0;
  const items = live
    ? cat.map((m) => {
        const art = MISSION_ART[m.id] || (String(m.id).startsWith('job_') ? MISSION_ART.job : {});
        const tag = m.district && m.district !== 'Story' && m.district !== 'Side job' ? m.district : '';
        return {
          id: m.id, title: m.title || m.name, group: m.district === 'Side job' ? 'Side jobs' : 'Story',
          district: m.where || art.where || tag, scene: m.scene || art.scene, desc: m.desc || m.description || '',
          reward: m.reward, payVaries: m.reward == null, difficulty: m.difficulty ?? art.difficulty, minutes: m.minutes ?? art.minutes,
          progress: m.progress, status: m.status || 'available',
        };
      })
    : FALLBACK_CHAPTERS.map((c, i) => ({ ...c, group: 'Story', status: i === 0 ? 'available' : 'locked' }));
  const done = items.filter((m) => m.status === 'complete').length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const diffLabel = ['', 'Easy', 'Medium', 'Hard'];
  const el = frag(`<section class="wf-panel wf-missions">
    <header class="wf-panel-h"><span class="wf-eyebrow">Story &amp; side jobs</span><h2>Missions</h2>
      <div class="wf-mprog"><span><b>${pct}%</b> complete · ${done} of ${items.length} missions</span><i class="bar"><i style="width:${pct}%"></i></i></div>
    </header>
    <div class="wf-panel-body"><ol class="wf-mlist">${items
      .map((m, i) => {
        const head = i === 0 || items[i - 1].group !== m.group ? (items.some((x) => x.group !== items[0].group) ? `<li class="wf-mgroup">${esc(m.group)}</li>` : '') : '';
        const locked = m.status === 'locked';
        const diff = Math.max(0, Math.min(3, m.difficulty || 0));
        const meta = [
          m.reward ? `<span class="rw">${ICONS.cash}$${esc(Number(m.reward).toLocaleString('en-US'))}</span>` : m.payVaries ? `<span class="rw">${ICONS.cash}Pay varies</span>` : '',
          diff ? `<span class="df" title="${diffLabel[diff]}">${[1, 2, 3].map((k) => `<i class="${k <= diff ? 'on' : ''}"></i>`).join('')}<em>${diffLabel[diff]}</em></span>` : '',
          m.minutes ? `<span class="du">~${esc(m.minutes)} min</span>` : '',
        ].join('');
        const state = locked ? `${LOCK_SVG}Locked` : m.status === 'complete' ? 'Replay' : m.progress ? `${Math.round(m.progress * 100)}%` : 'Play';
        return `${head}<li><button type="button" data-nav data-mission="${esc(m.id)}" class="wf-mission ${m.status}" ${locked ? 'aria-disabled="true"' : ''}>
          <span class="thumb" data-scene="${esc(m.scene || DISTRICT_SCENE[(m.district || '').toLowerCase()] || 'default')}"><span class="num">${String(i + 1).padStart(2, '0')}</span></span>
          <span class="txt"><small>${esc(m.district)}</small><b>${esc(m.title)}</b><em>${esc(m.desc)}</em><span class="meta">${meta}</span></span>
          <span class="state">${state}</span>
        </button></li>`;
      })
      .join('')}</ol>
      <p class="wf-mfoot">New chapters unlock as the story moves across the city.</p>
    </div>
  </section>`);
  const dpr = Math.min(2, devicePixelRatio || 1);
  for (const t of el.querySelectorAll('.thumb')) {
    // postcards are cached and shared, so each card gets its own copy
    const src = postcard(t.dataset.scene, 176, 120, dpr);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    t.prepend(c);
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mission]');
    if (!b) return;
    if (b.classList.contains('locked')) {
      ui.toast('Finish the earlier chapters to unlock this one.');
      return;
    }
    onStart?.(b.dataset.mission);
  });
  return el;
}

export function creditsPanel() {
  return frag(`<section class="wf-panel wf-credits">
    <header class="wf-panel-h"><span class="wf-eyebrow">The team</span><h2>Credits</h2></header>
    <div class="wf-panel-body">
      ${logoHTML('sm')}
      <p class="lead">An open-world Boston, built from scratch for the browser by a small team of specialists.</p>
      <dl class="wf-credit-list">
        <dt>World &amp; city layout</dt><dd>Layout, buildings &amp; landmark teams</dd>
        <dt>Light, sky &amp; weather</dt><dd>Atmosphere team</dd>
        <dt>People &amp; vehicles</dt><dd>Characters &amp; vehicles teams</dd>
        <dt>Streets</dt><dd>Street props team</dd>
        <dt>Story, missions &amp; sound</dt><dd>Gameplay team</dd>
        <dt>Interface</dt><dd>UI team</dd>
        <dt>Technology</dt><dd>Three.js · Rapier physics · Vite</dd>
        <dt>Typefaces</dt><dd>Inter &amp; Barlow Condensed (SIL Open Font License)</dd>
        <dt>Textures</dt><dd>Poly Haven (CC0)</dd>
      </dl>
      <p class="fine">Places are lovingly fictionalized. Not affiliated with any city agency, transit authority, team or brand.</p>
    </div>
  </section>`);
}
