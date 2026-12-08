# Builds fonts/StaatlichesDots-Regular.woff2: Staatliches (OFL) with a row of
# marquee "bulb" holes punched along the centre of every stroke, Casino-style.
# Usage: python3 tools/dot-font.py Staatliches-Regular.ttf fonts/StaatlichesDots-Regular.woff2 [dot_d spacing]
# Needs: fonttools brotli skia-pathops numpy scipy scikit-image pillow
import math, sys, unicodedata
import numpy as np
import pathops
from PIL import Image, ImageDraw
from scipy import ndimage
from skimage.morphology import skeletonize
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.basePen import BasePen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.boundsPen import BoundsPen

SRC, OUT = sys.argv[1], sys.argv[2]
DOT_D   = float(sys.argv[3]) if len(sys.argv) > 3 else 46   # bulb diameter, font units
SPACING = float(sys.argv[4]) if len(sys.argv) > 4 else 110  # centre-to-centre along the stroke
MIN_DIST = max(38, DOT_D / 2 + 16)   # only where the stroke is this far from both edges
SPUR    = 30     # drop skeleton dead-ends shorter than this
SCALE   = 2      # raster pixels per font unit
SPACE_W = 236    # word space: Staatliches' 148 is too tight for Casino-style headlines

class FlattenPen(BasePen):
    """Polygonises outlines for rasterising."""
    def __init__(self, gs):
        super().__init__(gs); self.polys = []; self.cur = []
    def _moveTo(self, p): self.cur = [p]
    def _lineTo(self, p): self.cur.append(p)
    def _curveToOne(self, a, b, c):
        p0 = self.cur[-1]
        for i in range(1, 17):
            t = i / 16; u = 1 - t
            self.cur.append((u**3*p0[0] + 3*u*u*t*a[0] + 3*u*t*t*b[0] + t**3*c[0],
                             u**3*p0[1] + 3*u*u*t*a[1] + 3*u*t*t*b[1] + t**3*c[1]))
    def _qCurveToOne(self, a, b):
        p0 = self.cur[-1]
        for i in range(1, 13):
            t = i / 12; u = 1 - t
            self.cur.append((u*u*p0[0] + 2*u*t*a[0] + t*t*b[0], u*u*p0[1] + 2*u*t*a[1] + t*t*b[1]))
    def _closePath(self): self.polys.append(self.cur); self.cur = []
    _endPath = _closePath

N8 = [(-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)]

def branches(sk):
    """Split a 1px skeleton into polylines between end/junction pixels (plus closed loops)."""
    pts = set(zip(*np.nonzero(sk)))
    nb = lambda p: [(p[0]+dy, p[1]+dx) for dy, dx in N8 if (p[0]+dy, p[1]+dx) in pts]
    deg = {p: len(nb(p)) for p in pts}
    nodes = {p for p in pts if deg[p] != 2}
    seen = set(); out = []
    def walk(a, b):
        path = [a, b]; prev, cur = a, b
        while cur not in nodes:
            nxt = [q for q in nb(cur) if q != prev and (min(cur, q), max(cur, q)) not in seen]
            if not nxt: break
            seen.add((min(cur, nxt[0]), max(cur, nxt[0])))
            prev, cur = cur, nxt[0]; path.append(cur)
            if cur == a: break
        return path
    for n in nodes:
        for q in nb(n):
            e = (min(n, q), max(n, q))
            if e in seen: continue
            seen.add(e); out.append(walk(n, q))
    for p in pts:                      # pure loops (no end / junction), e.g. an O
        if p in nodes: continue
        for q in nb(p):
            e = (min(p, q), max(p, q))
            if e in seen: continue
            seen.add(e); out.append(walk(p, q))
    return out, deg

def plen(path):
    return sum(math.dist(path[i], path[i+1]) for i in range(len(path)-1))

def sample(path, n):
    """n+1 points evenly spaced along the path (ends included)."""
    cum = [0.0]
    for i in range(len(path)-1): cum.append(cum[-1] + math.dist(path[i], path[i+1]))
    L = cum[-1]; res = []; j = 0
    for k in range(n+1):
        s = L * k / n
        while j < len(cum)-2 and cum[j+1] < s: j += 1
        seg = cum[j+1] - cum[j] or 1
        t = (s - cum[j]) / seg
        res.append((path[j][0] + (path[j+1][0]-path[j][0])*t, path[j][1] + (path[j+1][1]-path[j][1])*t))
    return res

