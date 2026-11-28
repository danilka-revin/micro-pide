#!/usr/bin/env python3
# Отрисовка кадров интерфейса Sense Studio пиксель-в-пиксель по дизайн-токенам
# из public/styles.css (браузера в песочнице нет). Рендер 2x → даунскейл до 1600x900.
import math, random, os
from PIL import Image, ImageDraw, ImageFont

S = 2                      # масштаб суперсэмплинга
W, H = 1600, 900           # итоговый размер
CW, CH = W * S, H * S

# ---------- Токены graphite-dark ----------
C = {
    'bg0': (15, 15, 16), 'bg1': (20, 20, 21), 'bg2': (25, 25, 27), 'bg3': (35, 35, 37),
    'tx1': (237, 237, 237), 'tx2': (161, 161, 166), 'tx3': (133, 133, 139),
    'accent': (62, 201, 182), 'accent_ink': (14, 21, 19),
    'vp': (16, 16, 17), 'ok': (76, 195, 138), 'warn': (217, 161, 62), 'err': (229, 72, 77),
    'btn_bg': (237, 237, 237), 'btn_tx': (20, 20, 21),
}
# Токены warm-light (для настроек)
CL = {
    'bg0': (239, 233, 223), 'bg1': (247, 244, 238), 'bg2': (253, 251, 247), 'bg3': (236, 229, 216),
    'tx1': (31, 27, 22), 'tx2': (94, 85, 74), 'tx3': (123, 114, 102),
    'accent': (62, 201, 182), 'accent_ink': (14, 21, 19),
    'vp': (232, 225, 211), 'ok': (22, 163, 74), 'warn': (180, 83, 9), 'err': (220, 38, 38),
    'btn_bg': (31, 27, 22), 'btn_tx': (253, 251, 247),
}

def mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))

def over(base, color, alpha):
    return mix(base, color, alpha)

LINE = over(C['bg1'], C['tx1'], 0.08)
LINE2 = over(C['bg1'], C['tx1'], 0.16)

# ---------- Шрифты: подмножества latin/cyr по отдельности ----------
_fonts = {}
def get_font(fam, weight, size_px, script=None):
    key = (fam, weight, size_px)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(f'/tmp/ttf/merged/{fam}-{weight}.ttf', int(round(size_px)))
    return _fonts[key]

def load_fonts():
    get_font('plex', 400, 13 * S)
    get_font('jb', 400, 12 * S)

def _is_cyr(ch):
    o = ord(ch)
    return 0x0400 <= o <= 0x052F or ch in '«»—·³'

def runs_of(s):
    out, cur, cur_cyr = [], '', None
    for ch in s:
        c = _is_cyr(ch)
        if cur_cyr is None or c == cur_cyr:
            cur += ch; cur_cyr = c
        else:
            out.append((cur, cur_cyr)); cur, cur_cyr = ch, c
    if cur: out.append((cur, cur_cyr))
    return out

def T(d, xy, s, size=13, weight=400, color=None, fam='plex', anchor='la'):
    """Строка одним шрифтом (merged latin+cyr). anchor: la|ls|ma|ms"""
    color = color or C['tx1']
    x, y = xy
    f = get_font(fam, weight, size * S)
    d.text((x * S, y * S), s, font=f, fill=color, anchor=anchor)
    return x + d.textlength(s, font=f) / S

def TW(d, s, size=13, weight=400, fam='plex'):
    return d.textlength(s, font=get_font(fam, weight, size * S)) / S

# ---------- Примитивы ----------
def rrect(d, xy, r, fill=None, outline=None, width=1):
    x0, y0, x1, y1 = [v * S for v in xy]
    d.rounded_rectangle([x0, y0, x1, y1], radius=r * S, fill=fill, outline=outline, width=width * S)

def ln(d, x0, y0, x1, y1, color, width=1):
    d.line([x0 * S, y0 * S, x1 * S, y1 * S], fill=color, width=width * S)

