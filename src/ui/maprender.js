// Shared vector cartography for the minimap, the full-screen map and the pause card.
// City geometry is turned into Path2D objects once (world coordinates); every draw is then a
// handful of fill/stroke calls under a canvas transform, so redraws cost well under a millisecond.

import { ROADS, ROAD_TYPES, DISTRICTS, PARKS, WATER, LANDMARKS, POIS } from '../world/mapdata.js';
import { FREEDOM_TRAIL, TRANSIT_LINES, LANDMARK_GLYPH, LANDMARK_SHORT } from './data.js';
import { polyCentroid } from './util.js';

// --- palettes --------------------------------------------------------------------
export const PAL_NAVY = {
  bg: '#142236', lot: '#1d2d44', lotEdge: null, park: '#23432f', plaza: '#24344b', water: '#0a2340', shore: '#2c557d',
  roadCase: '#0a121d', lane: '#8d8879', street: '#c9c1ad', avenue: '#e8dcbc', avenueCase: '#0a121d', boulevard: '#e8dcbc',
  median: '#2c5638', highway: '#d9a441', highwayCase: '#4a2e10', bridge: '#d9cfb6', trail: '#c8412f', trailMortar: 'rgba(20,34,54,0.8)', route: '#f0c766', routeCase: '#3a2a07',
  district: 'rgba(243,234,215,0.10)', label: '#f3ead7',
};

export const PAL_CREAM = {
  bg: '#ece2cb', lot: '#ded0b0', lotEdge: '#cfbe99', park: '#b2c38c', parkEdge: '#93a86c', plaza: '#dccdaf', water: '#1c3858', shore: '#3a6189',
  roadCase: '#b3a07c', lane: '#f6efe0', street: '#fffcf3', avenue: '#fbe6ae', avenueCase: '#c09a5a', boulevard: '#fbe6ae',
  median: '#9fb57a', highway: '#e7b24a', highwayCase: '#8e3526', bridge: '#fff3d6', trail: '#b5382a', route: '#c8412f', routeCase: '#fffaf0',
  district: 'rgba(15,29,51,0.18)', label: '#14233a',
};

const CLASS_ORDER = ['lane', 'street', 'avenue', 'boulevard', 'highway', 'bridge'];

const WATER_LABELS = [
  { name: 'CHARLES RIVER', x: -980, z: -415, rot: -0.02, min: 0, size: 1 },
  { name: 'CHARLES RIVER', x: 200, z: -700, rot: 0.03, min: 0.7, size: 0.85 },
  { name: 'BOSTON HARBOR', x: 1240, z: -150, rot: -Math.PI / 2, min: 0, size: 1.1 },
  { name: 'FORT POINT CHANNEL', x: 913, z: 330, rot: -Math.PI / 2, min: 1.1, size: 0.62 },
];

// --- data -------------------------------------------------------------------------

export function buildMapData(ctx) {
  const world = ctx.world || {};
  const data = {
    roads: [], // {cls, width, median, path}
    water: new Path2D(),
    parks: new Path2D(),
    plazas: new Path2D(),
    lots: null,
    districts: [],
    parkList: [],
    trail: polyPath(FREEDOM_TRAIL),
    transit: TRANSIT_LINES.map((l) => ({ ...l, path: polyPath(l.pts) })),
    pois: [],
    streets: [],
    waterLabels: WATER_LABELS,
  };

  // Roads: prefer the layout agent's graph edges, fall back to mapdata polylines.
  const edges = world.roadGraph?.edges?.length ? world.roadGraph.edges : null;
  const groups = new Map();
  const add = (cls, width, median, pts) => {
    const key = `${cls}|${width}|${median || 0}`;
    let gr = groups.get(key);
    if (!gr) groups.set(key, (gr = { cls, width, median: median || 0, path: new Path2D() }));
    addLine(gr.path, pts);
  };
  if (edges) {
    for (const e of edges) {
      if (!e.pts || e.pts.length < 2) continue;
      const t = ROAD_TYPES[e.type] || ROAD_TYPES.street;
      const cls = e.bridge ? 'bridge' : ROAD_TYPES[e.type] ? e.type : 'street';
      add(cls, e.width || t.width, t.median, e.pts);
    }
  } else {
    for (const r of ROADS) {
      const t = ROAD_TYPES[r.type];
      add(r.bridge ? 'bridge' : r.type, t.width, t.median, r.pts);
    }
  }
  data.roads = [...groups.values()].sort((a, b) => CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls));

  // Street labels always come from the named polylines.
  for (const r of ROADS) {
    if (r.name.length > 26) continue;
    data.streets.push({ name: r.name.replace(/ (Cambridge|Charlestown|Seaport|South)$/, ''), pts: r.pts, cls: r.type });
  }

  for (const w of WATER) addSmoothPoly(data.water, w.poly);
  for (const p of PARKS) {
    if (p.kind === 'plaza') addPoly(data.plazas, p.poly);
    else addSmoothPoly(data.parks, p.poly, 0.12);
    const c = polyCentroid(p.poly);
    data.parkList.push({ id: p.id, name: p.name, kind: p.kind, poly: p.poly, x: c.x, z: c.z, path: polyPath(p.poly, true) });
  }
  for (const d of DISTRICTS) {
    const c = polyCentroid(d.poly);
    data.districts.push({ id: d.id, name: d.name, poly: d.poly, x: c.x, z: c.z, path: polyPath(d.poly, true) });
  }

  if (world.lots?.length) {
    data.lots = new Path2D();
    for (const l of world.lots) if (l.poly?.length > 2) addPoly(data.lots, l.poly);
  }

  // Points of interest
  for (const p of POIS) {
    if (p.kind === 'tstation') data.pois.push({ type: 'tstation', name: `${p.name} Station`, x: p.pos.x, z: p.pos.z, lines: p.line || [], pri: 2 });
    else data.pois.push({ type: p.kind, name: p.name, x: p.pos.x, z: p.pos.z, pri: 1 });
  }
  for (const l of LANDMARKS) {
    data.pois.push({ type: 'landmark', id: l.id, glyph: LANDMARK_GLYPH[l.id] || 'star', name: LANDMARK_SHORT[l.id] || l.name, full: l.name, x: l.pos.x, z: l.pos.z, pri: 3 });
  }
  return data;
}

