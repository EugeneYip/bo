// Circular minimap that rotates with the camera. Vector-drawn every frame from cached Path2D
// geometry (see maprender.js) in the full map's cream language. Street name sits above it,
// health/stamina bars below.

import { drawBase, poiSprite, drawObjective, drawWaypoint, drawPlayerArrow, PAL_MINI } from './maprender.js';
import { frag, setText, setStyle, toggleClass, clamp } from './util.js';
import { ICONS } from './brand.js';

export function createMinimap(ui, ctx, parent) {
  // street block locked above the disc, health / stamina meters as labeled bars below it
  const loc = frag(`<div class="wf-loc"><b></b><span></span></div>`);
  const el = frag(`<div class="wf-mini"><canvas class="wf-mini-canvas"></canvas></div>`);
  const meters = frag(`<div class="wf-meters">
    <div class="wf-meter hp" title="Health"><span class="ic">${ICONS.heart}</span><span class="bar"><i></i></span></div>
    <div class="wf-meter st" title="Stamina"><span class="ic">${ICONS.bolt}</span><span class="bar"><i></i></span></div>
  </div>`);
  parent.append(loc, el, meters);
  const canvas = el.querySelector('canvas');
  const g = canvas.getContext('2d');
  const hpBar = meters.querySelector('.hp i'), stBar = meters.querySelector('.st i');

  let size = 0, dpr = 1, range = 120;
  const view = { cx: 0, cz: 0, scale: 1, rot: 0, w: 0, h: 0, dpr: 1 };
  const P = { x: 0, y: 0 };

  function resize() {
    const s = el.clientWidth || 190;
    dpr = Math.min(2, devicePixelRatio || 1);
    if (s === size && view.dpr === dpr) return;
    size = s;
    canvas.width = Math.round(s * dpr);
    canvas.height = Math.round(s * dpr);
    view.w = view.h = s;
    view.dpr = dpr;
  }

  function toScreen(x, z) {
    const dx = (x - view.cx) * view.scale, dz = (z - view.cz) * view.scale;
    const c = Math.cos(view.rot), s = Math.sin(view.rot);
    P.x = size / 2 + dx * c - dz * s;
    P.y = size / 2 + dx * s + dz * c;
    return P;
  }

  /** Clamp a screen point to the map disc; returns true when clamped. */
  function clampToDisc(R) {
    const dx = P.x - size / 2, dy = P.y - size / 2;
    const d = Math.hypot(dx, dy);
    if (d <= R) return false;
    P.x = size / 2 + (dx / d) * R;
    P.y = size / 2 + (dy / d) * R;
    return true;
  }

  const mm = {
    el,
    loc,
    resize,
    setLocation(street, area) {
      setText(loc.querySelector('b'), street || '');
      setText(loc.querySelector('span'), area || '');
    },
    setBars(hp, st, driving) {
      setStyle(hpBar, 'transform', `scaleX(${clamp(hp, 0, 1).toFixed(3)})`);
      setStyle(stBar, 'transform', `scaleX(${clamp(st, 0, 1).toFixed(3)})`);
      toggleClass(meters, 'low-hp', hp < 0.3);
      toggleClass(meters, 'tired', st < 0.25);
      toggleClass(meters, 'driving', !!driving);
    },
    // distance lives in the objective panel only (one number, shown once)
    setDistance() {},
    draw(s, data) {
      if (!size) resize();
      if (!data || !size) return;
      const R = size / 2;
      const inner = R * 0.9;
      range += ((s.range || 120) - range) * Math.min(1, (s.dt || 0.016) * 3);
      view.cx = s.x;
      view.cz = s.z;
      view.rot = s.rotate ? s.yaw : 0;
      view.scale = inner / range;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.save();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.beginPath();
      g.arc(R, R, inner, 0, Math.PI * 2);
      g.clip();
      drawBase(g, data, view, PAL_MINI, { lots: true, trail: true, foam: true, route: s.route, minRoadPx: 2.6, highlight: null });
      // soft inner vignette for depth
      const vg = g.createRadialGradient(R, R, inner * 0.55, R, R, inner);
      vg.addColorStop(0, 'rgba(40,28,8,0)');
      vg.addColorStop(1, 'rgba(40,28,8,0.2)');
      g.fillStyle = vg;
      g.fillRect(0, 0, size, size);

      // POIs (upright icons)
      const icon = Math.round(clamp(size * 0.075, 11, 18));
      for (const p of data.pois) {
        if (p.pri < 2 && range > 260) continue;
        toScreen(p.x, p.z);
        const dx = P.x - R, dy = P.y - R;
        if (dx * dx + dy * dy > (inner - icon * 0.4) ** 2) continue;
        const spr = poiSprite(p, icon, dpr);
        const w = spr.width / dpr;
        g.drawImage(spr, P.x - w / 2, P.y - w / 2, w, w);
      }
      for (const m of s.markers || []) {
        toScreen(m.x, m.z);
        if (clampToDisc(inner - 8)) continue;
        const spr = poiSprite(m, icon, dpr);
        const w = spr.width / dpr;
        g.drawImage(spr, P.x - w / 2, P.y - w / 2, w, w);
      }
      g.restore();

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      // rim: one clean navy bezel with a hairline, no ticks
      g.lineWidth = Math.max(3, R * 0.05);
      g.strokeStyle = 'rgba(10,20,36,0.92)';
      g.beginPath();
      g.arc(R, R, inner + g.lineWidth / 2, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(243,234,215,0.55)';
      g.beginPath();
      g.arc(R, R, inner + Math.max(3, R * 0.05) + 0.5, 0, Math.PI * 2);
      g.stroke();

      // markers (clamped to rim when far away)
      const mk = Math.round(clamp(size * 0.055, 8, 13));
      if (s.waypoint) {
        toScreen(s.waypoint.x, s.waypoint.z);
        clampToDisc(inner - 4);
        drawWaypoint(g, P.x, P.y + mk * 0.6, mk);
      }
      if (s.objective) {
        toScreen(s.objective.x, s.objective.z);
        const clamped = clampToDisc(inner - 3);
        drawObjective(g, P.x, P.y, clamped ? mk * 0.9 : mk * 1.05);
      }

      // north marker on the rim
      const na = view.rot;
      const nr = inner;
      const nx = R + Math.sin(na) * nr, ny = R - Math.cos(na) * nr;
      g.beginPath();
      g.arc(nx, ny, Math.max(8.5, R * 0.09), 0, Math.PI * 2);
      g.fillStyle = '#0f1d33';
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = '#f3ead7';
      g.stroke();
      g.fillStyle = '#fbf6ea';
      g.font = `700 ${Math.max(11, Math.round(R * 0.12))}px "Barlow Condensed", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('N', nx, ny + 0.5);

      // player arrow (heading relative to map rotation)
      g.beginPath();
      g.arc(R, R, Math.round(clamp(size * 0.07, 10, 16)), 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,252,243,0.9)';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = 'rgba(217,168,69,0.95)';
      g.stroke();
      drawPlayerArrow(g, R, R, Math.round(clamp(size * 0.055, 8, 13)), view.rot - s.heading, '#16294a', '#060d18');
    },
  };
  return mm;
}