def dot_at(d, x, y, r, color):
    d.ellipse([(x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S], fill=color)

def icon(d, name, x, y, size=16, color=None, weight=1.5):
    """Мини-иконки в духе lucide, штрих 1.5."""
    color = color or C['tx3']
    k = size * S
    px = x * S; py = y * S
    w = max(1, int(round(weight * S)))
    def L(a, b, c, e):
        d.line([px + a * k / 24, py + b * k / 24, px + c * k / 24, py + e * k / 24], fill=color, width=w)
    def RR(a, b, c, e, r=None):
        d.rounded_rectangle([px + a * k / 24, py + b * k / 24, px + c * k / 24, py + e * k / 24], radius=(r or 2) * k / 24, outline=color, width=w)
    def CIRC(cx, cy, r):
        d.ellipse([px + (cx - r) * k / 24, py + (cy - r) * k / 24, px + (cx + r) * k / 24, py + (cy + r) * k / 24], outline=color, width=w)
    if name == 'scan':
        L(3, 7, 3, 5); L(3, 5, 5, 3); L(5, 3, 7, 3)
        L(17, 3, 19, 3); L(19, 3, 21, 5); L(21, 5, 21, 7)
        L(21, 17, 21, 19); L(21, 19, 19, 21); L(19, 21, 17, 21)
        L(7, 21, 5, 21); L(5, 21, 3, 19); L(3, 19, 3, 17)
        d.ellipse([px + 10.2 * k / 24, py + 10.2 * k / 24, px + 13.8 * k / 24, py + 13.8 * k / 24], fill=color)
    elif name == 'layers':
        d.polygon([px + 12 * k / 24, py + 3 * k / 24, px + 22 * k / 24, py + 8 * k / 24, px + 12 * k / 24, py + 13 * k / 24, px + 2 * k / 24, py + 8 * k / 24], outline=color, width=w)
        d.polygon([px + 12 * k / 24, py + 9 * k / 24, px + 22 * k / 24, py + 14 * k / 24, px + 12 * k / 24, py + 19 * k / 24, px + 2 * k / 24, py + 14 * k / 24], outline=color, width=w)
    elif name == 'grid':
        RR(3, 3, 10, 10, 1); RR(14, 3, 21, 10, 1); RR(3, 14, 10, 21, 1); RR(14, 14, 21, 21, 1)
    elif name == 'maximize':
        L(8, 3, 3, 3); L(3, 3, 3, 8); L(16, 3, 21, 3); L(21, 3, 21, 8)
        L(21, 16, 21, 21); L(21, 21, 16, 21); L(8, 21, 3, 21); L(3, 21, 3, 16)
    elif name == 'sliders':
        L(3, 6, 21, 6); L(3, 12, 21, 12); L(3, 18, 21, 18)
        d.ellipse([px + 8 * k / 24 - 2 * k / 24, py + 6 * k / 24 - 2 * k / 24, px + 8 * k / 24 + 2 * k / 24, py + 6 * k / 24 + 2 * k / 24], fill=C['bg2'], outline=color, width=w)
        d.ellipse([px + 15 * k / 24 - 2 * k / 24, py + 12 * k / 24 - 2 * k / 24, px + 15 * k / 24 + 2 * k / 24, py + 12 * k / 24 + 2 * k / 24], fill=C['bg2'], outline=color, width=w)
        d.ellipse([px + 6 * k / 24 - 2 * k / 24, py + 18 * k / 24 - 2 * k / 24, px + 6 * k / 24 + 2 * k / 24, py + 18 * k / 24 + 2 * k / 24], fill=C['bg2'], outline=color, width=w)
    elif name == 'play':
        d.polygon([px + 7 * k / 24, py + 5 * k / 24, px + 19 * k / 24, py + 12 * k / 24, px + 7 * k / 24, py + 19 * k / 24], outline=color, width=w)
    elif name == 'stop':
        RR(6, 6, 18, 18, 2)
    elif name == 'package':
        L(12, 3, 21, 7.5); L(12, 3, 3, 7.5); L(3, 7.5, 3, 16.5); L(12, 21, 12, 12); L(21, 7.5, 21, 16.5); L(21, 16.5, 12, 21); L(3, 16.5, 12, 21)
        L(7.5, 5.2, 16.5, 9.7)
    elif name == 'pen':
        L(4, 20, 6.5, 14); L(6.5, 14, 16, 4.5); RR(15, 3.5, 20.5, 9, 1); L(16, 4.5, 18, 6.5); L(4, 20, 7.5, 20)
    elif name == 'save':
        RR(3, 3, 21, 21, 2); RR(7, 3, 17, 8, 1); RR(7, 13, 17, 21, 1)
    elif name == 'refresh':
        d.arc([px + 4 * k / 24, py + 4 * k / 24, px + 20 * k / 24, py + 20 * k / 24], start=300, end=240, fill=color, width=w)
        d.polygon([px + 19 * k / 24, py + 3 * k / 24, px + 20.5 * k / 24, py + 8.5 * k / 24, px + 15 * k / 24, py + 7 * k / 24], fill=color)
    elif name == 'gear':
        CIRC(12, 12, 4.2)
        for a in range(0, 360, 60):
            r0 = 6.5 * k / 24; r1 = 9 * k / 24
            cx = 12 * k / 24; cy = 12 * k / 24
            d.line([px + cx + r0 * math.cos(math.radians(a)), py + cy + r0 * math.sin(math.radians(a)),
                    px + cx + r1 * math.cos(math.radians(a)), py + cy + r1 * math.sin(math.radians(a))], fill=color, width=w)
    elif name == 'folder':
        d.polygon([px + 3 * k / 24, py + 6 * k / 24, px + 10 * k / 24, py + 6 * k / 24, px + 12 * k / 24, py + 8.5 * k / 24, px + 21 * k / 24, py + 8.5 * k / 24, px + 21 * k / 24, py + 19 * k / 24, px + 3 * k / 24, py + 19 * k / 24], outline=color, width=w)
    elif name == 'cable':
        L(3, 8, 7, 8); L(7, 8, 9, 12); L(9, 12, 15, 12); L(15, 12, 17, 8); L(17, 8, 21, 8)
        L(3, 16, 7, 16); L(7, 16, 9, 20); L(9, 20, 15, 20); L(15, 20, 17, 16); L(17, 16, 21, 16)
    elif name == 'usb':
        RR(7, 3, 17, 15, 2); L(12, 15, 12, 21); L(9, 18, 12, 21); L(12, 21, 15, 18)
    elif name == 'sun':
        CIRC(12, 12, 4)
        for a in range(0, 360, 45):
            r0 = 7.5 * k / 24; r1 = 10 * k / 24
            cx = 12 * k / 24; cy = 12 * k / 24
            d.line([px + cx + r0 * math.cos(math.radians(a)), py + cy + r0 * math.sin(math.radians(a)),
                    px + cx + r1 * math.cos(math.radians(a)), py + cy + r1 * math.sin(math.radians(a))], fill=color, width=w)
    elif name == 'moon':
        d.pieslice([px + 5 * k / 24, py + 3 * k / 24, px + 21 * k / 24, py + 21 * k / 24], start=120, end=300, outline=color, width=w)
    elif name == 'panel':
        RR(3, 3, 21, 21, 2); L(9.5, 3, 9.5, 21)
    elif name == 'check':
        L(4.5, 12.5, 9.5, 17.5); L(9.5, 17.5, 19.5, 6.5)
    elif name == 'chev':
        L(9, 5, 16, 12); L(16, 12, 9, 19)
    elif name == 'camera':
        RR(3, 7, 21, 20, 2); d.polygon([px + 8 * k / 24, py + 7 * k / 24, px + 10 * k / 24, py + 4 * k / 24, px + 14 * k / 24, py + 4 * k / 24, px + 16 * k / 24, py + 7 * k / 24], outline=color, width=w)
        CIRC(12, 13.4, 3.6)
    elif name == 'wand':
        L(4, 20, 14, 10); RR(13, 8.5, 16, 11.5, 1)
        L(17, 3, 17, 6); L(21, 7, 18.5, 7); L(19.5, 4.5, 21.5, 2.5)
    elif name == 'brush':
        RR(14, 3, 21, 10, 2); L(14.7, 9.3, 8, 16); L(8, 16, 5, 21, ); L(5, 21, 3, 19); L(3, 19, 8, 16)
    elif name == 'crop':
        RR(3, 3, 10, 10, 1); L(6.5, 10, 6.5, 21); L(10, 17.5, 21, 17.5)
    elif name == 'move':
        L(12, 3, 12, 21); L(3, 12, 21, 12)
        d.polygon([px + 12 * k / 24, py + 3 * k / 24, px + 9.6 * k / 24, py + 6 * k / 24, px + 14.4 * k / 24, py + 6 * k / 24], fill=color)
        d.polygon([px + 12 * k / 24, py + 21 * k / 24, px + 9.6 * k / 24, py + 18 * k / 24, px + 14.4 * k / 24, py + 18 * k / 24], fill=color)
        d.polygon([px + 3 * k / 24, py + 12 * k / 24, px + 6 * k / 24, py + 9.6 * k / 24, px + 6 * k / 24, py + 14.4 * k / 24], fill=color)
        d.polygon([px + 21 * k / 24, py + 12 * k / 24, px + 18 * k / 24, py + 9.6 * k / 24, px + 18 * k / 24, py + 14.4 * k / 24], fill=color)
    elif name == 'ruler':
        RR(2.5, 9, 21.5, 15, 1.5); L(7, 9, 7, 12); L(12, 9, 12, 12); L(17, 9, 17, 12)
    elif name == 'pointer':
        d.polygon([px + 5 * k / 24, py + 3 * k / 24, px + 5 * k / 24, py + 20 * k / 24, px + 9.6 * k / 24, py + 15.6 * k / 24, px + 12.8 * k / 24, py + 21.4 * k / 24, px + 15.4 * k / 24, py + 20 * k / 24, px + 12.4 * k / 24, py + 14.4 * k / 24, px + 18.5 * k / 24, py + 14 * k / 24], fill=color)
    elif name == 'trash':
        L(4, 7, 20, 7); L(9, 7, 9, 4); L(9, 4, 15, 4); L(15, 4, 15, 7); RR(6, 7, 18, 21, 2); L(10, 11, 10, 17); L(14, 11, 14, 17)
    elif name == 'contrast':
        CIRC(12, 12, 8.6); d.pieslice([px + 3.4 * k / 24, py + 3.4 * k / 24, px + 20.6 * k / 24, py + 20.6 * k / 24], start=90, end=270, fill=color)
    elif name == 'download':
        L(12, 3, 12, 15); d.polygon([px + 12 * k / 24, py + 18 * k / 24, px + 7.5 * k / 24, py + 13 * k / 24, px + 16.5 * k / 24, py + 13 * k / 24], fill=color)
        L(4, 21, 20, 21)
    elif name == 'upload':
        L(12, 21, 12, 8); d.polygon([px + 12 * k / 24, py + 4 * k / 24, px + 7.5 * k / 24, py + 9.5 * k / 24, px + 16.5 * k / 24, py + 9.5 * k / 24], fill=color)
        L(4, 3, 20, 3)
    elif name == 'fileup':
        RR(5, 3, 19, 21, 2); L(12, 16, 12, 9); d.polygon([px + 12 * k / 24, py + 6.5 * k / 24, px + 8.5 * k / 24, py + 10.5 * k / 24, px + 15.5 * k / 24, py + 10.5 * k / 24], fill=color)
    elif name == 'search':
        CIRC(10.5, 10.5, 6.5); L(15.5, 15.5, 21, 21)
    elif name == 'info':
        CIRC(12, 12, 9); L(12, 11, 12, 16); dot_at(d, (x * S + 12 * k / 24) / S, (y * S + 8 * k / 24) / S, 0.9, color)
    elif name == 'alert':
        d.polygon([px + 12 * k / 24, py + 3 * k / 24, px + 22 * k / 24, py + 20 * k / 24, px + 2 * k / 24, py + 20 * k / 24], outline=color, width=w)
        L(12, 9.5, 12, 14.5); dot_at(d, (x * S + 12 * k / 24) / S, (y * S + 17 * k / 24) / S, 0.9, color)
    elif name == 'blend':
        d.ellipse([px + 3 * k / 24, py + 3 * k / 24, px + 15 * k / 24, py + 15 * k / 24], outline=color, width=w)
        d.ellipse([px + 9 * k / 24, py + 9 * k / 24, px + 21 * k / 24, py + 21 * k / 24], outline=color, width=w)
    elif name == 'wrench':
        L(6, 18, 14.5, 9.5); L(14.5, 9.5, 17, 7)
        d.arc([px + 13 * k / 24, py + 2.5 * k / 24, px + 21.5 * k / 24, py + 11 * k / 24], start=180, end=360, fill=color, width=w)
        RR(3.6, 15.6, 8.4, 20.4, 1.5)
    elif name == 'dot':
        d.ellipse([px + 9 * k / 24, py + 9 * k / 24, px + 15 * k / 24, py + 15 * k / 24], fill=color)
    else:
        CIRC(12, 12, 8)

# ---------- 3D: математика вазы и ступицы (порт из server/scanner.mjs) ----------
def profile_interp(points, t):
    t = min(1, max(0, t))
    n = len(points)
    for i in range(n - 1):
        t0, r0 = points[i]
        t1, r1 = points[i + 1]
        if t <= t1 or i == n - 2:
            u = 0 if t1 == t0 else (t - t0) / (t1 - t0)
            u = min(1, max(0, u))
            s = 0.5 - 0.5 * math.cos(math.pi * u)
            return r0 + (r1 - r0) * s
    return points[-1][1]

VASE_PROFILE = [[0, 30], [0.04, 36], [0.10, 44], [0.30, 55], [0.44, 57], [0.58, 47], [0.68, 33], [0.78, 24], [0.88, 23], [0.96, 27], [1, 29]]
def vase_r(t):
    return profile_interp(VASE_PROFILE, t)

def hub_r(t):
    r = profile_interp([[0, 52], [0.10, 52], [0.16, 38], [0.24, 38], [0.30, 40], [0.42, 40], [0.48, 34], [0.52, 40], [0.62, 40], [0.70, 44], [0.78, 48], [0.86, 50], [0.93, 46], [1, 34]], t)
    if 0.30 < t < 0.46:
        r -= abs(math.sin(t * 34)) * 2.2
    return r

def vase_color(t, ang, rnd):
    bands = 0.5 + 0.5 * math.sin(ang * 6 + math.sin(t * 9) * 2)
    shade = 0.72 + 0.16 * t + 0.10 * bands + 0.04 * rnd
    return (0.66 * shade, 0.38 * shade, 0.30 * shade)

def hub_color(t, ang, rnd):
    g = 0.62 + 0.10 * t + 0.06 * rnd
    if 0.30 < t < 0.46:
        g -= 0.10 * abs(math.sin(t * 34))
    spoke = 0.5 + 0.5 * math.cos(ang * 8)
    shade = g + 0.05 * spoke
    return (0.62 * shade, 0.64 * shade, 0.66 * shade)

def norm3(v):
    l = math.sqrt(sum(c * c for c in v)) or 1
    return tuple(c / l for c in v)

def cross3(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

def sub3(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])

def dot3(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

class Cam:
    def __init__(self, center, dist, vw, vh, fov=45):
        d = norm3((1, 0.75, 1.15))
        self.E = tuple(center[i] + d[i] * dist for i in range(3))
        self.f = norm3(tuple(center[i] - self.E[i] for i in range(3)))
        self.r = norm3(cross3(self.f, (0, 1, 0)))
        self.u = cross3(self.r, self.f)
        self.tanF = math.tan(math.radians(fov / 2))
        self.aspect = vw / vh
        self.vw, self.vh = vw, vh
        self.center = center
        self.dist = dist
    def project(self, p):
        v = sub3(p, self.E)
        z = dot3(v, self.f); x = dot3(v, self.r); y = dot3(v, self.u)
        if z < 20:
            return None
        sx = ((x / (z * self.tanF * self.aspect)) * 0.5 + 0.5) * self.vw
        sy = (1 - ((y / (z * self.tanF)) * 0.5 + 0.5)) * self.vh
        return (sx, sy, z)
    def px_per_mm(self):
        return self.vh / (2 * self.dist * self.tanF)

def build_points(obj='vase', radial=104, rings=148, seed=7, noise=0.42):
    rnd = random.Random(seed)
    prof = vase_r if obj == 'vase' else hub_r
    colf = vase_color if obj == 'vase' else hub_color
    Hh = 182 if obj == 'vase' else 96
    pts = []
    for j in range(rings + 1):
        t = j / rings
        y = t * Hh
        base = prof(t)
        for i in range(radial + 1):
            ang = (i / radial) * math.pi * 2
            jr = (rnd.random() - 0.5) * 2 * noise
            jy = (rnd.random() - 0.5) * 2 * noise * 0.7
            r = max(1.5, base + jr)
            pts.append((math.cos(ang) * r, y + jy, math.sin(ang) * r, t, ang, rnd.random()))
    return pts

def draw_cloud(d, cam, pts, ox, oy, size=1.1):
    n_drawn = 0
    for (x, y, z, t, ang, rr) in pts:
        sp = cam.project((x, y, z))
        if not sp:
            continue
        sx, sy, depth = sp
        if not (0 <= sx <= cam.vw and 0 <= sy <= cam.vh):
            continue
        c = vase_color(t, ang, rr)
        col = (int(c[0] * 255), int(c[1] * 255), int(c[2] * 255))
        fade = max(0.35, min(1, 1.15 - depth / (cam.dist * 2.2)))
        col = mix(C['vp'], col, fade)
        r = size * (0.75 + 0.5 * (depth / cam.dist))
        dot_at(d, ox + sx, oy + sy, r, col)
        n_drawn += 1
    return n_drawn

def build_mesh(obj='vase', radial=76, rings=108):
    prof = vase_r if obj == 'vase' else hub_r
    colf = vase_color if obj == 'vase' else hub_color
    Hh = 182 if obj == 'vase' else 96
    rnd = random.Random(3)
    verts = []
    vcol = []
    for j in range(rings + 1):
        t = j / rings
        for i in range(radial + 1):
            ang = (i / radial) * math.pi * 2
            verts.append((math.cos(ang) * prof(t), t * Hh, math.sin(ang) * prof(t)))
            c = colf(t, ang, rnd.random())
            vcol.append(c)
    tris = []
    ring = radial + 1
    for j in range(rings):
        for i in range(radial):
            a = j * ring + i; b = j * ring + i + 1; c = (j + 1) * ring + i + 1; e = (j + 1) * ring + i
            tris.append((a, b, c)); tris.append((a, c, e))
    return verts, vcol, tris, Hh

def draw_mesh_shaded(d, cam, verts, vcol, tris, ox, oy, sel_fn=None, base_neutral=(196, 198, 204), texture=False):
    E = cam.E
    painted = []
    for (a, b, c) in tris:
        va, vb, vc = verts[a], verts[b], verts[c]
        n = norm3(cross3(sub3(vb, va), sub3(vc, va)))
        centroid = tuple((va[k] + vb[k] + vc[k]) / 3 for k in range(3))
        view = norm3(sub3(E, centroid))
        if dot3(n, view) <= 0.02:
            continue
        sp0 = cam.project(va); sp1 = cam.project(vb); sp2 = cam.project(vc)
        if not (sp0 and sp1 and sp2):
            continue
        depth = (sp0[2] + sp1[2] + sp2[2]) / 3
        painted.append((depth, (sp0, sp1, sp2), n, centroid, (a, b, c)))
    painted.sort(key=lambda t: -t[0])
    L = norm3((1.2, 2, 1.4))
    for depth, (p0, p1, p2), n, centroid, (ia, ib, ic) in painted:
        diff = max(0, dot3(n, L))
        amb = 0.38 + 0.14 * (0.5 + 0.5 * n[1])
        inten = min(1.15, amb + 0.62 * diff)
        if texture:
            cr = (vcol[ia][0] + vcol[ib][0] + vcol[ic][0]) / 3
            cg = (vcol[ia][1] + vcol[ib][1] + vcol[ic][1]) / 3
            cb = (vcol[ia][2] + vcol[ib][2] + vcol[ic][2]) / 3
            col = (min(255, cr * 255 * inten), min(255, cg * 255 * inten), min(255, cb * 255 * inten))
        else:
            col = mix(C['vp'], tuple(min(255, int(v * inten)) for v in base_neutral), 0.92)
        if sel_fn and sel_fn(centroid):
            col = mix(col, C['accent'], 0.55)
            col = mix(col, (255, 255, 255), 0.08 * inten)
        fade = max(0.3, min(1, 1.18 - depth / (cam.dist * 2.4)))
        col = mix(C['vp'], col, fade)
        pts = [(ox + p0[0]) * S, (oy + p0[1]) * S, (ox + p1[0]) * S, (oy + p1[1]) * S, (ox + p2[0]) * S, (oy + p2[1]) * S]
        d.polygon(pts, fill=col)

def draw_floor_grid(d, cam, ox, oy, half=200, step=50):
    for k in range(-half, half + 1, step):
        for axis in (0, 1):
            segs = []
            p0 = (k, 0, -half) if axis == 0 else (-half, 0, k)
            p1 = (k, 0, half) if axis == 0 else (half, 0, k)
            a = cam.project(p0); b = cam.project(p1)
            if a and b:
                col = over(C['vp'], C['tx1'], 0.10 if k % 100 == 0 else 0.055)
                ln(d, ox + a[0], oy + a[1], ox + b[0], oy + b[1], col, 1)

def draw_ruler(d, cam, ox, oy, vw, vh, tokens=None):
    t = tokens or C
    rw = 44
    d.rectangle([ox * S, oy * S, (ox + rw) * S, (oy + vh) * S], fill=over(t['bg0'], t['bg1'], 0.0))
    ln(d, ox + rw, oy, ox + rw, oy + vh, LINE, 1)
    ppm = cam.px_per_mm()
    floor = cam.project((cam.center[0], 0, cam.center[2]))
    fy = floor[1] if floor else vh / 2
    step_mm = 10
    while step_mm * ppm < 26:
        step_mm *= 2
    minor = step_mm / 5
    d.font = None
    y = fy % (step_mm * ppm)
    k = -int(fy // (step_mm * ppm))
    yy = y
    while yy < vh:
        if yy >= 0:
            ln(d, ox + rw - 5, oy + yy, ox + rw - 1, oy + yy, t['tx3'], 1)
            T(d, (ox + 3, oy + yy - 12), str(abs(k * step_mm)), 9, 400, t['tx3'], 'jb')
        k += 1
        yy += step_mm * ppm
    myy = fy % (minor * ppm)
    while myy < vh:
        if myy >= 0:
            ln(d, ox + rw - 2.5, oy + myy, ox + rw - 1, oy + myy, over(t['bg0'], t['tx3'], 0.4), 1)
        myy += minor * ppm
    if 0 <= fy <= vh:
        ln(d, ox, oy + fy, ox + rw - 1, oy + fy, t['accent'], 1)

# ---------- Оболочка ----------
SB_W, TB_H, ST_H = 248, 56, 28

def chrome(d, active, title, sub, tokens=None, lines=None, build_sha='2f7bb6c'):
    t = tokens or C
    if lines is None:
        lines = (over(t['bg1'], t['tx1'], 0.08), over(t['bg1'], t['tx1'], 0.16))
    line, line2 = lines
    # sidebar
    d.rectangle([0, 0, SB_W * S, CH], fill=t['bg0'])
    ln(d, SB_W, 0, SB_W, H, line)
    # brand
    rrect(d, (20, 18, 46, 44), 8, fill=t['bg3'], outline=line2)
    icon(d, 'scan', 24, 22, 16, t['accent'])
    T(d, (56, 20), 'Sense Studio', 15, 600, t['tx1'])
    T(d, (56, 40), '3D-сканер · редактор', 11, 400, t['tx3'], 'jb')
    # sections + nav
    T(d, (20, 78), 'Рабочее пространство', 11, 400, t['tx3'])
    items = [('scan', 'Сканер', 'scan'), ('editor', 'Редактор', 'pen'), ('library', 'Библиотека', 'folder')]
    y = 100
    for id_, label, ic in items:
        a = id_ == active
        if a:
            rrect(d, (12, y, 236, y + 34), 8, fill=t['bg2'], outline=line)
        icon(d, ic, 20, y + 9, 16, t['accent'] if a else t['tx3'])
        T(d, (46, y + 8), label, 14, 400, t['tx1'] if a else t['tx2'])
        y += 38
    T(d, (20, y + 14), 'Прибор', 11, 400, t['tx3'])
    y += 34
    for id_, label, ic in [('hardware', 'Подключение', 'cable'), ('settings', 'Настройки', 'gear')]:
        a = id_ == active
        if a:
            rrect(d, (12, y, 236, y + 34), 8, fill=t['bg2'], outline=line)
        icon(d, ic, 20, y + 9, 16, t['accent'] if a else t['tx3'])
        T(d, (46, y + 8), label, 14, 400, t['tx1'] if a else t['tx2'])
        y += 38
    # update btn
    ub_y = 800
    upd = 'Обновление готово · adef74b'
    rrect(d, (12, ub_y, 236, ub_y + 34), 8, fill=t['bg2'], outline=over(t['bg0'], t['accent'], 0.35))
    icon(d, 'refresh', 20, ub_y + 9, 16, t['accent'])
    T(d, (46, ub_y + 8), upd, 14, 400, t['accent'])
    # foot
    ln(d, 12, 838, 236, 838, line)
    dot_at(d, 24, 857, 3.5, t['ok'])
    T(d, (36, 850), 'Сканер: демо-сканер', 12, 400, t['tx2'])
    T(d, (12, 872), f'v0.2.0 · {build_sha} · офлайн', 11, 400, t['tx3'], 'jb')
    # topbar
    d.rectangle([SB_W * S, 0, CW, TB_H * S], fill=t['bg1'])
    ln(d, SB_W, TB_H, W, TB_H, line)
    T(d, (264, 12), title, 16, 600, t['tx1'])
    T(d, (264, 32), sub, 13, 400, t['tx3'])
    # chip
    chip_w = 30 + TW(d, 'Сканер: демо-сканер', 13) + 26
    cx1 = 1600 - 16 - 3 * 32 - 12
    cx0 = cx1 - chip_w
    rrect(d, (cx0, 13, cx1, 43), 8, fill=t['bg2'], outline=line)
    dot_at(d, cx0 + 14, 28, 3, t['ok'])
    icon(d, 'usb', cx0 + 22, 21, 14, t['tx3'])
    T(d, (cx0 + 42, 20), 'Сканер: демо-сканер', 13, 500, t['tx1'])
    for i, (ic, tt) in enumerate([('panel', 'Панель'), ('sun', 'Тема'), ('gear', 'Настройки')]):
        bx = 1600 - 16 - 32 * (i + 1) - 8 * i
        rrect(d, (bx, 12, bx + 32, 44), 8)
        icon(d, ic, bx + 8, 20, 16, t['tx2'])
    # statusbar
    d.rectangle([0, (H - ST_H) * S, CW, CH], fill=t['bg1'])
    ln(d, 0, H - ST_H, W, H - ST_H, line)
    return (SB_W, TB_H)

def statusbar(d, parts_left, parts_right, tokens=None):
    t = tokens or C
    y = H - ST_H + 8
    x = 12
    for p in parts_left:
        if p == '|':
            ln(d, x + 4, y + 2, x + 4, y + 12, LINE2)
            x += 18
        else:
            x = T(d, (x, y), p, 11.5 if False else 12, 400, t['tx3'], 'jb') + 8
    x = W - 12
    for p in reversed(parts_right):
        if p == '|':
            x -= 18
            ln(d, x + 4, y + 2, x + 4, y + 12, LINE2)
        else:
            w = TW(d, p, 12, 400, 'jb')
            x -= w
            T(d, (x, y), p, 12, 400, t['tx3'], 'jb')
            x -= 8

# ---------- Виджеты панелей ----------
def card_box(d, x0, y0, x1, y1, tokens=None, outline=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y1), 14, fill=t['bg2'], outline=outline or line_of(t))

def line_of(t):
    return over(t['bg1'], t['tx1'], 0.08)

def line2_of(t):
    return over(t['bg1'], t['tx1'], 0.16)

def card_title(d, x, y, ic, label, tokens=None, side=None):
    t = tokens or C
    icon(d, ic, x, y + 1, 15, t['tx3'])
    T(d, (x + 23, y), label, 13, 400, t['tx2'])
    if side:
        T(d, (side[0], y), side[1], 11, 400, t['tx3'], 'jb')

def slider(d, x0, y, x1, value_01, tokens=None):
    t = tokens or C
    ln(d, x0, y, x1, y, line2_of(t), 4)
    thumb_x = x0 + (x1 - x0) * value_01
    dot_at(d, thumb_x, y, 7, t['accent'])

def toggle(d, x, y, on, tokens=None):
    t = tokens or C
    rrect(d, (x, y, x + 34, y + 20), 10, fill=t['accent'] if on else line2_of(t))
    dot_at(d, x + (28 if on else 10), y + 10, 7, t['accent_ink'] if on else t['tx1'])

def select_box(d, x0, y0, x1, label, tokens=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y0 + 34), 8, fill=t['bg1'], outline=line2_of(t))
    T(d, (x0 + 10, y0 + 8), label, 13, 400, t['tx1'])
    icon(d, 'chev', x1 - 20, y0 + 9, 14, t['tx3'])
    # chev должен смотреть вниз
    return

def segmented(d, x0, y0, x1, options, active_idx, tokens=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y0 + 32), 8, fill=t['bg1'], outline=line_of(t))
    n = len(options)
    cw = (x1 - x0 - 4) / n
    for i, o in enumerate(options):
        bx = x0 + 2 + i * cw
        if i == active_idx:
            rrect(d, (bx + 1, y0 + 2, bx + cw - 1, y0 + 30), 6, fill=t['bg3'])
        # центрируем текст
        tw = TW(d, o, 12, 400)
        T(d, (bx + (cw - tw) / 2, y0 + 8), o, 12, 400, t['tx1'] if i == active_idx else t['tx3'])