function addLine(path, pts) {
  path.moveTo(pts[0].x, pts[0].z);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].z);
}
function addPoly(path, poly) {
  path.moveTo(poly[0].x, poly[0].z);
  for (let i = 1; i < poly.length; i++) path.lineTo(poly[i].x, poly[i].z);
  path.closePath();
}
/** Closed polygon with rounded corners. Small shapes (ponds) become fully curved; large
 *  ones (coastline, piers) only get their corners eased so straight edges stay straight. */
function addSmoothPoly(path, poly, amount) {
  const n = poly.length;
  if (n < 3) return;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const small = Math.max(maxX - minX, maxZ - minZ) < 320;
  const k = amount ?? (small ? 0.5 : 0.22); // fraction of each edge used by a corner
  const cap = small ? 1e9 : 26; // meters
  const pt = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const cut = (a, b) => Math.min(k, cap / Math.max(1e-3, Math.hypot(b.x - a.x, b.z - a.z)));
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n], cur = poly[i], next = poly[(i + 1) % n];
    const a = pt(cur, prev, cut(cur, prev)), b = pt(cur, next, cut(cur, next));
    if (i === 0) path.moveTo(a.x, a.z);
    else path.lineTo(a.x, a.z);
    path.quadraticCurveTo(cur.x, cur.z, b.x, b.z);
  }
  path.closePath();
}
function polyPath(pts, closed = false) {
  const p = new Path2D();
  if (closed) addPoly(p, pts);
  else addLine(p, pts);
  return p;
}

// --- projection ------------------------------------------------------------------
// view: { cx, cz, scale (px/m), rot (rad), w, h (CSS px), dpr }
export function project(v, x, z, out) {
  const dx = (x - v.cx) * v.scale, dz = (z - v.cz) * v.scale;
  const c = Math.cos(v.rot), s = Math.sin(v.rot);
  out.x = v.w / 2 + dx * c - dz * s;
  out.y = v.h / 2 + dx * s + dz * c;
  return out;
}
export function unproject(v, sx, sy, out) {
  const dx = sx - v.w / 2, dy = sy - v.h / 2;
  const c = Math.cos(-v.rot), s = Math.sin(-v.rot);
  out.x = v.cx + (dx * c - dy * s) / v.scale;
  out.z = v.cz + (dx * s + dy * c) / v.scale;
  return out;
}

function worldTransform(g, v) {
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  g.translate(v.w / 2, v.h / 2);
  if (v.rot) g.rotate(v.rot);
  g.scale(v.scale, v.scale);
  g.translate(-v.cx, -v.cz);
}

