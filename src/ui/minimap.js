// Circular minimap that rotates with the camera. Vector-drawn every frame from cached Path2D
// geometry (see maprender.js) in the full map's cream language. Street name sits above it,
// health/stamina bars below.

import { drawBase, poiSprite, drawObjective, drawWaypoint, drawPlayerArrow, PAL_MINI, streetRuns, abbrStreet } from './maprender.js';
import { frag, setText, setStyle, toggleClass, clamp } from './util.js';
import { ICONS } from './brand.js';

// route polyline resampled so its label-avoid boxes have no gaps (cached per route array)
let _dRoute = null, _dStep = 0, _dOut = null;
function densify(pts, step) {
  if (pts === _dRoute && Math.abs(step - _dStep) < step * 0.25) return _dOut;
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  out.push(pts[pts.length - 1]);
  _dRoute = pts;
  _dStep = step;
  _dOut = out;
  return out;
}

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
  const widthOf = new Map();
  let lastNames = new Set();
  const cand = [];
  const boxes = [];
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

  /**
   * Up to three street names inside the disc, upright along their roads: the longest visible
   * straight runs win, with a bonus for names shown last frame so labels do not flicker.
   */
  let extraMarks = [], routePts = null;
  function streetInfo(st) {
    const abbr = abbrStreet(st.name);
    const bare = /^Mass /.test(abbr) ? abbr : abbr.replace(/ (St|Ave|Blvd|Dr|Rd|Sq)$/, '');
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of st.pts) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    return { abbr, bare, x0, x1, z0, z1 };
  }
  function drawStreetNames(data, R, inner) {
    const fs = Math.round(clamp(size * 0.064, 12, 14));
    g.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    const rr = inner * 0.93, rr2 = rr * rr;
    cand.length = 0;
    const width = (t) => {
      let w = widthOf.get(t);
      if (w == null) widthOf.set(t, (w = g.measureText(t).width + 8));
      return w;
    };
    // [perf] streets whose bounds miss the disc cannot place a label: skip them before any work
    // (this loop walked every street in the city each frame, with regex abbreviations per street)
    const reach = rr / view.scale;
    for (const st of data.streets) {
      if (st.cls === 'lane') continue;
      const mm = st._mm || (st._mm = streetInfo(st));
      const ox = Math.max(mm.x0 - view.cx, 0, view.cx - mm.x1), oz = Math.max(mm.z0 - view.cz, 0, view.cz - mm.z1);
      if (ox * ox + oz * oz > reach * reach) continue;
      const { abbr, bare } = mm;
      for (const run of streetRuns(st)) {
        if (run.len * view.scale < width(bare)) break; // runs are sorted longest first
        toScreen(run.a.x, run.a.z);
        const ax = P.x - R, ay = P.y - R;
        toScreen(run.b.x, run.b.z);
        const bx = P.x - R, by = P.y - R;
        // clip the run to the inner circle
        const dx = bx - ax, dy = by - ay;
        const A = dx * dx + dy * dy, B = 2 * (ax * dx + ay * dy), C = ax * ax + ay * ay - rr2;
        const disc = B * B - 4 * A * C;
        if (disc <= 0 || A < 1) continue;
        const L = Math.sqrt(A), sq = Math.sqrt(disc);
        const t0 = Math.max(0, (-B - sq) / (2 * A)), t1 = Math.min(1, (-B + sq) / (2 * A));
        if (t1 <= t0) continue;
        const ux = dx / L, uy = dy / L;
        const perp = Math.abs(ax * uy - ay * ux);
        let placed = null;
        for (const text of abbr === bare ? [abbr] : [abbr, bare]) {
          const tw = width(text);
          // a few slide positions along the run; placement takes the first one that is free
          const tms = [];
          if (perp < 18) {
            // the road runs past the arrow: slide along either side of it, longer side first
            const tp = Math.min(t1, Math.max(t0, -(ax * dx + ay * dy) / A));
            const l0 = (tp - t0) * L, l1 = (t1 - tp) * L;
            for (const side of l1 >= l0 ? [1, -1] : [-1, 1]) {
              const room = side > 0 ? l1 : l0;
              for (const clear of [13, 30, 48]) if (room >= clear + tw) tms.push(tp + (side * (clear + tw / 2)) / L);
            }
          } else {
            const span = (t1 - t0) * L;
            if (span >= tw + 4) {
              const mid = (t0 + t1) / 2, slack = (span - tw - 4) / 2 / L;
              tms.push(mid);
              if (slack > 0.002) tms.push(mid - slack * 0.7, mid + slack * 0.7);
            }
          }
          if (!tms.length) continue;
          placed = { text, tw, tms, vis: (t1 - t0) * L };
          break;
        }
        if (!placed) continue;
        const score = placed.vis + (lastNames.has(placed.text) ? 60 : 0) + (st.cls === 'highway' || st.cls === 'boulevard' ? 25 : st.cls === 'avenue' ? 12 : 0);
        cand.push({ text: placed.text, tw: placed.tw, pts: placed.tms.map((tm) => ({ x: ax + dx * tm + R, y: ay + dy * tm + R })), ang: Math.atan2(dy, dx), score });
        break;
      }
    }
    cand.sort((a, b) => b.score - a.score);
    boxes.length = 0;
    boxes.push({ x: R - 11, y: R - 11, w: 22, h: 22 });
    const ib = Math.round(clamp(size * 0.075, 11, 18)) / 2 + 2;
    for (const p of data.pois) {
      toScreen(p.x, p.z);
      boxes.push({ x: P.x - ib, y: P.y - ib, w: ib * 2, h: ib * 2 });
    }
    for (const mk of extraMarks) {
      toScreen(mk.x, mk.z);
      boxes.push({ x: P.x - ib - 2, y: P.y - ib - 2, w: ib * 2 + 4, h: ib * 2 + 4 });
    }
    if (routePts && routePts.length > 1) {
      for (let i = 0; i < routePts.length; i += 1) {
        toScreen(routePts[i].x, routePts[i].z);
        if (Math.abs(P.x - R) < R && Math.abs(P.y - R) < R) boxes.push({ x: P.x - 4, y: P.y - 4, w: 8, h: 8 });
      }
    }
    const shown = new Set();
    for (const c of cand) {
      if (shown.size >= 3) break;
      if (shown.has(c.text)) continue;
      let ang = c.ang;
      if (ang > Math.PI / 2) ang -= Math.PI;
      if (ang < -Math.PI / 2) ang += Math.PI;
      const bw = Math.abs(Math.cos(ang)) * c.tw + Math.abs(Math.sin(ang)) * fs;
      const bh = Math.abs(Math.sin(ang)) * c.tw + Math.abs(Math.cos(ang)) * fs;
      let x0 = 0, y0 = 0, at = null;
      for (const pt of c.pts) {
        x0 = pt.x - bw / 2;
        y0 = pt.y - bh / 2;
        let hit = false;
        for (const b of boxes) if (x0 < b.x + b.w && x0 + bw > b.x && y0 < b.y + b.h && y0 + bh > b.y) { hit = true; break; }
        if (!hit) { at = pt; break; }
      }
      if (!at) continue;
      boxes.push({ x: x0, y: y0, w: bw, h: bh });
      shown.add(c.text);
      g.save();
      g.translate(at.x, at.y);
      g.rotate(ang);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = 3.5;
      g.strokeStyle = 'rgba(250,245,232,0.95)';
      g.strokeText(c.text, 0, 0.5);
      g.fillStyle = '#3a3122';
      g.fillText(c.text, 0, 0.5);
      g.restore();
    }
    lastNames = shown;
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
      extraMarks = [...(s.markers || []), ...(s.objective ? [s.objective] : []), ...(s.waypoint ? [s.waypoint] : [])];
      routePts = s.route ? densify(s.route, 6 / view.scale) : null;
      drawStreetNames(data, R, inner);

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