def btn_box(d, x0, y0, x1, y1, label, kind='default', tokens=None, ico=None, size=13):
    t = tokens or C
    r = 10 if (y1 - y0) <= 40 else 12
    if kind == 'primary':
        rrect(d, (x0, y0, x1, y1), r, fill=t['btn_bg'])
        fg = t['btn_tx']
    elif kind == 'danger':
        rrect(d, (x0, y0, x1, y1), r, outline=line2_of(t))
        fg = t['err']
    elif kind == 'accent':
        rrect(d, (x0, y0, x1, y1), r, fill=t['accent'])
        fg = t['accent_ink']
    else:
        rrect(d, (x0, y0, x1, y1), r, outline=line2_of(t))
        fg = t['tx1']
    tw = TW(d, label, size, 500)
    tx = (x0 + x1 - tw) / 2
    if ico:
        tw += 23
        tx = (x0 + x1 - tw) / 2
        icon(d, ico, tx, y0 + (y1 - y0) / 2 - 7.5, 15, fg)
        tx += 23
    T(d, (tx, y0 + (y1 - y0 - size) / 2 + 1), label, size, 500, fg)

def input_box(d, x0, y0, x1, value, tokens=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y0 + 34), 8, fill=t['bg1'], outline=line2_of(t))
    T(d, (x0 + 10, y0 + 8), value, 13, 400, t['tx1'])