// --- base layers -------------------------------------------------------------------
export function drawBase(g, data, v, pal, opt = {}) {
  const s = v.scale;
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  g.fillStyle = pal.bg;
  g.fillRect(0, 0, v.w, v.h);
  worldTransform(g, v);
  g.lineJoin = 'round';
  g.lineCap = 'round';

  // land detail
  if (opt.highlight) {
    g.fillStyle = opt.highlightColor || 'rgba(217,168,69,0.16)';
    g.fill(opt.highlight);
  }
  g.fillStyle = pal.plaza;
  g.fill(data.plazas);
  g.fillStyle = pal.park;
  g.fill(data.parks);
  if (pal.parkEdge && s > 0.5) {
    g.strokeStyle = pal.parkEdge;
    g.lineWidth = 1.2 / s;
    g.stroke(data.parks);
  }
  if (data.lots && opt.lots !== false) {
    g.fillStyle = pal.lot;
    g.fill(data.lots);
    if (pal.lotEdge && s > 1.1) {
      g.strokeStyle = pal.lotEdge;
      g.lineWidth = 0.8 / s;
      g.stroke(data.lots);
    }
  }
  if (opt.districtLines) {
    g.strokeStyle = pal.district;
    g.lineWidth = 1.4 / s;
    g.setLineDash([6 / s, 5 / s]);
    for (const d of data.districts) g.stroke(d.path);
    g.setLineDash([]);
  }

  // water with a soft shoreline
  g.strokeStyle = pal.shore;
  g.lineWidth = Math.max(3 / s, 6);
  g.stroke(data.water);
  g.fillStyle = pal.water;
  g.fill(data.water);
  if (opt.waterHatch && s > 0.25) {
    g.save();
    g.clip(data.water);
    g.strokeStyle = 'rgba(243,234,215,0.06)';
    g.lineWidth = 1 / s;
    g.setLineDash([22 / s, 14 / s]);
    const step = 14 / s;
    const r = Math.hypot(v.w, v.h) / s;
    g.beginPath();
    for (let z = v.cz - r; z < v.cz + r; z += step) {
      g.moveTo(v.cx - r, z);
      g.lineTo(v.cx + r, z);
    }
    g.stroke();
    g.setLineDash([]);
    g.restore();
  }

  // roads: casings first, then fills, so junctions merge cleanly
  const minPx = opt.minRoadPx ?? 1.6;
  for (const r of data.roads) {
    const w = Math.max(r.width, (minPx * (r.cls === 'lane' ? 0.8 : r.cls === 'highway' || r.cls === 'bridge' ? 1.6 : r.cls === 'street' ? 1 : 1.3)) / s);
    r._w = w;
    const caseW = w + Math.max(2.2, 1.6 / s) * (r.cls === 'highway' || r.cls === 'bridge' ? 1.4 : 1);
    g.strokeStyle = r.cls === 'highway' ? pal.highwayCase : r.cls === 'avenue' || r.cls === 'boulevard' ? pal.avenueCase : pal.roadCase;
    g.lineWidth = caseW;
    if (r.cls !== 'bridge') g.stroke(r.path);
  }
  for (const r of data.roads) {
    if (r.cls === 'bridge') continue;
    g.strokeStyle = pal[r.cls] || pal.street;
    g.lineWidth = r._w;
    g.stroke(r.path);
    if (r.median && r._w > r.median * 1.2 && s > 0.6) {
      g.strokeStyle = pal.median;
      g.lineWidth = r.median * 0.8;
      g.stroke(r.path);
    }
  }
  // bridges over water get their own casing
  for (const r of data.roads) {
    if (r.cls !== 'bridge') continue;
    g.strokeStyle = pal.highwayCase;
    g.lineWidth = r._w + Math.max(3, 2.4 / s);
    g.stroke(r.path);
    g.strokeStyle = pal.bridge;
    g.lineWidth = r._w;
    g.stroke(r.path);
  }

  if (opt.transit) {
    for (const l of data.transit) {
      g.globalAlpha = 0.8;
      g.strokeStyle = 'rgba(255,252,243,0.85)';
      g.lineWidth = 4 / s;
      g.setLineDash([]);
      g.stroke(l.path);
      g.strokeStyle = l.color;
      g.lineWidth = 2 / s;
      g.setLineDash([5 / s, 3.5 / s]);
      g.stroke(l.path);
      g.globalAlpha = 1;
    }
    g.setLineDash([]);
  }
  if (opt.trail !== false) {
    // Freedom Trail: solid brick band with a cream "mortar" dash down the middle
    g.strokeStyle = pal.trail;
    g.lineWidth = Math.max(4.2 / s, 3);
    g.stroke(data.trail);
    g.strokeStyle = pal.trailMortar || 'rgba(251,246,234,0.85)';
    g.lineWidth = Math.max(1.1 / s, 0.8);
    g.setLineDash([Math.max(3 / s, 2.5), Math.max(3 / s, 2.5)]);
    g.lineCap = 'butt';
    g.stroke(data.trail);
    g.setLineDash([]);
    g.lineCap = 'round';
  }
  if (opt.route && opt.route.length > 1) {
    const p = new Path2D();
    addLine(p, opt.route);
    g.strokeStyle = pal.routeCase;
    g.lineWidth = Math.max(9 / s, 7);
    g.stroke(p);
    g.strokeStyle = pal.route;
    g.lineWidth = Math.max(5 / s, 4);
    g.stroke(p);
  }
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
}

// --- labels ------------------------------------------------------------------------
const _p = { x: 0, y: 0 };

export function drawTracked(g, text, x, y, tracking, align = 'center') {
  // manual letter-spacing (canvas letterSpacing is not universally supported)
  let total = 0;
  const widths = [];
  for (const ch of text) {
    const w = g.measureText(ch).width;
    widths.push(w);
    total += w + tracking;
  }
  total -= tracking;
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prevAlign = g.textAlign;
  g.textAlign = 'left';
  let i = 0;
  for (const ch of text) {
    if (g._wfStroke) g.strokeText(ch, cx, y);
    g.fillText(ch, cx, y);
    cx += widths[i++] + tracking;
  }
  g.textAlign = prevAlign;
  return total;
}

const DISTRICT_NUDGE = [[0, 0], [0, -1.4], [0, 1.4], [-0.35, 0], [0.35, 0], [-0.35, -1.4], [0.35, 1.4], [0.35, -1.4], [-0.35, 1.4], [0, -2.1], [0, 2.1], [-0.5, 0], [0.5, 0], [0, -2.8], [0, 2.8], [-0.5, -2.1], [0.5, 2.1], [0.5, -2.1], [-0.5, 2.1]];

