"""Overlay images: hand map (magenta/orange/blue/green outlines) over real data (greys, fills)."""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from compare import ROI, in_roi
from geo import game_xy, ring_centroid

BG = (246, 243, 236)
R_WATER = (190, 214, 234)
R_PARK = (206, 228, 192)
R_BLDG = (214, 209, 202)
R_BLDG_TALL = (182, 176, 168)
R_ROAD = (96, 96, 96)
R_ALLEY = (150, 150, 150)
R_ELEV = (30, 30, 30)
G_ROAD = (214, 30, 120, 170)
G_BRIDGE = (255, 120, 0, 220)
G_WATER = (20, 90, 200, 255)
G_PARK = (30, 140, 40, 255)
G_LM = (120, 40, 170, 255)
REAL_PX = {'motorway': 4.5, 'primary': 3.5, 'secondary': 3.2, 'tertiary': 2.6, 'local': 1.8, 'ramp': 1.6, 'alley': 1.0,
           'service': 0.8, 'footway': 0.6}


def font(size, bold=False):
    for p in (f'/usr/share/fonts/opentype/inter/Inter-{"Bold" if bold else "Medium"}.otf',
              f'/usr/share/fonts/truetype/dejavu/DejaVuSans{"-Bold" if bold else ""}.ttf'):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


class Canvas:
    def __init__(self, x0, n0, x1, n1, ppm):
        self.x0, self.n0, self.x1, self.n1, self.ppm = x0, n0, x1, n1, ppm
        self.w, self.h = int((x1 - x0) * ppm), int((n1 - n0) * ppm)
        self.img = Image.new('RGB', (self.w, self.h), BG)
        self.dr = ImageDraw.Draw(self.img)
        self.ov = Image.new('RGBA', (self.w, self.h), (0, 0, 0, 0))
        self.do = ImageDraw.Draw(self.ov)

    def px(self, p):
        p = np.asarray(p, float)
        return [((x - self.x0) * self.ppm, (self.n1 - n) * self.ppm) for x, n in p]

    def poly(self, rings, fill=None, outline=None, width=1, over=False):
        d = self.do if over else self.dr
        for k, r in enumerate(rings):
            q = self.px(r)
            if len(q) < 3:
                continue
            if fill is not None:
                d.polygon(q, fill=BG if (k and not over) else ((0, 0, 0, 0) if k else fill))
            if outline is not None:
                d.line(q + [q[0]], fill=outline, width=width, joint='curve')

    def line(self, p, color, width, over=False):
        q = self.px(p)
        if len(q) >= 2:
            (self.do if over else self.dr).line(q, fill=color, width=max(1, int(round(width))), joint='curve')

    def text(self, p, s, size=22, color=(20, 20, 20), halo=(255, 255, 255), bold=False, anchor='mm'):
        q = self.px([p])[0]
        f = font(size, bold)
        self.do.text(q, s, font=f, fill=color + (255,) if len(color) == 3 else color, anchor=anchor, stroke_width=3, stroke_fill=halo + (230,))

    def finish(self):
        out = self.img.convert('RGBA')
        out.alpha_composite(self.ov)
        return out.convert('RGB')


def draw_real(c, W, buildings=True):
    for rings in W['water']:
        c.poly(rings, fill=R_WATER)
    for o in W['parks']:
        for rings in o['polys']:
            c.poly(rings, fill=R_PARK)
    if buildings:
        for b in W['buildings']:
            col = R_BLDG_TALL if (b['h'] or 0) > 45 else R_BLDG
            for rings in b['polys']:
                c.poly(rings, fill=col)
    order = ['footway', 'service', 'alley', 'local', 'ramp', 'tertiary', 'secondary', 'primary', 'motorway']
    for cls in order:
        for s in W['streets']:
            if s['cls'] != cls:
                continue
            if s['level'] == 'tunnel':
                p = s['pts']
                for i in range(0, len(p) - 1, 2):
                    c.line(p[i:i + 2], (150, 150, 170), 1.2 * c.ppm)
                continue
            col = R_ELEV if s['level'] == 'bridge' else (R_ALLEY if cls in ('alley', 'service', 'footway') else R_ROAD)
            c.line(s['pts'], col, REAL_PX[cls] * c.ppm * (1.3 if s['level'] == 'bridge' else 1))