def stat_cell(d, x0, y0, x1, y1, k, v, tokens=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y1), 8, fill=t['bg1'], outline=line_of(t))
    T(d, (x0 + 10, y0 + 7), k, 11, 400, t['tx3'])
    T(d, (x0 + 10, y0 + 22), v, 15, 400, t['tx1'], 'jb')

def code_box(d, x0, y0, x1, y1, lines_, tokens=None):
    t = tokens or C
    rrect(d, (x0, y0, x1, y1), 8, fill=t['bg1'], outline=line_of(t))
    yy = y0 + 10
    for l in lines_:
        T(d, (x0 + 12, yy), l, 12, 400, t['tx2'], 'jb')
        yy += 19
    return yy

def badge_box(d, x0, y0, text, kind='ok', tokens=None):
    t = tokens or C
    col = t['ok'] if kind == 'ok' else (t['err'] if kind == 'err' else t['accent'])
    w = TW(d, text, 11.5, 400, 'jb') + 16
    rrect(d, (x0, y0, x0 + w, y0 + 22), 6, outline=over(t['bg2'], col, 0.4))
    T(d, (x0 + 8, y0 + 4), text, 11.5, 400, col, 'jb')
    return w

# ---------- Экран сканера ----------
def view_scan(img):
    d = ImageDraw.Draw(img)
    chrome(d, 'scan', 'Сканер', 'живой облак точек и сессия съёмки')
    vx0, vy0, vx1, vy1 = SB_W, TB_H, 1600 - 304, H - ST_H
    vw, vh = vx1 - vx0, vy1 - vy0
    d.rectangle([vx0 * S, vy0 * S, vx1 * S, vy1 * S], fill=C['vp'])
    cam = Cam((0, 91, 0), 365, vw, vh)
    draw_floor_grid(d, cam, vx0, vy0)
    pts = build_points('vase', 104, 148, seed=4821, noise=0.42)
    draw_cloud(d, cam, pts, vx0, vy0)
    draw_ruler(d, cam, vx0, vy0, vw, vh)
    # тулбар
    cx = vx0 + 48
    for label, ic, act in [('Облако', 'scan', True), ('Поверхность', 'layers', False), ('Текстура', 'brush', False)]:
        w = TW(d, label, 12, 500) + 34
        rrect(d, (cx, 68, cx + w, 98), 8, fill=over(C['vp'], C['bg0'], 0.78), outline=over(C['vp'], C['accent'], 0.4) if act else LINE)
        icon(d, ic, cx + 9, 76, 14, C['accent'] if act else C['tx2'])
        T(d, (cx + 28, 75), label, 12, 500, C['accent'] if act else C['tx2'])
        cx += w + 6
    cx += 10
    for label, ic, act in [('Сетка', 'grid', True), ('В кадр', 'maximize', False)]:
        w = TW(d, label, 12, 500) + 34
        rrect(d, (cx, 68, cx + w, 98), 8, fill=over(C['vp'], C['bg0'], 0.78), outline=LINE)
        icon(d, ic, cx + 9, 76, 14, C['accent'] if act else C['tx2'])
        T(d, (cx + 28, 75), label, 12, 500, C['accent'] if act else C['tx2'])
        cx += w + 6
    # лазерная линия на 62%
    prog = 0.62
    sp = cam.project((0, 182 * prog, 0))
    if sp:
        ly = vy0 + sp[1]
        for i, alpha in ((5, 0.12), (3, 0.22), (1.2, 0.9)):
            ln(d, vx0 + 44, ly - i / 2, vx1, ly - i / 2, over(C['vp'], C['accent'], alpha), max(1, int(i)))
        lw = TW(d, 'проход 4/6', 11, 400, 'jb') + 18
        rrect(d, (vx1 - lw - 12, ly - 26, vx1 - 12, ly - 6), 6, fill=over(C['vp'], C['bg0'], 0.8), outline=over(C['vp'], C['accent'], 0.3))
        T(d, (vx1 - lw - 3, ly - 22), 'проход 4/6', 11, 400, C['accent'], 'jb')
    # панель
    px0, px1 = 1296 + 14, 1600 - 14
    # 1. камера глубины
    card_box(d, px0, 72, px1, 267)
    card_title(d, px0 + 12, 84, 'camera', 'Камера глубины', side=(px1 - 60, 'съёмка'))
    cy0, cy1 = 111, 239
    rrect(d, (px0 + 12, cy0, px1 - 12, cy1), 8, fill=C['vp'], outline=LINE)
    rndn = random.Random(5)
    for _ in range(240):
        dot_at(d, px0 + 12 + rndn.random() * (px1 - px0 - 24), cy0 + rndn.random() * (cy1 - cy0), 0.6, over(C['vp'], C['tx3'], 0.16))
    radii = [vase_r(k / 64) * 2 for k in range(65)]
    maxr = max(radii) * 1.15
    Hh = 182
    scy = (cy1 - cy0 - 16) / Hh
    ccx = (px0 + px1) / 2
    poly = []
    for i, r in enumerate(radii):
        y = cy1 - 8 - i / 64 * Hh * scy
        poly.append((ccx + r / maxr * 46, y))
    for i in reversed(range(65)):
        y = cy1 - 8 - i / 64 * Hh * scy
        poly.append((ccx - radii[i] / maxr * 46, y))
    d.polygon([(x * S, y * S) for x, y in poly], fill=over(C['vp'], (160, 160, 170), 0.25), outline=over(C['vp'], C['tx3'], 0.7))
    lly = cy1 - 8 - prog * Hh * scy
    ln(d, px0 + 18, lly, px1 - 18, lly, C['accent'], 2)
    T(d, (px0 + 20, lly - 14), '113 мм', 10, 400, C['accent'], 'jb')
    # 2. съёмка
    card_box(d, px0, 279, px1, 597)
    card_title(d, px0 + 12, 291, 'sliders', 'Съёмка')
    T(d, (px0 + 12, 315), 'Объект съёмки', 12, 400, C['tx3'])
    select_box(d, px0 + 12, 333, px1 - 12, 'Ваза «Астра» · 182 мм')
    T(d, (px0 + 12, 381), 'Качество', 12, 400, C['tx3'])
    segmented(d, px0 + 12, 399, px1 - 12, ['Черновое', 'Стандарт', 'Высокое'], 1)
    for i, (lab, val, frac) in enumerate([('Шум датчика', '0.42 мм', 0.21), ('Пропуски', '5 %', 0.2), ('Плотность точек', '×1.0', 0.33)]):
        yy = 447 + i * 46
        T(d, (px0 + 12, yy), lab, 12, 400, C['tx3'])
        T(d, (px1 - 12 - TW(d, val, 12, 400, 'jb'), yy), val, 12, 400, C['tx2'], 'jb')
        slider(d, px0 + 12, yy + 20, px1 - 12, frac)
    toggle(d, px0 + 12, 585 - 22, True)
    T(d, (px0 + 56, 585 - 21), 'Захват текстуры', 13, 400, C['tx1'])
    T(d, (px0 + 56, 585 - 4), 'цвета вершин из RGB-камеры', 11.5, 400, C['tx3'])
    T(d, (px0 + 12, 631), 'Ракурс объекта', 12, 400, C['tx3'])
    w_other = TW(d, 'Другой', 12, 500) + 30
    btn_box(d, px1 - 12 - w_other, 623, px1 - 12, 649, 'Другой', 'default', ico='refresh', size=12)
    T(d, (px0 + 12, 663), 'Seed', 12, 400, C['tx3'])
    T(d, (px0 + 52, 663), '#482913', 12, 400, C['tx2'], 'jb')
    # 3. сессия
    card_box(d, px0, 609, px1, 852)
    card_title(d, px0 + 12, 621, 'play', 'Сессия')
    btn_box(d, px0 + 12, 645, px1 - 12, 689, 'Остановить', 'danger', ico='stop', size=14)
    T(d, (px0 + 12, 705), 'Сканирование — проход 4 из 6', 13, 400, C['tx2'])
    icon(d, 'refresh', px1 - 24, 706, 13, C['accent'])
    rrect(d, (px0 + 12, 725, px1 - 12, 731), 3, fill=LINE2)
    rrect(d, (px0 + 12, 725, px0 + 12 + (px1 - px0 - 24) * prog, 731), 3, fill=C['accent'])
    stat_cell(d, px0 + 12, 743, px0 + (px1 - px0) / 2 - 4, 783, 'Точек получено', '26 040')
    stat_cell(d, px0 + (px1 - px0) / 2 + 4, 743, px1 - 12, 783, 'Время', '8 с')
    T(d, (px0 + 12, 795), 'Пробел — начать или остановить. В предпросмотре', 12, 400, C['tx3'])
    T(d, (px0 + 12, 811), 'работает демонстрационный сканер, на машине со', 12, 400, C['tx3'])
    T(d, (px0 + 12, 827), 'сканером — реальное устройство.', 12, 400, C['tx3'])
    statusbar(d, ['нет меша', '|', '—', '|', '—'], ['60 fps', '|', 'сервер: демо · сборка 2f7bb6c'])