export function drawLabels(g, data, v, pal, opt = {}) {
  const s = v.scale;
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  g.textBaseline = 'middle';
  const boxes = opt.exclude ? opt.exclude.slice() : [];
  const m = opt.margin ?? 0;
  const free = (x, y, w, h) => {
    if (m && (x < m || y < m || x + w > v.w - m || y + h > v.h - m)) return false;
    for (const b of boxes) if (x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y) return false;
    boxes.push({ x, y, w, h });
    return true;
  };
  const onScreen = (x, y, m = 40) => x > -m && y > -m && x < v.w + m && y < v.h + m;

  // water
  g.fillStyle = opt.waterLabel || 'rgba(243,234,215,0.62)';
  for (const wl of data.waterLabels) {
    if (s < wl.min) continue;
    project(v, wl.x, wl.z, _p);
    if (!onScreen(_p.x, _p.y, 200)) continue;
    const fs = Math.round(Math.min(22, Math.max(10, 11 + s * 7)) * wl.size);
    if (opt.exclude) {
      // rough extent of the (possibly rotated) label; skip if it runs under UI chrome
      const half = wl.name.length * fs * 0.5, ang = wl.rot + v.rot;
      const ex = Math.abs(Math.cos(ang)) * half + fs, ey = Math.abs(Math.sin(ang)) * half + fs;
      let hit = false;
      for (const b of opt.exclude) if (_p.x + ex > b.x && _p.x - ex < b.x + b.w && _p.y + ey > b.y && _p.y - ey < b.y + b.h) hit = true;
      if (hit) continue;
    }
    g.save();
    g.translate(_p.x, _p.y);
    g.rotate(wl.rot + v.rot);
    g.font = `italic 500 ${fs}px Inter, system-ui, sans-serif`;
    drawTracked(g, wl.name, 0, 0, fs * 0.35);
    g.restore();
  }

  // districts
  if (opt.districts !== false && s < 2.2) {
    const a = s < 0.35 ? 0.9 : Math.max(0, Math.min(1, (2.2 - s) / 1.2));
    const fs = Math.round(Math.max(12, Math.min(26, 30 - s * 9)) * (opt.labelScale || 1));
    g.font = `600 ${fs}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.fillStyle = opt.districtColor || pal.label;
    g.globalAlpha = a * (opt.districtAlpha ?? 0.62);
    for (const d of data.districts) {
      project(v, d.x, d.z, _p);
      if (!onScreen(_p.x, _p.y, 120)) continue;
      const name = d.name.toUpperCase();
      // try the centroid, then nudge inward / around UI panels and icons, then a smaller size
      if (m && (_p.x < 0 || _p.x > v.w || _p.y < 0 || _p.y > v.h)) continue; // centroid off-screen: don't drag the name somewhere wrong
      let placed = false;
      for (const k of [1, 0.78]) {
        const f = Math.round(fs * k);
        g.font = `600 ${f}px "Barlow Condensed", "Arial Narrow", sans-serif`;
        const w = g.measureText(name).width + f * 0.28 * (name.length - 1) + 6;
        const lo = m + w / 2, hi = v.w - m - w / 2;
        for (const [ox, oy] of DISTRICT_NUDGE) {
          let x = _p.x + ox * w, y = _p.y + oy * f;
          if (m && lo < hi) x = Math.min(hi, Math.max(lo, x));
          if (!free(x - w / 2, y - f / 2, w, f)) continue;
          drawTracked(g, name, x, y, f * 0.28);
          placed = true;
          break;
        }
        if (placed) break;
      }
      g.font = `600 ${fs}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    }
    g.globalAlpha = 1;
  }

  // parks
  if (s > 0.55) {
    g.font = `italic 600 ${Math.round(Math.min(15, 11 + s * 2) * (opt.labelScale || 1))}px Inter, system-ui, sans-serif`;
    g.fillStyle = opt.parkLabel || '#35501f';
    g.lineJoin = 'round';
    g.textAlign = 'center';
    for (const p of data.parkList) {
      if (p.kind === 'plaza' && s < 1.4) continue;
      project(v, p.x, p.z, _p);
      if (!onScreen(_p.x, _p.y)) continue;
      const w = g.measureText(p.name).width;
      if (!free(_p.x - w / 2, _p.y - 7, w, 14)) continue;
      g.strokeStyle = 'rgba(214,226,180,0.85)';
      g.lineWidth = 3;
      g.strokeText(p.name, _p.x, _p.y);
      g.fillText(p.name, _p.x, _p.y);
    }
  }

  // streets along their longest visible segment
  if (s > 0.5) {
    const fs = Math.round(Math.min(12.5, 9.5 + s * 1.4));
    g.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    g.textAlign = 'center';
    g.lineJoin = 'round';
    for (const st of data.streets) {
      if (st.cls === 'lane' && s < 1.6) continue;
      if (st.cls === 'street' && s < 0.85) continue;
      // candidate: midpoint of each segment long enough for the text
      const tw = g.measureText(st.name).width + 16;
      let placed = 0;
      const maxPer = s > 1.6 ? 4 : 2;
      for (let i = 1; i < st.pts.length && placed < maxPer; i++) {
        const a = st.pts[i - 1], b = st.pts[i];
        const len = Math.hypot(b.x - a.x, b.z - a.z) * s;
        if (len < tw * 1.3) continue;
        const segs = Math.max(1, Math.floor(len / Math.max(520, tw * 3)));
        for (let k = 0; k < segs && placed < maxPer; k++) {
          const t = (k + 0.5) / segs;
          project(v, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, _p);
          if (!onScreen(_p.x, _p.y, -Math.max(10, m))) continue;
          let ang = Math.atan2(b.z - a.z, b.x - a.x) + v.rot;
          if (ang > Math.PI / 2) ang -= Math.PI;
          if (ang < -Math.PI / 2) ang += Math.PI;
          const bw = Math.abs(Math.cos(ang)) * tw + Math.abs(Math.sin(ang)) * fs;
          const bh = Math.abs(Math.sin(ang)) * tw + Math.abs(Math.cos(ang)) * fs;
          if (!free(_p.x - bw / 2, _p.y - bh / 2, bw, bh)) continue;
          g.save();
          g.translate(_p.x, _p.y);
          g.rotate(ang);
          g.strokeStyle = opt.streetHalo || 'rgba(255,252,243,0.9)';
          g.lineWidth = 3;
          g.strokeText(st.name, 0, 0.5);
          g.fillStyle = opt.streetColor || '#4a4232';
          g.fillText(st.name, 0, 0.5);
          g.restore();
          placed++;
        }
      }
    }
  }
  g.textAlign = 'left';
  return boxes;
}