def draw_game(c, game, labels=True, anchors=None, frame='warp'):
    for w in game['WATER']:
        c.poly([game_xy(w['poly'])], outline=G_WATER, width=max(2, int(2.5 * c.ppm)), over=True)
    for p in game['PARKS']:
        c.poly([game_xy(p['poly'])], outline=G_PARK, width=max(2, int(2.2 * c.ppm)), over=True)
    for l in game['LANDMARKS']:
        q = game_xy(l['footprintPoly'])
        c.poly([q], outline=G_LM, width=max(2, int(1.5 * c.ppm)), over=True)
    tw = {'highway': 6, 'boulevard': 7, 'avenue': 5, 'street': 3.5, 'lane': 2.2, 'bridge': 6}
    for r in game['ROADS']:
        p = game_xy(r['pts'])
        col = G_BRIDGE if r.get('bridge') else G_ROAD
        c.line(p, col, tw[r['type']] * c.ppm * 0.8, over=True)
    if anchors is not None:
        for a in anchors:
            g = a['game']
            real = a['sim'] if frame == 'sim' else a['game']
            q = c.px([g, real])
            rr = max(4, 3 * c.ppm)
            if frame == 'sim':
                c.do.line(q, fill=(0, 0, 0, 255), width=max(2, int(c.ppm)))
                x, y = q[1]
                c.do.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(40, 40, 40, 255))
            x, y = q[0]
            c.do.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(214, 30, 120, 255), outline=(255, 255, 255, 255))


def draw_labels(c, game, size=30):
    for d in game['DISTRICTS']:
        q = game_xy(d['poly'])
        cen, _ = ring_centroid(q)
        if d['id'] == 'cambridge':
            cen = np.array([-1100, 840])
        if d['id'] == 'charlestown':
            cen = np.array([420, 1090])
        if d['id'] == 'seaport':
            cen = np.array([1180, -330])
        if c.x0 < cen[0] < c.x1 and c.n0 < cen[1] < c.n1:
            c.text(cen, d['name'].upper(), size=int(size * c.ppm ** 0.5), color=(40, 40, 60), bold=True)


def scale_bar(c, scale, at=None, length=200):
    x0 = c.x0 + 40 / c.ppm if at is None else at[0]
    n0 = c.n0 + 60 / c.ppm if at is None else at[1]
    q = c.px([[x0, n0], [x0 + length, n0]])
    (ax, ay), (bx, by) = q
    c.do.rectangle([ax - 10, ay - 46, bx + 120, ay + 16], fill=(255, 255, 255, 220))
    for k in range(4):
        sx = ax + (bx - ax) * k / 4
        ex = ax + (bx - ax) * (k + 1) / 4
        c.do.rectangle([sx, ay - 6, ex, ay + 6], fill=(0, 0, 0, 255) if k % 2 == 0 else (255, 255, 255, 255), outline=(0, 0, 0, 255))
    f = font(18)
    c.do.text((ax, ay - 12), '0', font=f, fill=(0, 0, 0, 255), anchor='mb')
    c.do.text((bx, ay - 12), f'{length} m game', font=f, fill=(0, 0, 0, 255), anchor='mb')
    c.do.text((bx + 8, ay + 2), f'= {length / scale:.0f} m real', font=f, fill=(0, 0, 0, 255), anchor='lm')


def north_arrow(c, x, y):
    c.do.polygon([(x, y - 30), (x - 12, y + 10), (x, y + 2), (x + 12, y + 10)], fill=(0, 0, 0, 255))
    c.do.text((x, y + 14), 'N', font=font(20, True), fill=(0, 0, 0, 255), anchor='mt')


