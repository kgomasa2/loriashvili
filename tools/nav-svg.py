# Builds assets/nav/*.svg: header nav words as outlines on one shared baseline.
# Usage: PANCHANG_TTF=/path/Panchang-Extrabold.ttf python3 tools/nav-svg.py . assets/nav
#   (needs fontTools + hb-shape from harfbuzz). Panchang comes from fontshare.com and must
#   NOT be committed (its licence forbids public repositories), hence the env var.
# Prints the aspect ratios to copy into .d-head__link--* in css/style.css.
import json, os, subprocess, sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

ROOT = sys.argv[1]; OUT = sys.argv[2]
WORDS = [  # key, font, text, variations, tracking (em)
  ("projects", "fonts/EBGaramondSC08-Regular.otf", "PROJECTS", None, -0.03),
  ("shop",     "fonts/BitcountPropSingle-VF.ttf",  "SHOP",     "wght=800", -0.03),
  ("about",    "fonts/BeauRivage-Regular.ttf",     "About",    None, -0.03, 1.4),
  ("contact",  os.environ["PANCHANG_TTF"],         "CONTACT",  None, -0.03),
]
res = []
for w in WORDS:
    key, path, text, var, track = w[:5]; size = w[5] if len(w) > 5 else 1.0
    fp = path if os.path.isabs(path) else f"{ROOT}/{path}"
    cmd = ["hb-shape", "--output-format=json", "--no-glyph-names", fp, text]
    if var: cmd.insert(1, f"--variations={var}")
    glyphs = json.loads(subprocess.check_output(cmd))
    font = TTFont(fp)
    if var:
        tag, val = var.split("="); font = instancer.instantiateVariableFont(font, {tag: float(val)})
    upem = font["head"].unitsPerEm
    gs = font.getGlyphSet(); order = font.getGlyphOrder()
    # cap height: ink top of 'H'
    bp = BoundsPen(gs); gs[font.getBestCmap()[ord("H")]].draw(bp); capH = bp.bounds[3]
    x = 0; parts = []; bounds = None
    for i, g in enumerate(glyphs):
        name = order[g["g"]]; ox = x + g["dx"]; oy = g["dy"]
        bp = BoundsPen(gs); gs[name].draw(TransformPen(bp, (1,0,0,1,ox,oy)))
        if bp.bounds:
            b = bp.bounds
            bounds = b if not bounds else (min(bounds[0],b[0]),min(bounds[1],b[1]),max(bounds[2],b[2]),max(bounds[3],b[3]))
        parts.append((name, ox, oy))
        x += g["ax"] + (track*upem if i < len(glyphs)-1 else 0)
    res.append(dict(key=key, gs=gs, parts=parts, bounds=bounds, capH=capH / size))

# shared vertical frame in cap units so every word has the same height and baseline
A = max(r["bounds"][3]/r["capH"] for r in res)
D = max(-r["bounds"][1]/r["capH"] for r in res)
U = 100.0  # 1 cap = 100 svg units
out = {}
for r in res:
    k = U / r["capH"]; x0 = r["bounds"][0]
    pen = SVGPathPen(r["gs"], ntos=lambda v: ("%.1f" % v).rstrip("0").rstrip("."))
    for name, ox, oy in r["parts"]:
        # font y-up -> svg y-down; baseline at y = A*U
        r["gs"][name].draw(TransformPen(pen, (k,0,0,-k,(ox-x0)*k, A*U - oy*k)))
    w = (r["bounds"][2]-x0)*k; h = (A+D)*U
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h:.1f}"><path d="{pen.getCommands()}"/></svg>\n'
    open(f"{OUT}/{r['key']}.svg","w").write(svg)
    out[r["key"]] = round(w/h, 4)
print(json.dumps(dict(A=round(A,3), D=round(D,3), aspect=out)))
