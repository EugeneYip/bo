// Pause menu (Esc / P / Start): resume, map, settings, controls, return to title, plus a
// "You are in <neighborhood>" card with a live locator map, objective and conditions.

import { frag, setText, esc, fmtClock, fmtMoney, fmtDistance } from './util.js';
import { logoHTML, ICONS, skylineSVG } from './brand.js';
import { drawBase, drawLabels, drawObjective, drawWaypoint, drawPlayerArrow, project, PAL_CREAM } from './maprender.js';
import { settingsPanel, controlsPanel } from './panels.js';
import { AREA_INFO, MAP_CREDIT } from './data.js';
import { postcard, sceneFor } from './postcards.js';
import { renderStill, viewFor } from './stills.js';

export function createPause(ui, ctx) {
  const items = [
    ['resume', 'Resume', ICONS.play],
    ['map', 'City map', ICONS.map],
    ['settings', 'Settings', ICONS.gear],
    ['controls', 'Controls', ICONS.pad],
    ['title', 'Return to title', ICONS.home],
  ];
  const el = frag(`<div class="wf-pause" hidden>
    <div class="wf-pause-bg"></div>
    ${skylineSVG('wf-pause-sky')}
    <div class="wf-pause-wrap"><div class="wf-pause-row">
      <div class="wf-pause-col">
        <div class="wf-pause-top">${logoHTML('pz')}<span class="wf-paused-tag">Paused</span></div>
        <nav class="wf-pause-menu" aria-label="Pause menu">
          ${items.map(([id, l, ic]) => `<button type="button" data-nav data-act="${id}" class="wf-pi"><span class="ic">${ic}</span><b>${l}</b><i class="chev"></i></button>`).join('')}
        </nav>
        <div class="wf-pause-foot"><span class="hint"></span>${MAP_CREDIT ? `<p class="wf-credit">${esc(MAP_CREDIT).replace(/\(([^)]*)\)/g, '<span class="nw">($1)</span>')}</p>` : ''}</div>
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
              <dt>Cash</dt><dd class="cash"></dd>
            </dl>
          </div>
          <div class="wf-where-prog"></div>
        </section>
        <div class="wf-pause-panel"></div>
      </div>
    </div></div>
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
    let cx = pl.x, cz = pl.z, scale = Math.max(0.4, w / 600);
    const ot = ui.objectiveTarget;
    if (ot) {
      const d = Math.hypot(ot.x - pl.x, ot.z - pl.z);
      if (d < 420) {
        cx = (pl.x + ot.x) / 2;
        cz = (pl.z + ot.z) / 2;
        scale = Math.min(scale, Math.max(0.42, (Math.min(w, h) * 0.7) / Math.max(1, d)));
      }
    }
    const v = { cx, cz, scale, rot: 0, w, h, dpr };
    drawBase(g, data, v, PAL_CREAM, { lots: true, buildings: true, hatch: true, trail: true, route: ui.route, highlight: pl.districtPath, highlightColor: 'rgba(181,56,42,0.06)', minRoadPx: 1.6 });
    const Pp = { x: 0, y: 0 };
    project(v, pl.x, pl.z, Pp);
    const res = [{ x: Pp.x - 20, y: Pp.y - 20, w: 40, h: 40 }];
    drawLabels(g, data, v, PAL_CREAM, { districts: false, labelScale: 0.9, margin: 8, exclude: res, avoidLines: ui.route?.length > 1 ? [ui.route] : [] });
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
    g.save();
    g.shadowColor = 'rgba(20,10,0,0.45)';
    g.shadowBlur = 6;
    g.beginPath();
    g.arc(P.x, P.y, 14, 0, Math.PI * 2);
    g.fillStyle = 'rgba(251,246,234,0.97)';
    g.fill();
    g.restore();
    g.lineWidth = 2.5;
    g.strokeStyle = '#d9a845';
    g.stroke();
    drawPlayerArrow(g, P.x, P.y, 10, -pl.heading, '#16294a', '#060d18');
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
    const still = renderStill(ctx, viewFor(pl.areaId, pl.districtId, pl.x, pl.z), Math.round(hw), Math.round(hh));
    const card = still || postcard(sceneFor(pl.areaId, pl.districtId), Math.round(hw), Math.round(hh), dpr, hrs < 6.5 || hrs > 19.5 ? 'night' : undefined);
    hero.width = card.width;
    hero.height = card.height;
    hero.getContext('2d').drawImage(card, 0, 0);
    hero.parentElement.classList.toggle('live', !!still);
    setText(where.querySelector('.cash'), `$${fmtMoney(ui.getMoney())}`);
    setText(where.querySelector('.est'), info.est || '');
    // progress tiles
    const pr = ui.progress?.snapshot();
    if (pr) {
      const units = ui.settings.get('units');
      const seg = (done, total) => {
        const n = total <= 20 ? Math.max(1, total) : 10;
        const on = total ? Math.round((done / total) * n) : 0;
        return `<i class="segs" style="--n:${n}">${Array.from({ length: n }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('')}</i>`;
      };
      const TILE_IC = { Story: ICONS.flag, Landmarks: ICONS.pin, Medallions: ICONS.trophy, Neighborhoods: ICONS.map };
      const tile = (k, done, total, sub, extra = '') =>
        `<div class="pg ${extra}"><span class="k"><span class="ic">${TILE_IC[k] || ''}</span>${k}</span><b class="v">${done}<small> / ${total}</small></b>${seg(done, total)}<span class="sub">${esc(sub)}</span></div>`;
      const cat = ctx.missions?.catalog || [];
      const next = cat.find((m) => m.status === 'active' || m.status === 'available') || cat[0];
      // nearest landmark not yet visited
      let near = null, nd = Infinity;
      for (const p of ui.getMapData()?.pois || []) {
        if (p.type !== 'landmark' || ui.progress.hasLandmark?.(p.id)) continue;
        const d = Math.hypot(p.x - pl.x, p.z - pl.z);
        if (d < nd) {
          nd = d;
          near = p;
        }
      }
      const med = pr.medallions && pr.medallions.total ? pr.medallions : null;
      where.querySelector('.wf-where-prog').innerHTML =
        tile('Story', pr.missions.done, pr.missions.total, next ? `Next: ${next.title}` : 'Chapter 1', 'story') +
        tile('Landmarks', pr.landmarks.done, pr.landmarks.total, near ? `${near.name} · ${fmtDistance(nd, units)}` : 'All visited') +
        (med ? tile('Medallions', med.done, med.total, 'Hidden all over town') : '') +
        tile('Neighborhoods', pr.districts.done, pr.districts.total, pl.area ? `Now: ${pl.area}` : 'Explore the city');
    }
    const dev = ctx.input?.lastDevice;
    el.querySelector('.hint').innerHTML =
      dev === 'gamepad' ? '<span><kbd class="wf-key pad a">A</kbd> Select</span><span><kbd class="wf-key pad b">B</kbd> Resume</span>' : '<span><kbd class="wf-key">↑</kbd><kbd class="wf-key">↓</kbd> Select</span><span><kbd class="wf-key wide">Esc</kbd> Resume</span>';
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