def legend(c, x, y, title, lines):
    f = font(20)
    fb = font(24, True)
    h = 44 + 30 * len(lines)
    c.do.rectangle([x, y, x + 640, y + h], fill=(255, 255, 255, 235), outline=(60, 60, 60, 255))
    c.do.text((x + 14, y + 10), title, font=fb, fill=(0, 0, 0, 255))
    for k, (col, kind, label) in enumerate(lines):
        yy = y + 52 + 30 * k
        if kind == 'line':
            c.do.line([(x + 16, yy), (x + 70, yy)], fill=col, width=6)
        else:
            c.do.rectangle([x + 16, yy - 10, x + 70, yy + 10], fill=col)
        c.do.text((x + 84, yy), label, font=f, fill=(0, 0, 0, 255), anchor='lm')


LEGEND = [
    ((96, 96, 96, 255), 'line', 'real street centreline (City of Boston SAM / Cambridge GIS)'),
    ((30, 30, 30, 255), 'line', 'real bridge / elevated deck (z-level >= 1)'),
    ((150, 150, 170, 255), 'line', 'real tunnel (dashed, I-93 / I-90)'),
    (R_BLDG + (255,), 'fill', 'real building footprint (darker: > 45 m tall)'),
    (R_WATER + (255,), 'fill', 'real water'),
    (R_PARK + (255,), 'fill', 'real open space'),
    (G_ROAD[:3] + (255,), 'line', 'GAME road (mapdata.js ROADS)'),
    (G_BRIDGE[:3] + (255,), 'line', 'GAME bridge'),
    (G_WATER, 'line', 'GAME water outline'),
    (G_PARK, 'line', 'GAME park outline'),
    (G_LM, 'line', 'GAME landmark footprint'),
]


PANEL = 720  # px, right-hand side panel for legend / scale / notes


def with_panel(img, title, lines, scale, notes):
    """Put the map next to a white side panel holding title, legend, scale bar and notes."""
    W, H = img.size
    out = Image.new('RGB', (W + PANEL, H), (255, 255, 255))
    out.paste(img, (0, 0))
    d = ImageDraw.Draw(out)
    x = W + 24
    d.text((x, 24), title, font=font(30, True), fill=(0, 0, 0))
    y = 80
    for col, kind, label in lines:
        if kind == 'line':
            d.line([(x, y + 12), (x + 56, y + 12)], fill=col[:3], width=6)
        elif kind == 'dot':
            d.ellipse([x + 20, y + 4, x + 36, y + 20], fill=col[:3], outline=(255, 255, 255))
        else:
            d.rectangle([x, y + 2, x + 56, y + 22], fill=col[:3])
        d.text((x + 70, y + 12), label, font=font(19), fill=(0, 0, 0), anchor='lm')
        y += 32
    y += 20
    # scale bar (1 px = 1 game metre on the overview maps)
    L = 200
    for k in range(4):
        d.rectangle([x + k * L / 4, y, x + (k + 1) * L / 4, y + 12], fill=(0, 0, 0) if k % 2 == 0 else (255, 255, 255), outline=(0, 0, 0))
    d.text((x, y + 18), '0', font=font(18), fill=(0, 0, 0))
    d.text((x + L, y + 18), f'{L} m game  =  {L / scale:.0f} m real (similarity scale {scale:.3f})', font=font(18), fill=(0, 0, 0))
    y += 60
    # north arrow
    d.polygon([(x + 14, y), (x + 2, y + 40), (x + 14, y + 30), (x + 26, y + 40)], fill=(0, 0, 0))
    d.text((x + 40, y + 20), 'north = up (game -z)', font=font(18), fill=(0, 0, 0), anchor='lm')
    y += 70
    for para in notes:
        words, line = para.split(' '), ''
        for w in words:
            if d.textlength(line + ' ' + w, font=font(18)) > PANEL - 48:
                d.text((x, y), line.strip(), font=font(18), fill=(30, 30, 30))
                y += 24
                line = ''
            line += ' ' + w
        d.text((x, y), line.strip(), font=font(18), fill=(30, 30, 30))
        y += 36
    return out