// --- icons ---------------------------------------------------------------------------
const spriteCache = new Map();

/** Returns a canvas with a POI badge, cached per glyph/variant/size/dpr. */
export function poiSprite(poi, size, dpr) {
  const variant = poi.type === 'tstation' ? (poi.lines || []).join('-') : poi.type === 'landmark' ? poi.glyph : poi.type;
  const key = `${poi.type}|${variant}|${size}|${dpr}`;
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const px = Math.ceil((size + 6) * dpr);
  c.width = c.height = px;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  g.translate((size + 6) / 2, (size + 6) / 2);
  drawBadge(g, poi, size);
  spriteCache.set(key, c);
  return c;
}

// Amenity and gameplay badges: square tiles for places, round medallions for game markers.
const TILE = {
  coffee: { fill: '#6b4226', glyph: 'cup' },
  food: { fill: '#c9632a', glyph: 'fork' },
  shop: { fill: '#2f7a72', glyph: 'bag' },
  taxi: { fill: '#e2b23a', glyph: 'car', ink: '#16294a' },
  duck: { fill: '#2f6db5', glyph: 'duck' },
  mission: { fill: '#b5382a', glyph: 'flag', round: true, rim: '#f0c766' },
  collectible: { fill: '#9c6b2f', glyph: 'medal', round: true, rim: '#f3d9a4' },
};

const LINE_COLORS = { red: '#d0402f', green: '#2f8f5b', orange: '#e58a2b', blue: '#2f6db5', silver: '#9aa3ad' };