# ---------- Экран редактора ----------
def view_editor(img):
    d = ImageDraw.Draw(img)
    chrome(d, 'editor', 'Редактор', 'выделение, правки поверхности, экспорт')
    # рельс
    d.rectangle([SB_W * S, TB_H * S, (SB_W + 48) * S, (H - ST_H) * S], fill=C['bg0'])
    ln(d, SB_W + 48, TB_H, SB_W + 48, H - ST_H, LINE)
    tools = [('pointer', True), ('brush', False), ('crop', False), ('move', False), ('ruler', False)]
    ty = TB_H + 10
    for ic, act in tools:
        if act:
            rrect(d, (SB_W + 7, ty, SB_W + 41, ty + 34), 9, fill=C['bg3'], outline=LINE)
        icon(d, ic, SB_W + 16, ty + 9, 16, C['accent'] if act else C['tx2'])
        ty += 38
    ty += 6
    ln(d, SB_W + 12, ty, SB_W + 36, ty, LINE2)
    ty += 12
    for ic in ('trash', 'contrast', 'maximize'):
        icon(d, ic, SB_W + 16, ty + 9, 16, C['tx2'])
        ty += 38
    vx0, vy0, vx1, vy1 = SB_W + 48, TB_H, 1600 - 312, H - ST_H
    vw, vh = vx1 - vx0, vy1 - vy0
    d.rectangle([vx0 * S, vy0 * S, vx1 * S, vy1 * S], fill=C['vp'])
    cam = Cam((0, 91, 0), 365, vw, vh)
    draw_floor_grid(d, cam, vx0, vy0)
    verts, vcol, tris, objh = build_mesh('vase', 64, 92)
    def sel(c):
        x, y, z = c
        return 70 <= y <= 112 and -0.4 <= math.atan2(z, x) <= 0.5
    draw_mesh_shaded(d, cam, verts, vcol, tris, vx0, vy0, sel_fn=sel, texture=True)
    draw_ruler(d, cam, vx0, vy0, vw, vh)
    cx = vx0 + 12
    for label, ic, act in [('Точки', 'scan', False), ('Каркас', 'grid', False), ('Поверхность', 'layers', True), ('Текстура', 'brush', False)]:
        w = TW(d, label, 12, 500) + 34
        rrect(d, (cx, 68, cx + w, 98), 8, fill=over(C['vp'], C['bg0'], 0.78), outline=over(C['vp'], C['accent'], 0.4) if act else LINE)
        icon(d, ic, cx + 9, 76, 14, C['accent'] if act else C['tx2'])
        T(d, (cx + 28, 75), label, 12, 500, C['accent'] if act else C['tx2'])
        cx += w + 6
    cx += 10
    for label, ic, act in [('Сетка поверх', 'wand', False), ('Стол', 'grid', True), ('В кадр', 'maximize', False)]:
        w = TW(d, label, 12, 500) + 34
        rrect(d, (cx, 68, cx + w, 98), 8, fill=over(C['vp'], C['bg0'], 0.78), outline=LINE)
        icon(d, ic, cx + 9, 76, 14, C['accent'] if act else C['tx2'])
        T(d, (cx + 28, 75), label, 12, 500, C['accent'] if act else C['tx2'])
        cx += w + 6
    px0, px1 = 1288 + 14, 1600 - 14
    # сцена
    card_box(d, px0, 72, px1, 352)
    card_title(d, px0 + 12, 84, 'package', 'Сцена', side=(px1 - 26, ''))
    icon(d, 'pen', px1 - 26, 85, 14, C['tx3'])
    input_box(d, px0 + 12, 106, px1 - 12, 'Ваза «Астра» — скан 28.11')
    ys = 152
    for row in [('Вершины', '7 081', 'Треугольники', '12 021'), ('Дыры', '0', 'Детали', '1'), ('Высота', '182 мм', 'Объём', '975 см³')]:
        stat_cell(d, px0 + 12, ys, px0 + (px1 - px0) / 2 - 4, ys + 44, row[0], row[1])
        stat_cell(d, px0 + (px1 - px0) / 2 + 4, ys, px1 - 12, ys + 44, row[2], row[3])
        ys += 52
    icon(d, 'refresh', px0 + 18, ys + 4, 16, C['tx2'])
    icon(d, 'upload', px0 + 42, ys + 4, 16, C['tx3'])
    T(d, (px1 - 12 - TW(d, 'выбрано 512 верш.', 12, 400, 'jb'), ys + 6), 'выбрано 512 верш.', 12, 400, C['tx2'], 'jb')
    # выделение
    card_box(d, px0, 364, px1, 560)
    card_title(d, px0 + 12, 376, 'wand', 'Выделение')
    T(d, (px0 + 12, 400), 'Радиус кисти', 12, 400, C['tx3'])
    T(d, (px1 - 12 - TW(d, '26 px', 12, 400, 'jb'), 400), '26 px', 12, 400, C['tx2'], 'jb')
    slider(d, px0 + 12, 420, px1 - 12, 0.22)
    bx = px0 + 12
    for lab, ic in [('Расширить', 'dot'), ('Сузить', None), ('Инверт', None), ('Снять', None)]:
        w = TW(d, lab, 12, 500) + (20 if ic else 16)
        btn_box(d, bx, 436, bx + w, 464, lab, 'default', ico=ic, size=12)
        bx += w + 6
    rrect(d, (px0 + 12, 476, px1 - 12, 512), 10, outline=LINE)
    icon(d, 'trash', px0 + (px1 - px0) / 2 - 52, 487, 15, over(C['bg2'], C['err'], 0.45))
    T(d, (px0 + (px1 - px0) / 2 - 30, 486), 'Удалить выделенное', 13, 500, over(C['bg2'], C['err'], 0.45))
    # правки
    card_box(d, px0, 572, px1, 852)
    card_title(d, px0 + 12, 584, 'wrench', 'Правки')
    rows = [('blend', 'Сгладить', '×2'), ('dot', 'Заплатить дыры', '0'), ('crop', 'Убрать мелкое', '60 тр.'), ('grid', 'Упростить', '50 %'), ('combine' if False else 'blend', 'Сварить дубли вершин', None), ('gear', 'Центрировать и на стол', None)]
    yy = 608
    for ic, lab, val in rows[:4]:
        rrect(d, (px0 + 12, yy, px0 + 178, yy + 28), 8, outline=line2_of(C))
        icon(d, ic, px0 + 20, yy + 7, 14, C['tx3'])
        T(d, (px0 + 40, yy + 6), lab, 13, 500, C['tx1'])
        if val:
            rrect(d, (px0 + 186, yy, px1 - 12, yy + 28), 8, fill=C['bg1'], outline=line_of(C))
            vw_ = TW(d, val, 12, 400, 'jb')
            T(d, ((px0 + 186 + px1 - 12 - vw_) / 2, yy + 6), val, 12, 400, C['tx2'], 'jb')
        yy += 36
    for ic, lab, val in rows[4:]:
        rrect(d, (px0 + 12, yy, px1 - 12, yy + 28), 8, outline=line2_of(C))
        icon(d, ic, px0 + 20, yy + 7, 14, C['tx3'])
        T(d, (px0 + 40, yy + 6), lab, 13, 500, C['tx1'])
        yy += 36
    # экспорт — за сгибом, рисуем частично
    card_box(d, px0, 864, px1, 872)
    statusbar(d, ['7 081 верш · 12 021 трег', '|', '96 × 182 × 96 мм', '|', 'объём 975 см³'], ['60 fps', '|', 'сервер: демо · сборка 2f7bb6c'])

