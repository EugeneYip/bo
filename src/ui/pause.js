// Pause menu (Esc / P / Start): resume, map, settings, controls, return to title, plus a
// "You are in <neighborhood>" card with a live locator map, objective and conditions.

import { frag, setText, esc, fmtClock, fmtMoney } from './util.js';
import { logoHTML, ICONS, skylineSVG } from './brand.js';
import { drawBase, drawLabels, drawObjective, drawWaypoint, drawPlayerArrow, project, PAL_CREAM } from './maprender.js';
import { settingsPanel, controlsPanel } from './panels.js';
import { AREA_INFO } from './data.js';
import { postcard, sceneFor } from './postcards.js';

export function createPause(ui, ctx) {
  const items = [
    ['resume', 'Resume', ICONS.play],
    ['map', 'City map', ICONS.map],
    ['settings', 'Settings', ICONS.gear],
    ['controls', 'Controls', ICONS.pad],
    ['title', 'Return to title', ICONS.close],
  ];
  const el = frag(`<div class="wf-pause" hidden>
    <div class="wf-pause-bg"></div>
    ${skylineSVG('wf-pause-sky')}
    <div class="wf-pause-wrap">
      <div class="wf-pause-col">
        <div class="wf-pause-top">${logoHTML('pz')}<span class="wf-paused-tag">Paused</span></div>
        <nav class="wf-pause-menu" aria-label="Pause menu">
          ${items.map(([id, l, ic]) => `<button type="button" data-nav data-act="${id}" class="wf-pi"><span class="ic">${ic}</span><b>${l}</b></button>`).join('')}
        </nav>
        <div class="wf-pause-foot"><span class="hint"></span></div>
      </div>
      <div class="wf-pause-stage">
        <section class="wf-where">
          <div class="wf-where-hero">
            <canvas class="pc"></canvas>
            <div class="cap"><span class="wf-eyebrow">You are in</span><h1 class="area"></h1><p class="tag"></p></div>
            <span class="est"></span>
          </div>
          <div class="wf-where-body">
            <div class="wf-where-mapbox"><canvas class="loc"></canvas></div>
            <dl>
              <dt>Street</dt><dd class="street"></dd>
              <dt>Objective</dt><dd class="obj"></dd>
              <dt>Conditions</dt><dd class="cond"></dd>
            </dl>
          </div>
          <div class="wf-where-prog"></div>
        </section>
        <div class="wf-pause-panel"></div>
      </div>
    </div>
  </div>`);
  ui.root.append(el);
  const where = el.querySelector('.wf-where');
  const panelHost = el.querySelector('.wf-pause-panel');
  const canvas = el.querySelector('.wf-where-mapbox canvas');
  const hero = el.querySelector('.wf-where-hero canvas');
  const g = canvas.getContext('2d');
  const titleBtn = el.querySelector('[data-act="title"]');
  let open = false, confirmT = 0, panelScope = null;
  const scope = { root: el.querySelector('.wf-pause-menu'), onBack: () => ui.closePause(), onStart: () => ui.closePause() };

  function drawWhere() {
    const box = canvas.parentElement;
    const w = box.clientWidth || 360, h = box.clientHeight || 220;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const pl = ui.playerState();
    const data = ui.getMapData();
    const v = { cx: pl.x, cz: pl.z, scale: Math.max(0.55, w / 900), rot: 0, w, h, dpr };
    drawBase(g, data, v, PAL_CREAM, { districtLines: true, trail: true, route: ui.route, highlight: pl.districtPath, highlightColor: 'rgba(181,56,42,0.12)', minRoadPx: 1.3 });
    drawLabels(g, data, v, PAL_CREAM, { districtAlpha: 0.5, labelScale: 0.62, margin: 6 });
    const P = { x: 0, y: 0 };
    if (ui.objectiveTarget) {
      project(v, ui.objectiveTarget.x, ui.objectiveTarget.z, P);
      drawObjective(g, P.x, P.y, 10);
    }
    if (ui.waypoint) {
      project(v, ui.waypoint.x, ui.waypoint.z, P);
      drawWaypoint(g, P.x, P.y, 10);
    }
    project(v, pl.x, pl.z, P);
    g.beginPath();
    g.arc(P.x, P.y, 22, 0, Math.PI * 2);
    g.fillStyle = 'rgba(181,56,42,0.16)';
    g.fill();
    drawPlayerArrow(g, P.x, P.y, 11, -pl.heading, '#f3ead7', '#b5382a');
  }

  function fillCard() {
    const pl = ui.playerState();
    const info = AREA_INFO[pl.areaId] || {};
    setText(where.querySelector('.area'), pl.area || 'Boston');
    setText(where.querySelector('.tag'), info.tag || 'The Hub of the Universe');
    setText(where.querySelector('.street'), pl.street || '—');
    setText(where.querySelector('.obj'), ui.objectiveText || 'Free roam: explore the city at your own pace.');
    const c = fmtClock(ctx.sky?.hours ?? 12);
    const wx = ui.weatherState();
    setText(where.querySelector('.cond'), `${c.time} ${c.ampm} · ${wx.label} · ${wx.temp}`);
    // postcard hero for the current neighborhood
    const hb = hero.parentElement;
    const hw = hb.clientWidth || 520, hh = hb.clientHeight || 170;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const hrs = ctx.sky?.hours ?? 12;
    const card = postcard(sceneFor(pl.areaId, pl.districtId), Math.round(hw), Math.round(hh), dpr, hrs < 6.5 || hrs > 19.5 ? 'night' : undefined);
    hero.width = card.width;
    hero.height = card.height;
    hero.getContext('2d').drawImage(card, 0, 0);
    setText(where.querySelector('.est'), info.est ? `Est. ${info.est}` : '');
    // progress tiles
    const pr = ui.progress?.snapshot();
    if (pr) {
      const tile = (k, v, frac, extra = '') => `<div class="pg ${extra}"><span class="k">${k}</span><b class="v">${v}</b>${frac == null ? '' : `<i class="bar"><i style="width:${Math.round(frac * 100)}%"></i></i>`}</div>`;
      const third = pr.medallions && pr.medallions.total ? tile('Medallions', `${pr.medallions.done}<small>/${pr.medallions.total}</small>`, pr.medallions.done / pr.medallions.total) : tile('Neighborhoods', `${pr.districts.done}<small>/${pr.districts.total}</small>`, pr.districts.done / pr.districts.total);
      where.querySelector('.wf-where-prog').innerHTML =
        tile('Story', `${pr.missions.pct}<small>%</small>`, pr.missions.pct / 100, 'story') +
        tile('Landmarks', `${pr.landmarks.done}<small>/${pr.landmarks.total}</small>`, pr.landmarks.done / pr.landmarks.total) +
        third +
        tile('Cash', `<small>$</small>${fmtMoney(ui.getMoney())}`, null, 'cash');
    }
    const dev = ctx.input?.lastDevice;
    el.querySelector('.hint').innerHTML =
      dev === 'gamepad' ? '<span><kbd class="wf-key pad a">A</kbd> Select</span><span><kbd class="wf-key pad b">B</kbd> Resume</span>' : '<span><kbd class="wf-key">↑</kbd><kbd class="wf-key">↓</kbd> Select</span><span><kbd class="wf-key wide">Enter</kbd> Confirm</span><span><kbd class="wf-key wide">Esc</kbd> Resume</span>';
    drawWhere();
  }

  function showPanel(kind) {
    const panel = kind === 'settings' ? settingsPanel(ui, ctx) : controlsPanel(ui, ctx);
    panelHost.replaceChildren(panel);
    el.classList.add('panel-open');
    ui.nav.remember(scope);
    if (panelScope) ui.nav.pop(panelScope);
    panelScope = { root: panelHost, onBack: hidePanel, onTab: panel.cycleTab, onStart: () => ui.closePause() };
    ui.nav.push(panelScope);
    for (const b of el.querySelectorAll('[data-act]')) b.classList.toggle('on', b.dataset.act === kind);
  }
  function hidePanel() {
    el.classList.remove('panel-open');
    panelHost.replaceChildren();
    if (panelScope) ui.nav.pop(panelScope);
    panelScope = null;
    for (const b of el.querySelectorAll('[data-act]')) b.classList.remove('on');
    fillCard();
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'resume') ui.closePause(true);
    else if (act === 'map') ui.openMap(true);
    else if (act === 'settings' || act === 'controls') showPanel(act);
    else if (act === 'title') {
      if (performance.now() - confirmT < 3000) {
        ui.returnToTitle();
      } else {
        confirmT = performance.now();
        b.classList.add('confirm');
        b.querySelector('b').textContent = 'Press again to confirm';
        setTimeout(() => {
          b.classList.remove('confirm');
          b.querySelector('b').textContent = 'Return to title';
        }, 3000);
      }
    }
  });
  el.addEventListener('mouseover', (e) => {
    const b = e.target.closest('[data-nav]');
    if (b && document.activeElement !== b && !b.matches('input')) b.focus({ preventScroll: true });
  });

  return {
    el,
    get open() {
      return open;
    },
    show(panel) {
      open = true;
      el.hidden = false;
      el.classList.toggle('lite', (ctx.quality?.tier || 'high') === 'low');
      fillCard();
      requestAnimationFrame(() => el.classList.add('on'));
      if (ctx.params.has('capture')) el.classList.add('on');
      ui.nav.push(scope);
      if (panel === 'settings' || panel === 'controls') showPanel(panel);
    },
    hide() {
      open = false;
      if (panelScope) hidePanel();
      ui.nav.pop(scope);
      el.classList.remove('on');
      el.hidden = true;
      titleBtn.classList.remove('confirm');
    },
    refresh() {
      if (open && !panelScope) fillCard();
    },
    get panelOpen() {
      return !!panelScope;
    },
    hidePanel,
  };
}