function drawBadge(g, poi, size) {
  const r = size / 2;
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowBlur = 2.5;
  g.shadowOffsetY = 0.8;
  if (poi.type === 'tstation') {
    const cols = (poi.lines || ['green']).map((l) => LINE_COLORS[l] || '#555');
    roundRect(g, -r, -r, size, size, r * 0.38);
    g.fillStyle = '#fbf6ea';
    g.fill();
    g.shadowColor = 'transparent';
    const inner = r - Math.max(1.4, size * 0.09);
    g.save();
    roundRect(g, -inner, -inner, inner * 2, inner * 2, inner * 0.34);
    g.clip();
    cols.forEach((col, i) => {
      g.fillStyle = col;
      const w = (inner * 2) / cols.length;
      g.fillRect(-inner + i * w, -inner, w + 0.5, inner * 2);
    });
    g.restore();
    trainGlyph(g, inner * 0.78);
  } else if (poi.type === 'hospital') {
    roundRect(g, -r, -r, size, size, r * 0.32);
    g.fillStyle = '#fbf6ea';
    g.fill();
    g.shadowColor = 'transparent';
    const i = r - Math.max(1.4, size * 0.09);
    roundRect(g, -i, -i, i * 2, i * 2, i * 0.3);
    g.fillStyle = '#2f6db5';
    g.fill();
    g.fillStyle = '#fff';
    const t = i * 0.3;
    g.fillRect(-i * 0.55, -i * 0.6, t, i * 1.2);
    g.fillRect(i * 0.55 - t, -i * 0.6, t, i * 1.2);
    g.fillRect(-i * 0.55, -t / 2, i * 1.1, t);
  } else if (poi.type === 'police') {
    roundRect(g, -r, -r, size, size, r * 0.32);
    g.fillStyle = '#fbf6ea';
    g.fill();
    g.shadowColor = 'transparent';
    const i = r - Math.max(1.4, size * 0.09);
    roundRect(g, -i, -i, i * 2, i * 2, i * 0.3);
    g.fillStyle = '#16294a';
    g.fill();
    star(g, 0, i * 0.05, i * 0.72, i * 0.3, '#d9a845');
  } else if (poi.type === 'landmark') {
    // gold-rimmed navy medallion, cream pictogram filling most of it
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = '#d9a845';
    g.fill();
    g.shadowColor = 'transparent';
    g.beginPath();
    g.arc(0, 0, r - Math.max(1.4, size * 0.09), 0, Math.PI * 2);
    g.fillStyle = '#16294a';
    g.fill();
    g.fillStyle = '#f6eedb';
    g.strokeStyle = '#f6eedb';
    glyph(g, poi.glyph, r * 0.66);
  } else if (TILE[poi.type]) {
    const t = TILE[poi.type];
    if (t.round) {
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
    } else roundRect(g, -r, -r, size, size, r * 0.32);
    g.fillStyle = t.rim || '#fbf6ea';
    g.fill();
    g.shadowColor = 'transparent';
    const i = r - Math.max(1.4, size * 0.09);
    if (t.round) {
      g.beginPath();
      g.arc(0, 0, i, 0, Math.PI * 2);
    } else roundRect(g, -i, -i, i * 2, i * 2, i * 0.3);
    g.fillStyle = t.fill;
    g.fill();
    g.fillStyle = t.ink || '#fbf6ea';
    g.strokeStyle = t.ink || '#fbf6ea';
    glyph(g, t.glyph, i * 0.72);
  } else {
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = '#fbf6ea';
    g.fill();
    g.shadowColor = 'transparent';
    g.beginPath();
    g.arc(0, 0, r - 1.5, 0, Math.PI * 2);
    g.fillStyle = poi.color || '#b5382a';
    g.fill();
    star(g, 0, 0, r * 0.5, r * 0.22, '#fff');
  }
  g.restore();
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function star(g, cx, cy, ro, ri, color) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? ri : ro;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

function trainGlyph(g, u) {
  // simplified train front: body, windshield, headlights
  g.fillStyle = '#fff';
  roundRect(g, -u * 0.62, -u * 0.8, u * 1.24, u * 1.32, u * 0.3);
  g.fill();
  g.fillStyle = 'rgba(10,20,36,0.85)';
  roundRect(g, -u * 0.44, -u * 0.6, u * 0.88, u * 0.5, u * 0.12);
  g.fill();
  g.beginPath();
  g.arc(-u * 0.3, u * 0.22, u * 0.11, 0, Math.PI * 2);
  g.arc(u * 0.3, u * 0.22, u * 0.11, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(-u * 0.5, u * 0.55);
  g.lineTo(-u * 0.72, u * 0.95);
  g.lineTo(-u * 0.5, u * 0.95);
  g.lineTo(-u * 0.32, u * 0.55);
  g.moveTo(u * 0.5, u * 0.55);
  g.lineTo(u * 0.72, u * 0.95);
  g.lineTo(u * 0.5, u * 0.95);
  g.lineTo(u * 0.32, u * 0.55);
  g.fill();
}

/** Landmark pictograms in a unit box of half-size u. */
// Landmark pictograms, drawn in unit space (-1..1) and scaled by u.
function glyph(g, type, u) {
  g.save();
  g.scale(u, u);
  g.lineWidth = 0.2;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const R = (x, y, w, h) => g.fillRect(x, y, w, h);
  g.beginPath();
  switch (type) {
    case 'dome': // gilded dome on a columned base
      g.arc(0, 0.05, 0.62, Math.PI, 0);
      g.fill();
      R(-0.07, -0.95, 0.14, 0.42);
      g.beginPath();
      g.arc(0, -0.95, 0.12, 0, Math.PI * 2);
      g.fill();
      R(-0.9, 0.1, 1.8, 0.2);
      for (const x of [-0.75, -0.4, -0.05, 0.3, 0.6]) R(x, 0.32, 0.15, 0.42);
      R(-0.95, 0.74, 1.9, 0.2);
      break;
    case 'steeple': // church spire
      g.moveTo(0, -1);
      g.lineTo(0.24, -0.25);
      g.lineTo(-0.24, -0.25);
      g.fill();
      R(-0.3, -0.27, 0.6, 1.2);
      R(-0.72, 0.3, 1.44, 0.63);
      break;
    case 'monument': // obelisk
      g.moveTo(0, -1);
      g.lineTo(0.2, -0.75);
      g.lineTo(0.3, 0.62);
      g.lineTo(-0.3, 0.62);
      g.lineTo(-0.2, -0.75);
      g.fill();
      R(-0.62, 0.62, 1.24, 0.32);
      break;
    case 'bridge': // cable-stayed towers and fanned cables
      g.moveTo(-0.5, 0.85);
      g.lineTo(-0.3, -0.95);
      g.lineTo(-0.1, 0.85);
      g.moveTo(0.1, 0.85);
      g.lineTo(0.3, -0.95);
      g.lineTo(0.5, 0.85);
      g.stroke();
      g.lineWidth = 0.09;
      g.beginPath();
      for (const t of [-0.6, -0.3]) {
        g.moveTo(-0.3, t);
        g.lineTo(-1, 0.28);
        g.moveTo(0.3, t);
        g.lineTo(1, 0.28);
      }
      g.stroke();
      R(-1, 0.25, 2, 0.2);
      break;
    case 'ballpark': // diamond with bases
      g.moveTo(0, 0.85);
      g.lineTo(-0.95, -0.1);
      g.quadraticCurveTo(0, -1.2, 0.95, -0.1);
      g.closePath();
      g.fill();
      g.save();
      g.fillStyle = '#16294a';
      g.beginPath();
      g.moveTo(0, 0.55);
      g.lineTo(0.42, 0.13);
      g.lineTo(0, -0.29);
      g.lineTo(-0.42, 0.13);
      g.closePath();
      g.fill();
      g.restore();
      g.beginPath();
      g.arc(0, 0.13, 0.12, 0, Math.PI * 2);
      g.fill();
      break;
    case 'arena':
      g.ellipse(0, 0, 0.9, 0.62, 0, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.ellipse(0, 0, 0.42, 0.26, 0, 0, Math.PI * 2);
      g.fill();
      break;
    case 'tower': // skyscraper with antenna
      R(-0.34, -0.7, 0.68, 1.62);
      R(-0.04, -1, 0.08, 0.32);
      R(-0.82, 0.2, 0.36, 0.72);
      R(0.46, -0.15, 0.36, 1.07);
      break;
    case 'book':
      g.moveTo(0, -0.45);
      g.quadraticCurveTo(-0.5, -0.75, -0.95, -0.5);
      g.lineTo(-0.95, 0.6);
      g.quadraticCurveTo(-0.5, 0.4, 0, 0.7);
      g.quadraticCurveTo(0.5, 0.4, 0.95, 0.6);
      g.lineTo(0.95, -0.5);
      g.quadraticCurveTo(0.5, -0.75, 0, -0.45);
      g.fill();
      break;
    case 'fish':
      g.ellipse(-0.12, 0, 0.62, 0.42, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.moveTo(0.38, 0);
      g.lineTo(0.98, -0.48);
      g.lineTo(0.98, 0.48);
      g.fill();
      break;
    case 'ship': // tall ship
      g.moveTo(-0.98, 0.35);
      g.lineTo(0.98, 0.35);
      g.lineTo(0.62, 0.88);
      g.lineTo(-0.62, 0.88);
      g.fill();
      R(-0.05, -1, 0.1, 1.38);
      g.beginPath();
      g.moveTo(0.12, -0.85);
      g.lineTo(0.78, 0.2);
      g.lineTo(0.12, 0.2);
      g.moveTo(-0.12, -0.62);
      g.lineTo(-0.66, 0.2);
      g.lineTo(-0.12, 0.2);
      g.fill();
      break;
    case 'anchor':
      g.arc(0, -0.68, 0.2, 0, Math.PI * 2);
      g.moveTo(0, -0.48);
      g.lineTo(0, 0.85);
      g.moveTo(-0.45, -0.2);
      g.lineTo(0.45, -0.2);
      g.moveTo(-0.75, 0.25);
      g.quadraticCurveTo(-0.6, 0.85, 0, 0.85);
      g.quadraticCurveTo(0.6, 0.85, 0.75, 0.25);
      g.stroke();
      break;
    case 'museum':
    case 'civic': // pediment and columns
      g.moveTo(-0.98, -0.35);
      g.lineTo(0, -0.95);
      g.lineTo(0.98, -0.35);
      g.fill();
      for (const x of [-0.75, -0.3, 0.14, 0.58]) R(x, -0.22, 0.17, 0.8);
      R(-0.98, 0.62, 1.96, 0.3);
      break;
    case 'gate': // paifang gate
      R(-0.68, -0.42, 0.2, 1.32);
      R(0.48, -0.42, 0.2, 1.32);
      g.moveTo(-1, -0.5);
      g.quadraticCurveTo(0, -0.72, 1, -0.5);
      g.lineTo(0.85, -0.86);
      g.quadraticCurveTo(0, -1.05, -0.85, -0.86);
      g.fill();
      R(-0.68, -0.15, 1.36, 0.16);
      break;
    case 'rail':
      g.restore();
      trainGlyph(g, u);
      return;
    case 'swan':
      g.moveTo(-0.9, 0.2);
      g.quadraticCurveTo(0, 0.95, 0.85, 0.2);
      g.lineTo(0.35, 0.2);
      g.quadraticCurveTo(0.15, -0.2, 0.4, -0.6);
      g.quadraticCurveTo(0.6, -0.95, 0.25, -0.95);
      g.quadraticCurveTo(-0.05, -0.8, 0.15, -0.5);
      g.quadraticCurveTo(-0.15, -0.1, 0.05, 0.2);
      g.closePath();
      g.fill();
      break;
    case 'cup': // coffee cup with steam
      g.moveTo(-0.62, -0.2);
      g.lineTo(0.42, -0.2);
      g.lineTo(0.32, 0.72);
      g.lineTo(-0.52, 0.72);
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(0.5, 0.15, 0.22, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      g.lineWidth = 0.13;
      g.beginPath();
      g.moveTo(-0.3, -0.45);
      g.quadraticCurveTo(-0.45, -0.7, -0.25, -0.95);
      g.moveTo(0.05, -0.45);
      g.quadraticCurveTo(-0.1, -0.7, 0.1, -0.95);
      g.stroke();
      break;
    case 'fork': // fork and knife
      R(-0.5, -0.95, 0.12, 0.62);
      R(-0.27, -0.95, 0.12, 0.62);
      R(-0.04, -0.95, 0.12, 0.62);
      R(-0.5, -0.4, 0.62, 0.18);
      R(-0.28, -0.3, 0.18, 1.25);
      g.moveTo(0.35, 0.95);
      g.lineTo(0.35, -0.95);
      g.quadraticCurveTo(0.75, -0.6, 0.62, 0.1);
      g.lineTo(0.52, 0.1);
      g.lineTo(0.52, 0.95);
      g.closePath();
      g.fill();
      break;
    case 'bag': // shopping bag
      R(-0.68, -0.3, 1.36, 1.22);
      g.lineWidth = 0.16;
      g.beginPath();
      g.arc(0, -0.3, 0.36, Math.PI, 0);
      g.stroke();
      break;
    case 'car': // side view
      g.moveTo(-0.95, 0.35);
      g.lineTo(-0.95, -0.02);
      g.lineTo(-0.5, -0.12);
      g.lineTo(-0.28, -0.55);
      g.lineTo(0.38, -0.55);
      g.lineTo(0.62, -0.12);
      g.lineTo(0.95, -0.02);
      g.lineTo(0.95, 0.35);
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(-0.5, 0.42, 0.22, 0, Math.PI * 2);
      g.arc(0.5, 0.42, 0.22, 0, Math.PI * 2);
      g.fill();
      break;
    case 'duck': // amphibious tour boat
      g.moveTo(-0.95, 0.05);
      g.lineTo(0.95, 0.05);
      g.lineTo(0.7, 0.55);
      g.lineTo(-0.8, 0.55);
      g.closePath();
      g.fill();
      R(-0.7, -0.55, 1.2, 0.12);
      R(-0.65, -0.45, 0.1, 0.5);
      R(0.35, -0.45, 0.1, 0.5);
      g.beginPath();
      g.arc(-0.45, 0.62, 0.2, 0, Math.PI * 2);
      g.arc(0.45, 0.62, 0.2, 0, Math.PI * 2);
      g.fill();
      break;
    case 'flag': // mission start pennant
      R(-0.55, -0.95, 0.16, 1.9);
      g.moveTo(-0.39, -0.95);
      g.lineTo(0.8, -0.6);
      g.lineTo(-0.39, -0.22);
      g.closePath();
      g.fill();
      break;
    case 'medal': // medallion with star
      g.lineWidth = 0.14;
      g.arc(0, 0, 0.82, 0, Math.PI * 2);
      g.stroke();
      g.restore();
      star(g, 0, 0.03 * u, 0.6 * u, 0.26 * u, g.fillStyle);
      return;
    case 'sign': // rooftop sign on a frame
      R(-0.9, -0.85, 1.8, 0.95);
      R(-0.55, 0.1, 0.14, 0.82);
      R(0.41, 0.1, 0.14, 0.82);
      break;
    default:
      g.restore();
      star(g, 0, 0.05 * u, 0.95 * u, 0.42 * u, g.fillStyle);
      return;
  }
  g.restore();
}

/** Objective diamond / waypoint pin / player arrow painters (screen space). */
export function drawObjective(g, x, y, size, color = '#b5382a') {
  g.save();
  g.translate(x, y);
  g.shadowColor = 'rgba(0,0,0,0.4)';
  g.shadowBlur = 3;
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.8, 0);
  g.lineTo(0, size);
  g.lineTo(-size * 0.8, 0);
  g.closePath();
  g.fillStyle = '#fbf6ea';
  g.fill();
  g.shadowColor = 'transparent';
  const k = 0.68;
  g.beginPath();
  g.moveTo(0, -size * k);
  g.lineTo(size * 0.8 * k, 0);
  g.lineTo(0, size * k);
  g.lineTo(-size * 0.8 * k, 0);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.restore();
}

export function drawWaypoint(g, x, y, size) {
  g.save();
  g.translate(x, y);
  g.shadowColor = 'rgba(0,0,0,0.45)';
  g.shadowBlur = 3;
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(-size * 0.2, -size * 0.55, -size * 0.75, -size * 0.85, -size * 0.75, -size * 1.45);
  g.arc(0, -size * 1.45, size * 0.75, Math.PI, 0);
  g.bezierCurveTo(size * 0.75, -size * 0.85, size * 0.2, -size * 0.55, 0, 0);
  g.fillStyle = '#d9a845';
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = 1.4;
  g.strokeStyle = '#fbf6ea';
  g.stroke();
  g.beginPath();
  g.arc(0, -size * 1.45, size * 0.3, 0, Math.PI * 2);
  g.fillStyle = '#16294a';
  g.fill();
  g.restore();
}

export function drawPlayerArrow(g, x, y, size, angle, fill = '#f3ead7', edge = '#0a1424') {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 4;
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.72, size * 0.78);
  g.lineTo(0, size * 0.38);
  g.lineTo(-size * 0.72, size * 0.78);
  g.closePath();
  g.fillStyle = edge;
  g.fill();
  g.shadowColor = 'transparent';
  const k = 0.7;
  g.beginPath();
  g.moveTo(0, -size * k);
  g.lineTo(size * 0.72 * k, size * 0.78 * k);
  g.lineTo(0, size * 0.38 * k);
  g.lineTo(-size * 0.72 * k, size * 0.78 * k);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.restore();
}