# ---------- Библиотека ----------
def view_library(img):
    d = ImageDraw.Draw(img)
    chrome(d, 'library', 'Библиотека', 'сохранённые сканы на сервере студии')
    ix0, ix1 = 344, 1504
    T(d, (ix0, 84), 'Библиотека сканов', 22, 600, C['tx1'])
    T(d, (ix0, 118), 'Сессии сохраняются на сервере студии, рядом с ней же лежат мешы. Открывайте, экспортируйте, удаляйте.', 13, 400, C['tx2'])
    input_box(d, ix0, 152, ix0 + 260, 'Поиск по имени')
    select_box(d, ix0 + 272, 152, ix0 + 472, 'Сначала новые')
    w_imp = TW(d, 'Импорт файла', 13, 500) + 42
    btn_box(d, ix1 - w_imp, 152, ix1, 186, 'Импорт файла', 'default', ico='fileup')
    # карточки
    scans = [
        ('Ваза «Астра» — демо', '7 081 верш · 12 021 трег', 'vase', (4821, True)),
        ('Ступица «Шестерня-М»', '4 609 верш · 7 882 трег', 'hub', (77, True)),
        ('Ваза — черновое', '1 940 верш · 3 198 трег', 'vase', (12, False)),
        ('Ступица — крупно', '6 102 верш · 10 440 трег', 'hub', (901, False)),
    ]
    gx = ix0
    gy = 210
    for name, meta, obj, (seed, textured) in scans:
        card_box(d, gx, gy, gx + 236, gy + 246, outline=LINE2)
        th_h = 147
        d.rectangle([(gx + 1) * S, (gy + 1) * S, (gx + 235) * S, (gy + th_h) * S], fill=C['vp'])
        objh = 182 if obj == 'vase' else 96
        camt = Cam((0, objh / 2, 0), 300, 234, th_h - 2)
        pts = build_points(obj, 44, 58, seed=seed, noise=0.9)
        draw_cloud(d, camt, pts, gx + 1, gy + 1, size=0.8)
        yy = gy + th_h + 10
        T(d, (gx + 12, yy), name, 14, 500, C['tx1'])
        T(d, (gx + 12, yy + 22), meta + ' · 28 ноя', 11.5, 400, C['tx3'], 'jb')
        w_open = TW(d, 'Открыть', 12, 500) + 30
        btn_box(d, gx + 12, gy + 202, gx + 12 + w_open, gy + 228, 'Открыть', 'primary', ico='pen', size=12)
        for i, ic in enumerate(['download', 'pen', 'trash']):
            icon(d, ic, gx + 12 + w_open + 18 + i * 30, gy + 207, 16, C['err'] if ic == 'trash' else C['tx2'])
        gx += 248
    statusbar(d, ['нет меша', '|', '—', '|', '—'], ['60 fps', '|', 'сервер: демо · сборка 2f7bb6c'])

