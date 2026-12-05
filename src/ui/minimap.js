// Circular minimap that rotates with the camera. Vector-drawn every frame from cached Path2D
// geometry (see maprender.js); health/stamina arcs hug its lower rim.

import { drawBase, poiSprite, drawObjective, drawWaypoint, drawPlayerArrow, PAL_NAVY } from './maprender.js';
import { frag, setText, setStyle, toggleClass, fmtDistance, clamp } from './util.js';
import { ICONS } from './brand.js';

const ARC_HEALTH = 'M83.33 194.54 A96 96 0 0 1 4.93 113.36';
const ARC_STAMINA = 'M116.67 194.54 A96 96 0 0 0 195.07 113.36';

export function createMinimap(ui, ctx, parent) {
  const el = frag(`<div class="wf-mini">
    <canvas class="wf-mini-canvas"></canvas>
    <svg class="wf-mini-arcs" viewBox="0 0 200 200" aria-hidden="true">
      <path class="trk" d="${ARC_HEALTH}" pathLength="100"/>
      <path class="trk" d="${ARC_STAMINA}" pathLength="100"/>
      <path class="hp" d="${ARC_HEALTH}" pathLength="100" stroke-dasharray="100 100"/>
      <path class="st" d="${ARC_STAMINA}" pathLength="100" stroke-dasharray="100 100"/>
    </svg>
    <span class="wf-mini-ico hp">${ICONS.heart}</span>
    <span class="wf-mini-ico st">${ICONS.bolt}</span>
    <div class="wf-mini-dist"><i></i><span></span></div>
  </div>`);
  const loc = frag(`<div class="wf-loc"><b></b><span></span></div>`);
  parent.append(el, loc);
  const canvas = el.querySelector('canvas');
  const g = canvas.getContext('2d');
  const hpArc = el.querySelector('path.hp'), stArc = el.querySelector('path.st');
  const distEl = el.querySelector('.wf-mini-dist'), distTxt = distEl.querySelector('span'), distDot = distEl.querySelector('i');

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
    setBars(hp, st) {
      setStyle(hpArc, 'strokeDasharray', `${(clamp(hp, 0, 1) * 100).toFixed(1)} 100`);
      setStyle(stArc, 'strokeDasharray', `${(clamp(st, 0, 1) * 100).toFixed(1)} 100`);
      toggleClass(el, 'low-hp', hp < 0.3);
      toggleClass(el, 'tired', st < 0.25);
    },
    setDistance(text, kind) {
      toggleClass(distEl, 'on', !!text);
      if (text) setText(distTxt, text);
      toggleClass(distDot, 'wp', kind === 'waypoint');
    },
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
      drawBase(g, data, view, PAL_NAVY, { lots: true, trail: true, route: s.route, minRoadPx: 2.2, highlight: null });
      // soft inner vignette for depth
      const vg = g.createRadialGradient(R, R, inner * 0.55, R, R, inner);
      vg.addColorStop(0, 'rgba(6,13,24,0)');
      vg.addColorStop(1, 'rgba(6,13,24,0.55)');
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
      // rim
      g.lineWidth = R * 0.075;
      g.strokeStyle = 'rgba(10,20,36,0.92)';
      g.beginPath();
      g.arc(R, R, inner + g.lineWidth / 2, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 1.25;
      g.strokeStyle = 'rgba(217,168,69,0.85)';
      g.beginPath();
      g.arc(R, R, inner + 0.6, 0, Math.PI * 2);
      g.stroke();
      // tick marks every 30°, rotating with the map
      g.strokeStyle = 'rgba(243,234,215,0.35)';
      g.lineWidth = 1;
      for (let i = 0; i < 12; i++) {
        const a = view.rot + (i * Math.PI) / 6;
        const r0 = inner + R * 0.025, r1 = inner + R * (i % 3 === 0 ? 0.06 : 0.045);
        g.beginPath();
        g.moveTo(R + Math.sin(a) * r0, R - Math.cos(a) * r0);
        g.lineTo(R + Math.sin(a) * r1, R - Math.cos(a) * r1);
        g.stroke();
      }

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
      g.arc(nx, ny, R * 0.085, 0, Math.PI * 2);
      g.fillStyle = '#b5382a';
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = '#f3ead7';
      g.stroke();
      g.fillStyle = '#fbf6ea';
      g.font = `700 ${Math.round(R * 0.1)}px "Barlow Condensed", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('N', nx, ny + 0.5);

      // player arrow (heading relative to map rotation)
      drawPlayerArrow(g, R, R, Math.round(clamp(size * 0.055, 8, 13)), view.rot - s.heading, '#f3ead7', '#0a1424');
    },
  };
  return mm;
}