NOTE_DATA = 'Data: City of Boston (SAM street segments, BPDA building roofprints, open space, hydrography, park features) and City of Cambridge GIS (street centerline, buildings), all ODC-PDDL 1.0. No OpenStreetMap data.'


def tissot(c, tps, sim_bbox, step=150, r=35):
    """Image of real circles (radius r in the similarity frame) under the anchor warp: big = hand map
    stretched, small = compressed, elongated = anisotropic; fill colour = local area scale."""
    x0, n0, x1, n1 = sim_bbox
    th = np.linspace(0, 2 * math.pi, 40, endpoint=False)
    ring = np.stack([np.cos(th), np.sin(th)], 1) * r
    for gx in np.arange(x0, x1 + 1, step):
        for gn in np.arange(n0, n1 + 1, step):
            cen = np.array([gx, gn])
            q = tps(cen + ring)
            area = abs(0.5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - q[:, 1] * np.roll(q[:, 0], -1))) / (math.pi * r * r)
            t = max(-1.0, min(1.0, math.log2(max(area, 1e-3)) / 2))  # +-1 at 4x
            end = (230, 60, 60) if t > 0 else (60, 60, 230)
            col = tuple(int(200 + (e - 200) * abs(t)) for e in end)
            c.do.polygon(c.px(q), fill=col + (120,), outline=(40, 40, 40, 200))