# ---------- Подключение ----------
def view_hardware(img):
    d = ImageDraw.Draw(img)
    chrome(d, 'hardware', 'Подключение', 'бэкенды, USB-устройства, установщики')
    ix0, ix1 = 344, 1504
    T(d, (ix0, 84), 'Подключение сканера', 22, 600, C['tx1'])
    T(d, (ix0, 118), 'Sense Studio работает там, где воткнут сканер: сервер общается с устройством напрямую, браузер — пульт. Ни VPN, ни учётной записи производителя не нужно.', 13, 400, C['tx2'])
    # баннер
    card_box(d, ix0, 152, ix1, 200)
    icon(d, 'info', ix0 + 16, 168, 15, C['tx3'])
    T(d, (ix0 + 42, 166), '3D-камера не найдена на этой машине — студия работает с демонстрационным сканером', 13, 400, C['tx2'])
    badge_box(d, ix1 - 90, 165, 'демо', 'accent')
    # источники данных
    card_box(d, ix0, 212, ix1, 404)
    card_title(d, ix0 + 12, 224, 'gear', 'Источники данных')
    ty = 252
    T(d, (ix0 + 12, ty), 'Бэкенд', 11.5, 400, C['tx3'], 'jb'); T(d, (ix0 + 180, ty), 'Устройство', 11.5, 400, C['tx3'], 'jb'); T(d, (ix1 - 100, ty), 'Статус', 11.5, 400, C['tx3'], 'jb')
    ty += 26
    rows = [
        ('OpenNI2', '3D Systems Sense (1-е поколение) · PrimeSense', 'libOpenNI2 не найдена. Linux: пакет openni2 или сборка в /opt/OpenNI2', False),
        ('librealsense2', '3D Systems Sense 2 · Intel RealSense SR300/R200', 'librealsense2 не найдена. Linux: apt install librealsense2-dev', False),
        ('Демо-сканер', 'Синтез облака точек', 'Всегда доступен. Генерирует скан заданного объекта', True),
    ]
    for name, dev, det, ok in rows:
        T(d, (ix0 + 12, ty + 8), name, 13, 500, C['tx1'])
        T(d, (ix0 + 180, ty + 8), dev, 13, 400, C['tx2'])
        T(d, (ix0 + 180, ty + 28), det, 12, 400, C['tx3'])
        badge_box(d, ix1 - 100, ty + 6, 'готов' if ok else 'не найден', 'ok' if ok else 'err')
        ty += 52
        if ok is False:
            ln(d, ix0 + 12, ty - 4, ix1 - 12, ty - 4, LINE)
    # usb
    card_box(d, ix0, 416, ix1, 520)
    card_title(d, ix0 + 12, 428, 'usb', 'USB-устройства')
    w_ref = TW(d, 'Проверить снова', 12, 500) + 40
    btn_box(d, ix1 - 12 - w_ref, 424, ix1 - 12, 450, 'Проверить снова', 'default', ico='refresh', size=12)
    T(d, (ix0 + 12, 456), 'USB-устройства не найдены. Вставьте сканер и нажмите «Проверить снова».', 13, 400, C['tx3'])
    T(d, (ix0 + 12, 486), 'Sense 1 · PrimeSense — VID 1d27     Sense 2 · RealSense SR300/R200 — VID 8086, PID 0b48 / 0b80', 12, 400, C['tx3'], 'jb')
    # установщики
    card_box(d, ix0, 532, ix1, 726)
    card_title(d, ix0 + 12, 544, 'download', 'Установить Sense Studio на другой компьютер')
    T(d, (ix0 + 12, 568), 'Скрипт сам поставит Node.js, скачает приложение с GitHub, установит зависимости, запустит студию и откроет', 13, 400, C['tx2'])
    T(d, (ix0 + 12, 586), 'браузер. Повторный запуск — это обновление до последнего коммита.', 13, 400, C['tx2'])
    btn_box(d, ix0 + 12, 604, ix0 + 12 + 210, 640, 'Установщик Linux (.sh)', 'primary', ico='download')
    btn_box(d, ix0 + 234, 604, ix0 + 234 + 224, 640, 'Установщик Windows (.cmd)', 'primary', ico='download')
    T(d, (ix0 + 12, 656), 'Linux — одной строкой из терминала', 12, 400, C['tx3'])
    code_box(d, ix0 + 12, 674, ix1 - 12, 714, ['curl -fsSL https://raw.githubusercontent.com/danilka-revin/micro-pide/main/public/install/sense-studio-linux.sh -o sense-studio-linux.sh && bash sense-studio-linux.sh'])
    # инструкции
    card_box(d, ix0, 738, ix1, 872)
    card_title(d, ix0 + 12, 750, 'folder', 'Как подключить реальный сканер')
    segmented(d, ix0 + 12, 774, ix0 + 332, ['Sense 1 · PrimeSense', 'Sense 2 · RealSense'], 0)
    dot_at(d, ix0 + 24, 830, 11, C['bg1'])
    d.ellipse([(ix0 + 24 - 11) * S, (830 - 11) * S, (ix0 + 24 + 11) * S, (830 + 11) * S], outline=line2_of(C), width=S)
    T(d, (ix0 + 21, 824), '1', 11.5, 400, C['tx2'], 'jb')
    T(d, (ix0 + 50, 818), 'Поставьте OpenNI2', 13.5, 500, C['tx1'])
    T(d, (ix0 + 50, 838), 'Linux: пакет openni2 или сборка OpenNI 2.2 (install.sh создаст libOpenNI2.so в /usr/lib). Windows: установщик в Program Files.', 13, 400, C['tx2'])
    statusbar(d, ['нет меша', '|', '—', '|', '—'], ['60 fps', '|', 'сервер: демо · сборка 2f7bb6c'])

