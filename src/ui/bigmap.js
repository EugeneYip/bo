// Full-screen city map (M): a pannable, zoomable cream "atlas" of the whole city with
// neighborhood labels, streets, parks, water, landmarks, subway, the Freedom Trail, a legend
// with layer toggles, waypoint placement and the player arrow. Redraws only when dirty.

import { WORLD_BOUNDS } from '../world/mapdata.js';
import { buildMapData, drawBase, drawLabels, poiSprite, drawObjective, drawWaypoint, drawPlayerArrow, project, unproject, PAL_CREAM } from './maprender.js';
import { frag, setText, clamp, fmtDistance, fmtClock, fmtMoney, esc } from './util.js';
import { ICONS, key } from './brand.js';

const LAYERS = [
  ['you', 'You', 'you'],
  ['waypoint', 'Waypoint', 'waypoint'],
  ['objective', 'Objective', 'objective'],
  ['tstation', 'Subway stations', 'tstation'],
  ['landmark', 'Landmarks', 'landmark'],
  ['services', 'Hospital · Police', 'hospital'],
  ['trail', 'Freedom Trail', 'trail'],
  ['transit', 'Subway lines', 'transit'],
  ['districts', 'Neighborhoods', 'districts'],
];

export function createBigMap(ui, ctx) {
  const el = frag(`<div class="wf-map" hidden>
    <canvas class="wf-map-canvas"></canvas>
    <div class="wf-map-grain"></div>
    <div class="wf-map-frame"></div>
    <div class="wf-map-you"><i></i></div>
    <header class="wf-map-head">
      <div class="ttl"><span class="wf-eyebrow">City map</span><h1>Boston</h1><span class="sub"></span></div>
      <div class="stat"><span class="clock"></span><span class="money"><i>$</i><b></b></span><button type="button" class="wf-iconbtn x" aria-label="Close map">${ICONS.close}</button></div>
    </header>
    <aside class="wf-map-legend"><div class="lh"><b>Legend</b><small>Click to show or hide</small></div><ul></ul></aside>
    <div class="wf-map-zoom">
      <button type="button" class="wf-iconbtn" data-z="1" aria-label="Zoom in">${ICONS.plus}</button>
      <button type="button" class="wf-iconbtn" data-z="-1" aria-label="Zoom out">${ICONS.minus}</button>
      <button type="button" class="wf-iconbtn" data-z="0" aria-label="Center on me">${ICONS.target}</button>
    </div>
    <div class="wf-map-compass" aria-hidden="true"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="27" fill="none" stroke="currentColor" stroke-opacity=".35"/><circle cx="30" cy="30" r="21" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-dasharray="2 3"/><path d="M30 6 L36 30 L30 27 L24 30 Z" fill="#b5382a"/><path d="M30 54 L24 30 L30 33 L36 30 Z" fill="currentColor" fill-opacity=".55"/><text x="30" y="5" text-anchor="middle" dominant-baseline="hanging" font-size="0">N</text></svg><b>N</b></div>
    <div class="wf-map-scale"><i></i><span></span></div>
    <div class="wf-map-cross"></div>
    <footer class="wf-map-keys">
      <span>${key('W')}${key('A')}${key('S')}${key('D')}<em>Pan · drag</em></span>
      <span>${key('Q')}${key('E')}<em>Zoom · wheel</em></span>
      <span>${key('Click', 'wide')}<em>Set waypoint</em></span>
      <span>${key('C')}<em>Center on me</em></span>
      <span>${key('Esc', 'wide')}<em>Close</em></span>
    </footer>
    <div class="wf-map-tip"></div>
  </div>`);
  ui.root.append(el);
  const canvas = el.querySelector('canvas');
  const g = canvas.getContext('2d');
  const you = el.querySelector('.wf-map-you');
  const tip = el.querySelector('.wf-map-tip');
  const legend = el.querySelector('.wf-map-legend ul');
  const scaleBar = el.querySelector('.wf-map-scale');

  const layers = { you: true, waypoint: true, objective: true, tstation: true, landmark: true, services: true, trail: true, transit: true, districts: true };
  const view = { cx: 0, cz: 0, scale: 0.8, rot: 0, w: 1, h: 1, dpr: 1 };
  let data = null, dirty = true, raf = 0, open = false, hits = [];
  const keys = new Set();
  let drag = null;
  const P = { x: 0, y: 0 }, W = { x: 0, z: 0 };

  // paper grain (generated once)
  {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const gg = c.getContext('2d');
    const img = gg.createImageData(160, 160);
    let seed = 1234567;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = 200 + ((seed >> 8) % 56);
      img.data[i] = v;
      img.data[i + 1] = v - 4;
      img.data[i + 2] = v - 14;
      img.data[i + 3] = 255;
    }
    gg.putImageData(img, 0, 0);
    el.querySelector('.wf-map-grain').style.backgroundImage = `url(${c.toDataURL()})`;
  }

  function renderLegend() {
    const counts = { tstation: 0, landmark: 0, services: 0 };
    for (const p of data?.pois || []) {
      if (p.type === 'tstation') counts.tstation++;
      else if (p.type === 'landmark') counts.landmark++;
      else counts.services++;
    }
    legend.innerHTML = LAYERS.map(
      ([id, label, sw]) => `<li><button type="button" data-layer="${id}" class="${layers[id] ? 'on' : ''}"><span class="sw sw-${sw}"></span><span class="l">${label}</span>${counts[id] != null ? `<span class="c">${counts[id]}</span>` : ''}</button></li>`,
    ).join('');
    // swatches for icon layers use the real sprites
    for (const [id, , sw] of LAYERS) {
      const span = legend.querySelector(`.sw-${sw}`);
      const sample = { tstation: { type: 'tstation', lines: ['red', 'green'] }, landmark: { type: 'landmark', glyph: 'dome' }, hospital: { type: 'hospital' } }[sw];
      if (sample && span) {
        const spr = poiSprite(sample, 16, 2);
        const img = new Image();
        img.src = spr.toDataURL();
        img.alt = '';
        span.append(img);
      }
    }
  }

  function resize() {
    const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
    view.dpr = Math.min(2, devicePixelRatio || 1);
    view.w = w;
    view.h = h;
    canvas.width = Math.round(w * view.dpr);
    canvas.height = Math.round(h * view.dpr);
    dirty = true;
  }

  const minScale = () => Math.min(view.w / (WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX), view.h / (WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ)) * 0.92;
  function clampView() {
    view.scale = clamp(view.scale, minScale(), 6);
    view.cx = clamp(view.cx, WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX);
    view.cz = clamp(view.cz, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ);
  }
  function zoomAt(f, sx = view.w / 2, sy = view.h / 2) {
    unproject(view, sx, sy, W);
    const wx = W.x, wz = W.z;
    view.scale *= f;
    clampView();
    // keep the world point under the cursor fixed
    view.cx = wx - (sx - view.w / 2) / view.scale;
    view.cz = wz - (sy - view.h / 2) / view.scale;
    clampView();
    dirty = true;
  }

  function draw() {
    if (!data) data = ui.getMapData();
    const pl = ui.playerState();
    const opt = {
      lots: true, districtLines: layers.districts, transit: layers.transit, trail: layers.trail, waterHatch: true,
      route: ui.route, minRoadPx: 1.4,
      highlight: pl.districtPath, highlightColor: 'rgba(181,56,42,0.07)',
    };
    drawBase(g, data, view, PAL_CREAM, opt);
    drawLabels(g, data, view, PAL_CREAM, { districts: layers.districts, waterLabel: 'rgba(243,234,215,0.7)' });

    // icons
    hits = [];
    const s = view.scale;
    const icon = Math.round(clamp(12 + s * 5, 14, 24));
    for (const p of data.pois) {
      const lay = p.type === 'tstation' ? 'tstation' : p.type === 'landmark' ? 'landmark' : 'services';
      if (!layers[lay]) continue;
      project(view, p.x, p.z, P);
      if (P.x < -20 || P.y < -20 || P.x > view.w + 20 || P.y > view.h + 20) continue;
      const spr = poiSprite(p, icon, view.dpr);
      const w = spr.width / view.dpr;
      g.drawImage(spr, P.x - w / 2, P.y - w / 2, w, w);
      hits.push({ x: P.x, y: P.y, r: w / 2 + 3, p });
      if ((p.type === 'landmark' && s > 1.15) || (p.type === 'tstation' && s > 1.9)) {
        g.font = `700 ${Math.round(clamp(9 + s, 10, 13))}px Inter, system-ui, sans-serif`;
        g.textBaseline = 'middle';
        g.lineJoin = 'round';
        g.strokeStyle = 'rgba(251,246,234,0.92)';
        g.lineWidth = 3;
        g.strokeText(p.name, P.x + w / 2 + 3, P.y);
        g.fillStyle = p.type === 'landmark' ? '#6b4a12' : '#14233a';
        g.fillText(p.name, P.x + w / 2 + 3, P.y);
      }
    }
    for (const m of ui.markers.values()) {
      project(view, m.x, m.z, P);
      const spr = poiSprite(m, icon, view.dpr);
      const w = spr.width / view.dpr;
      g.drawImage(spr, P.x - w / 2, P.y - w / 2, w, w);
      hits.push({ x: P.x, y: P.y, r: w / 2 + 3, p: m });
    }
    if (layers.objective && ui.objectiveTarget) {
      project(view, ui.objectiveTarget.x, ui.objectiveTarget.z, P);
      drawObjective(g, P.x, P.y, 12);
      hits.push({ x: P.x, y: P.y, r: 14, p: { name: ui.objectiveText || 'Objective', type: 'objective' } });
    }
    if (layers.waypoint && ui.waypoint) {
      project(view, ui.waypoint.x, ui.waypoint.z, P);
      drawWaypoint(g, P.x, P.y, 12);
      hits.push({ x: P.x, y: P.y - 16, r: 14, p: { name: `Waypoint · ${fmtDistance(Math.hypot(ui.waypoint.x - pl.x, ui.waypoint.z - pl.z), ui.settings.get('units'))}`, type: 'waypoint' } });
    }
    // player
    project(view, pl.x, pl.z, P);
    if (layers.you) drawPlayerArrow(g, P.x, P.y, 11, -pl.heading, '#f3ead7', '#b5382a');
    you.style.transform = `translate3d(${P.x.toFixed(1)}px, ${P.y.toFixed(1)}px, 0)`;
    you.style.display = layers.you ? '' : 'none';

    // scale bar
    const units = ui.settings.get('units');
    const target = 130 / s; // meters for ~130 px
    const steps = units === 'metric' ? [50, 100, 200, 250, 500, 1000, 2000] : [100, 200, 250, 500, 1000, 1320, 2640, 5280].map((f) => f / 3.28084);
    let best = steps[0];
    for (const st of steps) if (st <= target) best = st;
    scaleBar.querySelector('i').style.width = `${(best * s).toFixed(1)}px`;
    setText(scaleBar.querySelector('span'), units === 'metric' ? (best >= 1000 ? `${best / 1000} km` : `${best} m`) : best * 3.28084 >= 1300 ? `${+(best / 1609.344).toFixed(2)} mi` : `${Math.round(best * 3.28084).toLocaleString('en-US')} ft`);
    dirty = false;
  }

  function loop() {
    raf = 0;
    if (!open) return;
    // continuous keyboard / gamepad pan & zoom
    const pan = 520 / view.scale / 60;
    let dx = 0, dz = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) dz -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) dz += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;
    let zf = 1;
    if (keys.has('KeyE') || keys.has('Equal') || keys.has('NumpadAdd')) zf *= 1.03;
    if (keys.has('KeyQ') || keys.has('Minus') || keys.has('NumpadSubtract')) zf /= 1.03;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      const dzf = (v) => (Math.abs(v) < 0.18 ? 0 : v);
      dx += dzf(pad.axes[0] || 0);
      dz += dzf(pad.axes[1] || 0);
      const zoom = (pad.buttons[7]?.value || 0) - (pad.buttons[6]?.value || 0) - dzf(pad.axes[3] || 0);
      if (zoom) zf *= 1 + zoom * 0.03;
      if (pad.buttons[0]?.pressed && !loop._a) toggleWaypointAt(view.w / 2, view.h / 2);
      loop._a = pad.buttons[0]?.pressed;
      const back = pad.buttons[1]?.pressed || pad.buttons[8]?.pressed || pad.buttons[9]?.pressed;
      if (back && loop._b === false) {
        loop._b = true;
        ui.closeMap();
        return;
      }
      loop._b = !!back;
      if (Math.abs(pad.axes[0]) > 0.2 || Math.abs(pad.axes[1]) > 0.2) el.classList.add('pad');
    }
    if (dx || dz) {
      view.cx += dx * pan;
      view.cz += dz * pan;
      clampView();
      dirty = true;
    }
    if (zf !== 1) zoomAt(zf);
    if (dirty) draw();
    raf = requestAnimationFrame(loop);
  }

  function toggleWaypointAt(sx, sy) {
    if (ui.waypoint) {
      project(view, ui.waypoint.x, ui.waypoint.z, P);
      if (Math.hypot(P.x - sx, P.y - 6 - sy) < 18) {
        ui.setWaypoint(null);
        dirty = true;
        return;
      }
    }
    unproject(view, sx, sy, W);
    ui.setWaypoint({ x: W.x, z: W.z });
    dirty = true;
  }

  // --- input ---
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: view.cx, cz: view.cz, moved: 0 };
    el.classList.remove('pad');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      view.cx = drag.cx - dx / view.scale;
      view.cz = drag.cz - dy / view.scale;
      clampView();
      dirty = true;
      tip.classList.remove('on');
      return;
    }
    // hover tooltip
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 1e9;
    for (const h of hits) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < h.r && d < bd) {
        bd = d;
        best = h;
      }
    }
    if (best) {
      const kind = { tstation: 'Subway station', landmark: 'Landmark', hospital: 'Hospital', police: 'Police', objective: 'Objective', waypoint: 'Waypoint' }[best.p.type] || '';
      tip.innerHTML = `<small>${esc(kind)}</small><b>${esc(best.p.full || best.p.name)}</b>`;
      tip.style.transform = `translate3d(${(best.x + 16).toFixed(0)}px, ${(best.y - 18).toFixed(0)}px, 0)`;
      tip.classList.add('on');
      canvas.style.cursor = 'pointer';
    } else {
      tip.classList.remove('on');
      canvas.style.cursor = '';
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.moved < 5) {
      const r = canvas.getBoundingClientRect();
      toggleWaypointAt(e.clientX - r.left, e.clientY - r.top);
    }
    drag = null;
  });
  canvas.addEventListener('pointercancel', () => (drag = null));
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    zoomAt(Math.pow(1.0018, -e.deltaY), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  el.querySelector('.wf-map-zoom').addEventListener('click', (e) => {
    const b = e.target.closest('[data-z]');
    if (!b) return;
    const z = +b.dataset.z;
    if (z === 0) center();
    else zoomAt(z > 0 ? 1.5 : 1 / 1.5);
  });
  el.querySelector('.x').addEventListener('click', () => ui.closeMap());
  legend.addEventListener('click', (e) => {
    const b = e.target.closest('[data-layer]');
    if (!b) return;
    layers[b.dataset.layer] = !layers[b.dataset.layer];
    b.classList.toggle('on', layers[b.dataset.layer]);
    dirty = true;
  });

  function center() {
    const pl = ui.playerState();
    view.cx = pl.x;
    view.cz = pl.z;
    clampView();
    dirty = true;
  }

  const map = {
    el,
    get open() {
      return open;
    },
    show() {
      if (open) return;
      open = true;
      el.hidden = false;
      data = ui.getMapData();
      if (!legend.children.length) renderLegend();
      resize();
      if (!map._placed) {
        view.scale = clamp(Math.min(view.w, view.h * 1.6) / 1700, minScale(), 6);
        map._placed = true;
      }
      center();
      const pl = ui.playerState();
      setText(el.querySelector('.sub'), [pl.street, pl.area].filter(Boolean).join(' · '));
      const c = fmtClock(ctx.sky?.hours ?? 12);
      setText(el.querySelector('.clock'), `${c.time} ${c.ampm}`);
      setText(el.querySelector('.money b'), fmtMoney(ui.getMoney()));
      draw();
      requestAnimationFrame(() => el.classList.add('on'));
      if (ctx.params.has('capture')) el.classList.add('on');
      loop._b = true; // ignore the button that opened the map until released
      if (!raf) raf = requestAnimationFrame(loop);
    },
    hide() {
      open = false;
      el.classList.remove('on');
      keys.clear();
      tip.classList.remove('on');
      el.hidden = true;
    },
    onKey(e, down) {
      if (!open) return false;
      if (down) {
        if (e.code === 'KeyC') center();
        else if (e.code === 'Delete') {
          ui.setWaypoint(null);
          dirty = true;
        } else if (e.code === 'Escape' || e.code === 'KeyM') {
          ui.closeMap();
          return true;
        }
        keys.add(e.code);
      } else keys.delete(e.code);
      return true;
    },
    /** called from the HUD loop: keep the player marker live if the sim runs underneath */
    tick() {
      if (open) draw();
    },
    resize,
    redraw() {
      dirty = true;
    },
  };
  return map;
}
