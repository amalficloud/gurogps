"""Builds the Guro GPS logo files (concept C: route-shaped G that starts at a pin).

Text is converted to vector outlines (Outfit ExtraBold), so the SVGs need no fonts.
Needs: pip install fonttools brotli
Run:   python build-logo.py        (writes SVGs into brand/, then render-logo.sh makes PNGs)
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = Path(__file__).parent
FONT = HERE.parent / "scripts/cards/fonts/outfit-800-latin.woff2"

NAVY, ORANGE, ORANGE2, GREEN, WHITE = "#0F172A", "#EA580C", "#F97316", "#10B981", "#FFFFFF"

GRADIENT = f"""<linearGradient id="gg-orange" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="{ORANGE2}"/><stop offset="1" stop-color="{ORANGE}"/></linearGradient>"""

# The mark, drawn in a 120x120 box.
MARK = f"""<path d="M83.1 34.4A36 36 0 1 0 96 62H64" fill="none" stroke="url(#gg-orange)" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="64" cy="62" r="10.5" fill="{GREEN}"/>
<path fill="{GREEN}" fill-rule="evenodd" d="M83 1C74.7 1 68 7.6 68 15.8 68 26.4 83 38 83 38S98 26.4 98 15.8C98 7.6 91.3 1 83 1ZM83 10.5A5.3 5.3 0 1 1 83 21.1 5.3 5.3 0 1 1 83 10.5Z"/>"""


def text_path(text, x, baseline, size, tracking=0.02):
    """Return an SVG path 'd' for text set in Outfit ExtraBold, and the advance width."""
    font = TTFont(FONT)
    gs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font["hmtx"]
    scale = size / font["head"].unitsPerEm
    pen = SVGPathPen(gs)
    cursor = 0.0
    for ch in text:
        name = cmap[ord(ch)]
        if ch != " ":
            gs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, x + cursor, baseline)))
        cursor += hmtx[name][0] * scale + size * tracking
    return pen.getCommands(), cursor - size * tracking


def svg(w, h, body, bg=None):
    rect = f'<rect width="{w}" height="{h}" fill="{bg}"/>' if bg else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
            f"<title>Guro GPS</title><defs>{GRADIENT}</defs>{rect}{body}</svg>\n")


def horizontal(word_color):
    size = 88
    guro, w1 = text_path("GURO", 136, 93, size)
    gps, w2 = text_path("GPS", 136 + w1 + size * 0.28, 93, size)
    width = round(136 + w1 + size * 0.28 + w2 + 6)
    body = f'<g>{MARK}</g><path d="{guro}" fill="{word_color}"/><path d="{gps}" fill="{ORANGE}"/>'
    return svg(width, 120, body)


def stacked(word_color):
    size = 64
    _, w1 = text_path("GURO", 0, 0, size)
    _, w2 = text_path("GPS", 0, 0, size)
    gap = size * 0.25
    total = w1 + gap + w2
    width = max(260, round(total) + 20)
    x0 = (width - total) / 2
    guro, _ = text_path("GURO", x0, 232, size)
    gps, _ = text_path("GPS", x0 + w1 + gap, 232, size)
    mark = f'<g transform="translate({(width - 160) / 2} 0) scale(1.3333)">{MARK}</g>'
    return svg(width, 250, f'{mark}<path d="{guro}" fill="{word_color}"/><path d="{gps}" fill="{ORANGE}"/>')


def profile():
    # WhatsApp shows profile pictures as a circle: keep the mark inside the middle ~60%.
    return svg(640, 640, f'<g transform="translate(140 150) scale(2.9)">{MARK}</g>', bg=NAVY)


files = {
    "logo-mark.svg": svg(120, 120, MARK),
    "logo-horizontal.svg": horizontal(NAVY),          # for white/light backgrounds
    "logo-horizontal-white.svg": horizontal(WHITE),   # for dark backgrounds
    "logo-stacked.svg": stacked(NAVY),
    "logo-stacked-white.svg": stacked(WHITE),
    "whatsapp-profile.svg": profile(),
}
for name, content in files.items():
    (HERE / name).write_text(content)
    print("✔", name)