# ---------- Настройки (светлая тема) ----------
def view_settings(img):
    t = CL
    line, line2 = line_of(t), line2_of(t)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, CW, CH], fill=t['bg1'])
    chrome(d, 'settings', 'Настройки', 'тема, акцент, единицы, данные', tokens=t, lines=(line, line2))
    ix0, ix1 = 344, 1504
    T(d, (ix0, 84), 'Настройки', 22, 600, t['tx1'])
    T(d, (ix0, 118), 'Оформление и поведение студии. Всё хранится локально в браузере и переносится файлом.', 13, 400, t['tx2'])
    # тема
    card_box(d, ix0, 152, ix1, 384, tokens=t)
    card_title(d, ix0 + 12, 164, 'blend', 'Тема', tokens=t)
    themes = [('Графит', '#0f0f10', '#232325', '#ededed'), ('Ink', '#07080d', '#1a1e28', '#eef0f5'), ('Графит светлый', '#fafafa', '#e9e9eb', '#171717'), ('Тёплая бумага', '#f7f4ee', '#e3dbc9', '#1f1b16')]
    for i, (nm, c0, c1, c2) in enumerate(themes):
        hx = lambda h: tuple(int(h[j:j + 2], 16) for j in (1, 3, 5))
        tx0 = ix0 + 12 + (i % 2) * 572
        tyy = 192 + (i // 2) * 92
        act = i == 0
        rrect(d, (tx0, tyy, tx0 + 560, tyy + 84), 10, fill=t['bg1'], outline=t['accent'] if act else line2)
        d.rectangle([(tx0 + 1) * S, (tyy + 1) * S, (tx0 + 559) * S, (tyy + 57) * S], fill=hx(c0))
        rrect(d, (tx0 + 10, tyy + 10, tx0 + 200, tyy + 47), 6, fill=hx(c1))
        dot_at(d, tx0 + 280, tyy + 16, 5, t['accent'])
        d.rectangle([(tx0 + 400) * S, (tyy + 46) * S, (tx0 + 550) * S, (tyy + 51) * S], fill=hx(c2))
        T(d, (tx0 + 10, tyy + 62), f'{nm} · {"тёмная" if i < 2 else "светлая"}', 12, 400, t['tx1'] if act else t['tx2'])
    # акцент
    card_box(d, ix0, 396, ix1, 508, tokens=t)
    card_title(d, ix0 + 12, 408, 'pen', 'Акцент — линия лазера', tokens=t)
    for i, col in enumerate(['#3ec9b6', '#6f9de8', '#d9a13e', '#97b06b']):
        cx = ix0 + 12 + i * 44
        dot_at(d, cx + 14, 446, 14, tuple(int(col[j:j + 2], 16) for j in (1, 3, 5)))
        if i == 0:
            d.ellipse([(cx) * S, (446 - 14) * S, (cx + 28) * S, (446 + 14) * S], outline=t['tx1'], width=2 * S)
    rrect(d, (ix0 + 200, 432, ix0 + 300, 460), 8, fill=t['bg1'], outline=line2)
    T(d, (ix0 + 210, 438), '#3ec9b6', 12, 400, t['tx1'], 'jb')
    T(d, (ix0 + 12, 478), 'Цвет выделения, прогресса и лазерной линии сканера. Контраст текста на акценте подбирается автоматически.', 12, 400, t['tx3'])
    # интерфейс
    card_box(d, ix0, 520, ix1, 736, tokens=t)
    card_title(d, ix0 + 12, 532, 'sliders', 'Интерфейс и порт', tokens=t)
    T(d, (ix0 + 12, 560), 'Плотность', 12, 400, t['tx3'])
    segmented(d, ix0 + 12, 578, ix0 + 300, ['Обычная', 'Компактная'], 0, tokens=t)
    T(d, (ix0 + 12, 626), 'Размер точек облака', 12, 400, t['tx3'])
    T(d, (ix1 - 12 - TW(d, '2.2', 12, 400, 'jb'), 626), '2.2', 12, 400, t['tx2'], 'jb')
    slider(d, ix0 + 12, 646, ix1 - 12, 0.3, tokens=t)
    toggle(d, ix0 + 12, 664, True, tokens=t)
    T(d, (ix0 + 56, 665), 'Сетка рабочего стола', 13, 400, t['tx1'])
    T(d, (ix0 + 56, 684), 'линии на полу viewport и измерительная шкала', 11.5, 400, t['tx3'])
    T(d, (ix0 + 12, 710), 'Единицы измерения', 12, 400, t['tx3'])
    segmented(d, ix0 + 320, 702, ix0 + 608, ['Миллиметры', 'Сантиметры'], 0, tokens=t)
    # данные
    card_box(d, ix0, 748, ix1, 872, tokens=t)
    card_title(d, ix0 + 12, 760, 'save', 'Данные настроек', tokens=t)
    btn_box(d, ix0 + 12, 784, ix0 + 212, 820, 'Экспорт файла', 'default', tokens=t, ico='download')
    btn_box(d, ix0 + 224, 784, ix0 + 424, 820, 'Импорт файла', 'default', tokens=t, ico='fileup')
    btn_box(d, ix0 + 436, 784, ix0 + 608, 820, 'Сбросить', 'danger', tokens=t, ico='refresh')
    T(d, (ix0 + 12, 836), 'Тема, акцент и параметры портативно переносятся между машинами одним файлом sense-studio-settings.json', 12, 400, t['tx3'])
    statusbar(d, ['нет меша', '|', '—', '|', '—'], ['60 fps', '|', 'сервер: демо · сборка 2f7bb6c'], tokens=t)

# ---------- Сборка ----------
def main():
    load_fonts()
    os.makedirs('docs/screens', exist_ok=True)
    shots = [
        ('scanner-scan', view_scan),
        ('editor-mesh', view_editor),
        ('library', view_library),
        ('hardware-install', view_hardware),
        ('settings-light', view_settings),
    ]
    for name, fn in shots:
        img = Image.new('RGB', (CW, CH), C['bg1'])
        fn(img)
        img = img.resize((W, H), Image.LANCZOS)
        p = f'docs/screens/{name}.png'
        img.save(p, optimize=True)
        print('→', p, os.path.getsize(p) // 1024, 'КБ')

if __name__ == '__main__':
    main()