def dots_for(polys):
    xs = [x for p in polys for x, y in p]; ys = [y for p in polys for x, y in p]
    x0, y0 = min(xs) - 4, min(ys) - 4
    W = int((max(xs) - x0 + 4) * SCALE); H = int((max(ys) - y0 + 4) * SCALE)
    img = Image.new("L", (W, H), 0); d = ImageDraw.Draw(img)
    # even-odd fill = correct counters for well-formed outlines
    mask = np.zeros((H, W), bool)
    for p in polys:
        layer = Image.new("1", (W, H), 0)
        ImageDraw.Draw(layer).polygon([((x - x0) * SCALE, (H - (y - y0) * SCALE)) for x, y in p], fill=1)
        mask ^= np.array(layer, bool)
    dist = ndimage.distance_transform_edt(mask) / SCALE
    sk = skeletonize(mask) & (dist >= MIN_DIST)
    for _ in range(3):                 # prune short dead-end spurs
        bs, deg = branches(sk)
        for b in bs:
            ends = [deg.get(b[0], 0), deg.get(b[-1], 0)]
            if ends.count(1) == 1 and plen(b) / SCALE < SPUR:
                for p in b:
                    if deg.get(p, 0) <= 2: sk[p] = False
    bs, deg = branches(sk)
    cand = []
    for b in bs:
        L = plen(b) / SCALE
        if L < SPACING * 0.35:
            if deg.get(b[0], 0) == 1 and deg.get(b[-1], 0) == 1:   # tiny isolated blob: one centre dot
                cand.append((1, b[len(b)//2]))
            continue
        closed = b[0] == b[-1]
        n = max(1, round(L / SPACING))
        pts = sample(b, n)
        if closed: pts = pts[:-1]
        for i, p in enumerate(pts):
            end = (i == 0 or i == len(pts) - 1) and not closed
            cand.append((0 if end else 1, p))
    cand.sort(key=lambda c: c[0])      # nodes / ends first, then interior
    keep = []
    for _, (r, c) in cand:
        fx, fy = c / SCALE + x0, (H - r) / SCALE + y0
        if all(math.dist((fx, fy), k) >= SPACING * 0.62 for k in keep):
            keep.append((fx, fy))
    return keep

def circle(pen, cx, cy, r):
    k = 0.5523 * r                     # four cubic quarter arcs
    pen.moveTo((cx + r, cy))
    pen.curveTo((cx + r, cy + k), (cx + k, cy + r), (cx, cy + r))
    pen.curveTo((cx - k, cy + r), (cx - r, cy + k), (cx - r, cy))
    pen.curveTo((cx - r, cy - k), (cx - k, cy - r), (cx, cy - r))
    pen.curveTo((cx + k, cy - r), (cx + r, cy - k), (cx + r, cy))
    pen.closePath()

font = TTFont(SRC)
gs = font.getGlyphSet(); glyf = font["glyf"]
targets = {g for u, g in font.getBestCmap().items()
           if unicodedata.category(chr(u))[0] in "LN" and not glyf[g].isComposite()}
total = 0
for name in sorted(targets):
    fp = FlattenPen(gs); gs[name].draw(fp)
    if not fp.polys: continue
    dots = dots_for(fp.polys)
    if not dots: continue
    shape = pathops.Path(); gs[name].draw(shape.getPen())
    holes = pathops.Path(); hp = holes.getPen()
    for x, y in dots: circle(hp, x, y, DOT_D / 2)
    res = pathops.op(shape, holes, pathops.PathOp.DIFFERENCE, clockwise=True)
    tp = TTGlyphPen(None); res.draw(Cu2QuPen(tp, 0.5, reverse_direction=False))
    g = tp.glyph(); g.recalcBounds(glyf); glyf[name] = g
    total += len(dots)

cm = font.getBestCmap()
for u in (0x20, 0xA0):
    if u in cm: font["hmtx"][cm[u]] = (SPACE_W, font["hmtx"][cm[u]][1])

# composites (accented letters) pick the bulbs up from their base glyphs automatically
names = font["name"]
for rec in list(names.names):
    if rec.nameID in (1, 16): rec.string = "Staatliches Dots"
    elif rec.nameID == 4: rec.string = "Staatliches Dots Regular"
    elif rec.nameID == 6: rec.string = "StaatlichesDots-Regular"
    elif rec.nameID == 3: rec.string = "StaatlichesDots-Regular;marquee-holes"
names.setName("Modified from Staatliches (SIL OFL 1.1): marquee bulb holes punched along each stroke.", 10, 3, 1, 0x409)
if "DSIG" in font: del font["DSIG"]
font.flavor = "woff2"
font.save(OUT)
print(f"{len(targets)} glyphs, {total} bulbs -> {OUT}")