def render_all(W, Ws, game, anchors, disc, out, tps=None, sim=None):
    os.makedirs(out, exist_ok=True)
    scale = disc.get('scale', 0.59)
    x0, n0, x1, n1 = ROI
    lines = LEGEND + [((214, 30, 120), 'dot', 'landmark anchor (game position)')]
    # 1. anchor-locked overview
    c = Canvas(x0, n0, x1, n1, 1.0)
    draw_real(c, W)
    draw_game(c, game, anchors=anchors, frame='warp')
    draw_labels(c, game)
    with_panel(c.finish(), 'Hand map vs real Boston', lines, scale, [
        'Anchor-locked game frame: the real data is placed with a least-squares similarity (uniform scale, rotation, '
        'translation) and then a thin-plate spline that puts every landmark anchor exactly on its mapdata.js position. '
        'Where grey and magenta disagree, the hand map departs from reality relative to its own landmarks.',
        'See tools/geodata/report/discrepancies.json for the ranked list.', NOTE_DATA]).save(os.path.join(out, 'overlay_anchor_locked.png'), optimize=True)
    # 2. similarity frame (pure geography) with residual arrows
    c = Canvas(x0, n0, x1, n1, 1.0)
    draw_real(c, Ws)
    draw_game(c, game, anchors=anchors, frame='sim')
    draw_labels(c, game)
    with_panel(c.finish(), 'Hand map vs real Boston (no warp)', lines + [((40, 40, 40), 'line', 'anchor residual: real (dark) -> game (magenta)')], scale, [
        'Similarity frame: the real data is placed with the least-squares similarity only, so it is geographically true at '
        f'scale {scale:.3f}. The black lines from the real anchor positions to the magenta game positions show the hand map\'s distortion.',
        NOTE_DATA]).save(os.path.join(out, 'overlay_similarity.png'), optimize=True)
    # 3. distortion (Tissot indicatrix of the warp) with leave-one-out arrows
    if tps is not None:
        c = Canvas(x0, n0, x1, n1, 0.5)
        draw_real(c, W, buildings=False)
        tissot(c, tps, (x0 - 50, n0 - 50, x1 + 50, n1 + 50))
        draw_game(c, game)
        for a in anchors:
            g = a['game']
            pred = g - a['loo']
            q = c.px([pred, g])
            c.do.line(q, fill=(0, 0, 0, 255), width=3)
            x, y = q[1]
            c.do.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(214, 30, 120, 255))
            c.text(g + np.array([0, 14]), a['id'], size=14, anchor='mb')
        draw_labels(c, game, size=22)
        with_panel(c.finish(), 'Hand-map distortion', [((230, 60, 60), 'fill', 'stretched: hand map larger than 0.59 x real'),
                                                      ((60, 60, 230), 'fill', 'compressed: hand map smaller'),
                                                      ((200, 200, 200), 'fill', 'about right'),
                                                      ((0, 0, 0), 'line', 'leave-one-out: where the other anchors put it'),
                                                      ((214, 30, 120), 'dot', 'anchor (game position)')], scale * 2, [
            'Each ellipse is the image of a real 59 m circle (35 m at the similarity scale) under the anchor-locked warp. Equal '
            'circles mean a uniform ~0.59 scale. Big or red: the hand map is stretched there. Small or blue: compressed. '
            'Elongated: squashed in one direction. This map is at half scale (1 px = 2 game m).',
            'The black arrows run from the position the other anchors predict to the game position: long arrows mark anchors '
            'that disagree with their neighbours.']).save(os.path.join(out, 'distortion.png'), optimize=True)
    # 4. bridge insets at 2.5 px/m
    insets = []
    for b in disc['bridges']:
        if b['category'] != 'bridge':
            continue
        g = b['where']
        cx, cn = g['x'], -g['z']
        r = 190
        c = Canvas(cx - r * 1.3, cn - r, cx + r * 1.3, cn + r, 2.5)
        draw_real(c, W)
        draw_game(c, game, labels=False)
        m = b['metrics']
        for key, col in (('real_shore_a', (0, 0, 0, 255)), ('real_shore_b', (0, 0, 0, 255)), ('game_shore_a', (255, 120, 0, 255)), ('game_shore_b', (255, 120, 0, 255))):
            p = m[key]
            x, y = c.px([[p['x'], -p['z']]])[0]
            c.do.ellipse([x - 8, y - 8, x + 8, y + 8], outline=col, width=4)
        ap = b['approaches']
        for k in ('real_a', 'real_b'):
            if ap.get(k):
                p = ap[k]['at']
                x, y = c.px([[p['x'], -p['z']]])[0]
                c.do.rectangle([x - 7, y - 7, x + 7, y + 7], outline=(0, 120, 0, 255), width=4)
        c.do.rectangle([0, 0, c.w, 92], fill=(255, 255, 255, 235))
        head, rest = b['title'].split(':', 1)
        c.do.text((12, 8), head, font=font(26, True), fill=(0, 0, 0, 255))
        c.do.text((12, 40), rest.strip(), font=font(17), fill=(0, 0, 0, 255))
        gs = ap.get('real_grade_separated_crossings') or []
        c.do.text((12, 64), ('real grade separations: ' + ', '.join(gs))[:150] if gs else 'no grade-separated crossings at the approaches in the data',
                  font=font(17), fill=(0, 0, 0, 255))
        q = c.px([[cx - r * 1.3 + 20, cn - r + 30], [cx - r * 1.3 + 120, cn - r + 30]])
        (ax, ay), (bx, by) = q
        c.do.rectangle([ax - 8, ay - 30, bx + 210, ay + 14], fill=(255, 255, 255, 230))
        c.do.rectangle([ax, ay - 5, bx, ay + 5], fill=(0, 0, 0, 255))
        c.do.text((ax, ay - 8), f'100 m game = {100 / scale:.0f} m real', font=font(16), fill=(0, 0, 0, 255), anchor='lb')
        c.do.text((c.w - 12, c.h - 12), 'circles: shores (black real, orange game); green square: first real junction', font=font(16),
                  fill=(0, 0, 0, 255), anchor='rb', stroke_width=3, stroke_fill=(255, 255, 255, 230))
        insets.append(c.finish())
    if insets:
        cols = 3
        w, h = insets[0].size
        rows = (len(insets) + cols - 1) // cols
        sheet = Image.new('RGB', (w * cols + 8 * (cols - 1), h * rows + 8 * (rows - 1)), (255, 255, 255))
        for k, im in enumerate(insets):
            sheet.paste(im, ((k % cols) * (w + 8), (k // cols) * (h + 8)))
        sheet.save(os.path.join(out, 'bridges_insets.png'), optimize=True)
