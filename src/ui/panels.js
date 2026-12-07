// Panels shared by the title screen and the pause menu: Settings, Controls, Missions, Credits.

import { frag, esc } from './util.js';
import { key, ICONS, logoHTML } from './brand.js';
import { FALLBACK_CHAPTERS, MISSION_ART, MAP_CREDIT } from './data.js';
import { postcard } from './postcards.js';
import { requestStill } from './stills.js';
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
          id: m.id, title: m.title || m.name, group: (m.kind ? m.kind === 'job' : m.district === 'Side job') ? 'Side jobs' : 'Story',
          district: m.where || art.where || tag, scene: m.scene || art.scene, view: art.view, desc: m.description || m.desc || '', giver: m.giver || '', objective: m.objective || '',
          reward: m.reward, payVaries: m.reward == null, difficulty: m.difficulty ?? art.difficulty, minutes: m.minutes ?? art.minutes,
          progress: m.progress, status: m.status || 'available',
        };
      })
    : FALLBACK_CHAPTERS.map((c, i) => ({ ...c, group: 'Story', status: i === 0 ? 'available' : 'locked' }));
  // unlock hint: the earlier mission in the same group that is still open
  items.forEach((m, i) => {
    if (m.status !== 'locked') return;
    const prev = items.slice(0, i).reverse().find((x) => x.group === m.group && x.status !== 'complete');
    m.unlock = prev ? `Finish “${prev.title}” to unlock` : 'Unlocks as the story moves on';
    if (m.district && m.district.toLowerCase() === String(m.title).toLowerCase()) m.district = m.group;
  });
  for (const m of items) if (m.district && m.district.toLowerCase() === String(m.title).toLowerCase()) m.district = m.group;
  const storyItems = items.filter((m) => m.group === 'Story');
  const counts = live ? ctx.missions?.counts : null;
  const storyTotal = counts?.story ?? storyItems.length;
  const groupCount = (g) => (g === 'Story' ? counts?.story : g === 'Side jobs' ? counts?.sideJobs : null) ?? items.filter((m) => m.group === g).length;
  const done = storyItems.filter((m) => m.status === 'complete').length;
  const pct = storyTotal ? Math.round((done / storyTotal) * 100) : 0;
  const diffLabel = ['', 'Easy', 'Medium', 'Hard'];
  const groups = [...new Set(items.map((m) => m.group))];
  const metaHTML = (m) => {
    const diff = Math.max(0, Math.min(3, m.difficulty || 0));
    return [
      m.reward ? `<span class="rw">${ICONS.cash}$${esc(Number(m.reward).toLocaleString('en-US'))}</span>` : m.payVaries ? `<span class="rw">${ICONS.cash}Pay varies</span>` : '',
      diff ? `<span class="df" title="${diffLabel[diff]}">${[1, 2, 3].map((k) => `<i class="${k <= diff ? 'on' : ''}"></i>`).join('')}<em>${diffLabel[diff]}</em></span>` : '',
      m.minutes ? `<span class="du">~${esc(m.minutes)} min</span>` : '',
    ].join('');
  };
  const el = frag(`<section class="wf-panel wf-missions">
    <div class="wf-mhero" aria-live="polite">
      <div class="pic"></div>
      <div class="info">
        <span class="wf-eyebrow kick"></span>
        <h3></h3>
        <p class="where"></p>
        <p class="desc"></p>
        <p class="brief"></p>
        <div class="meta"></div>
        <div class="cta"></div>
      </div>
    </div>
    <div class="wf-mside">
      <header class="wf-panel-h"><span class="wf-eyebrow">Chapter select</span><h2>Missions</h2>
        <div class="wf-mprog"><span><b>${pct}%</b> story complete · ${done} of ${storyTotal} chapters</span><i class="bar"><i style="width:${pct}%"></i></i></div>
        ${groups.length > 1 ? `<div class="wf-tabs wf-mtabs" role="tablist"><button type="button" data-nav data-tab="all" class="on">All <small>${counts?.missions ?? items.length}</small></button>${groups.map((g) => `<button type="button" data-nav data-tab="${esc(g)}">${esc(g)} <small>${groupCount(g)}</small></button>`).join('')}</div>` : ''}
      </header>
      <div class="wf-mscroll"><ol class="wf-mlist">${items
        .map((m, i) => {
          const head = i === 0 || items[i - 1].group !== m.group ? (groups.length > 1 ? `<li class="wf-mgroup" data-group="${esc(m.group)}">${esc(m.group)}</li>` : '') : '';
          const locked = m.status === 'locked';
          // one call to action lives on the hero; cards only flag what differs (locked, done, in progress)
          const state = locked ? `${LOCK_SVG}Locked` : m.status === 'complete' ? 'Replay' : m.progress ? `${Math.round(m.progress * 100)}%` : '';
          return `${head}<li data-group="${esc(m.group)}"><button type="button" data-nav data-mission="${esc(m.id)}" data-i="${i}" class="wf-mission ${m.status}" ${locked ? 'aria-disabled="true"' : ''}>
            <span class="thumb"><span class="num">${String(i + 1).padStart(2, '0')}</span></span>
            <span class="txt"><small>${esc(m.district || m.group)}</small><b>${esc(m.title)}</b><em>${esc(locked ? m.unlock : m.desc)}</em><span class="meta">${metaHTML(m)}</span></span>
            <span class="state">${state}</span>
          </button></li>`;
        })
        .join('')}</ol>
        <p class="wf-mfoot">New chapters unlock as the story moves across the city.</p>
      </div>
      <div class="wf-mmore" aria-hidden="true"><span>More below</span><i></i></div>
    </div>
  </section>`);
  const dpr = Math.min(2, devicePixelRatio || 1);
  const hero = el.querySelector('.wf-mhero');
  const heroPic = hero.querySelector('.pic');
  const sceneOf = (m) => m.scene || DISTRICT_SCENE[(m.district || '').toLowerCase()] || 'default';
  const stills = new Map(); // index -> live still canvas
  const thumbs = el.querySelectorAll('.wf-mission .thumb');
  // stylized postcard first, swapped for a live render of the actual place when it is ready
  thumbs.forEach((t, i) => {
    const c = document.createElement('canvas');
    coverInto(c, postcard(sceneOf(items[i]), 176, 120, dpr), Math.round(176 * dpr), Math.round(120 * dpr));
    t.prepend(c);
    if (!items[i].view) return;
    requestStill(
      ctx, items[i].view, 800, 450,
      (still) => {
        if (!still) return;
        stills.set(i, still);
        coverInto(c, still, c.width, c.height);
        if (sel === i) paintHero();
      },
      { viewTime: true },
    );
  });
  let sel = Math.max(0, items.findIndex((m) => m.status === 'active' || m.status === 'available'));
  function paintHero() {
    const m = items[sel];
    let c = heroPic.querySelector('canvas');
    if (!c) heroPic.append((c = document.createElement('canvas')));
    const src = stills.get(sel) || postcard(sceneOf(m), 640, 360, dpr);
    const pw = heroPic.clientWidth || 640, ph = heroPic.clientHeight || 360;
    coverInto(c, src, Math.round(pw * dpr), Math.round(ph * dpr));
    hero.classList.toggle('locked', m.status === 'locked');
  }
  function select(i) {
    if (i < 0 || i >= items.length) return;
    sel = i;
    const m = items[i];
    for (const b of el.querySelectorAll('.wf-mission')) b.classList.toggle('sel', +b.dataset.i === i);
    hero.querySelector('.kick').textContent = `${m.group === 'Story' ? 'Chapter' : 'Job'} ${String(i + 1).padStart(2, '0')} · ${m.group}`;
    hero.querySelector('h3').textContent = m.title;
    hero.querySelector('.where').textContent = m.district || '';
    hero.querySelector('.desc').textContent = m.desc;
    const brief = hero.querySelector('.brief');
    brief.textContent = m.objective ? `${m.giver ? `${m.giver}: ` : ''}${m.objective}` : '';
    brief.hidden = !m.objective || m.status === 'locked';
    const diff = Math.max(0, Math.min(3, m.difficulty || 0));
    hero.querySelector('.meta').innerHTML =
      `<div class="st rw"><small>Reward</small><b>${m.reward ? `$${esc(Number(m.reward).toLocaleString('en-US'))}` : m.payVaries ? 'Varies' : '—'}</b></div>` +
      `<div class="st"><small>Difficulty</small><b><span class="df">${[1, 2, 3].map((k) => `<i class="${k <= diff ? 'on' : ''}"></i>`).join('')}</span>${diffLabel[diff] || '—'}</b></div>` +
      `<div class="st"><small>Length</small><b>${m.minutes ? `~${esc(m.minutes)} min` : '—'}</b></div>`;
    hero.querySelector('.cta').innerHTML =
      m.status === 'locked'
        ? `<span class="lockmsg">${LOCK_SVG}${esc(m.unlock)}</span>`
        : `<span class="go">${ICONS.play}<b>${m.status === 'complete' ? 'Replay' : m.progress ? 'Continue' : 'Play'}</b>${key('Enter', 'wide')}</span>`;
    paintHero();
  }
  select(sel);
  // scroll cue: shown while more cards wait below the fold
  const scroller = el.querySelector('.wf-mscroll'), side = el.querySelector('.wf-mside');
  const cue = () => side.classList.toggle('end', scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8);
  scroller.addEventListener('scroll', cue, { passive: true });
  requestAnimationFrame(cue);
  el.querySelector('.wf-mmore').addEventListener('click', () => scroller.scrollBy({ top: scroller.clientHeight * 0.7, behavior: 'smooth' }));
  el.addEventListener('focusin', (e) => {
    const b = e.target.closest('[data-mission]');
    if (b) select(+b.dataset.i);
  });
  el.addEventListener('pointerover', (e) => {
    const b = e.target.closest('[data-mission]');
    if (b && +b.dataset.i !== sel) select(+b.dataset.i);
  });
  el.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      for (const t of el.querySelectorAll('[data-tab]')) t.classList.toggle('on', t === tab);
      const g = tab.dataset.tab;
      for (const li of el.querySelectorAll('.wf-mlist > li')) li.hidden = g !== 'all' && li.dataset.group !== g;
      return;
    }
    const b = e.target.closest('[data-mission]');
    if (!b) return;
    const i = +b.dataset.i;
    if (i !== sel) {
      select(i);
      if (e.detail > 0) return; // mouse: first click selects, second starts
    }
    if (b.classList.contains('locked')) {
      ui.toast(items[i].unlock || 'Finish the earlier chapters to unlock this one.');
      return;
    }
    onStart?.(b.dataset.mission);
  });
  return el;
}

/** Draws src into dst at (w x h), cropping to cover. */
function coverInto(dst, src, w, h) {
  dst.width = w;
  dst.height = h;
  const ar = w / h, sar = src.width / src.height;
  let sw = src.width, sh = src.height;
  if (sar > ar) sw = sh * ar;
  else sh = sw / ar;
  dst.getContext('2d').drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, h);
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
        ${MAP_CREDIT ? `<dt>Map data</dt><dd>${esc(MAP_CREDIT.replace(/^Map reference data:\s*/, ""))}</dd>` : ""}
      </dl>
      <p class="fine">Places are lovingly fictionalized. Not affiliated with any city agency, transit authority, team or brand.</p>
    </div>
  </section>`);
}
