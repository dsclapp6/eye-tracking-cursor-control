"""Draws the README and build log figures. Run from the repository root:  .venv/bin/python -m docs.figures

The eye, the calibration screen and the close-up are drawings. The gaze dots and the cursor come from the real
calibration and steadying code, following the simulated person in tests/simulator.py.
"""
import tempfile
from pathlib import Path

import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE, look, session
from eye_cursor.picker import Picker
from eye_cursor.tracking import Fixation
from tests.simulator import DT

HERE = Path(__file__).parent
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"
THEMES = {  # raw and aim match the purple dots and the orange cursor in the demo
    "light": dict(bg="#ffffff", ink="#1f2328", mute="#59636e", line="#d1d9e0", raw="#8250df", aim="#bc4c00"),
    "dark": dict(bg="#0d1117", ink="#f0f6fc", mute="#9198a1", line="#3d444d", raw="#bc8cff", aim="#f0883e"),
}
MISS = 4.5  # cm, typical miss on real photos after 9 calibration photos (benchmarks/real_faces.py)


def record():
    """One simulated person looks at a spot for 2 s, then 6 cm to the right -> raw gaze and cursor, cm."""
    root = modes.ROOT
    with tempfile.TemporaryDirectory() as tmp:
        modes.ROOT = Path(tmp)  # never touch the user's own calibration
        app, person, _, _ = session(2, **PEOPLE["tidy"])
        modes.ROOT = root
    fit, start = app.tracker.calibration, np.array([400., 500.])
    seen = look(app, person, start, 2)
    person.look = start + [6 * app.ppcm, 0]
    seen += [o._replace(d=o.d * app.d_scale) for o in (person()[1] for _ in range(75))]
    raw = np.array([fit(o) for o in seen]) * [-1, 1]  # the camera sees right as left
    steady = Fixation(fit.noise_cm)
    aim = np.array([steady(p, i * DT) for i, p in enumerate(raw)])
    origin = aim[30:60].mean(0)
    return raw - origin, aim - origin


RAW, AIM = record()
shake = lambda p: np.sqrt(((p[30:60] - p[30:60].mean(0)) ** 2).sum(1).mean())
assert shake(AIM) < shake(RAW) / 2, "the cursor should shake far less than the raw gaze"


def line(p, color, width=2):
    d = " ".join(f"{x:.1f},{y:.1f}" for x, y in p)
    return f'<polyline points="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round"/>'


def text(x, y, s, color, size, weight=400, anchor="start"):
    return f'<text x="{x:.1f}" y="{y:.1f}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{s}</text>'


def svg(w, h, c, title, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 0 {w + 4} {h}" width="{w + 4}" height="{h}" font-family="{FONT}">'
            f'<title>{title}</title><rect x="-2" width="{w + 4}" height="{h}" fill="{c["bg"]}"/>{body}</svg>\n')


def steps(c, w, columns, size):
    gap, art = 28, 130
    pw = (w - gap * (columns - 1)) / columns
    row = art + size * 4

    def eyes(x, y):
        cx, cy, r = x + pw / 2, y + art * .42, pw * .44
        iris, low = cx + r * .3, y + art * .9
        return (f'<path d="M{cx - r} {cy}Q{cx} {cy - r} {cx + r} {cy}Q{cx} {cy + r} {cx - r} {cy}Z" fill="none" stroke="{c["mute"]}" stroke-width="2"/>'
                f'<circle cx="{iris}" cy="{cy}" r="{r * .33}" fill="{c["raw"]}" fill-opacity=".25" stroke="{c["raw"]}" stroke-width="2"/>'
                f'<circle cx="{iris}" cy="{cy}" r="4" fill="{c["raw"]}"/>'
                f'<path d="M{cx} {cy - r * .6}V{low}" stroke="{c["mute"]}" stroke-width="1.5" stroke-dasharray="4 4"/>'
                f'<path d="M{cx} {low}H{iris}m-5 -4l5 4l-5 4" fill="none" stroke="{c["ink"]}" stroke-width="1.5"/>'
                + text(iris + 8, low + 4, "shift", c["mute"], size * .85))

    def dots(x, y):
        h = pw * 982 / 1512
        y += (art - h) / 2
        out = [f'<rect x="{x}" y="{y}" width="{pw}" height="{h}" rx="6" fill="none" stroke="{c["mute"]}" stroke-width="2"/>']
        for u, v in modes.CAL_DOTS:
            first = (u, v) == (.5, .5)
            out.append(f'<circle cx="{x + u * pw:.1f}" cy="{y + v * h:.1f}" r="{7 if first else 4}" fill="{c["aim"] if first else c["mute"]}"/>')
        return "".join(out)

    def still(x, y):
        k = pw / 9.5  # units per cm
        place = lambda p: np.column_stack([x + k * 1.7 + p[:, 0] * k, y + art / 2 - p[:, 1] * k])
        out = [f'<circle cx="{a:.1f}" cy="{b:.1f}" r="2.5" fill="{c["raw"]}" fill-opacity=".7"/>' for a, b in place(RAW[np.r_[20:60, 75:115]])]
        a, b = place(AIM[[55, 110]])
        out.append(f'<path d="M{a[0] + 12:.1f} {a[1]:.1f}L{b[0] - 12:.1f} {b[1]:.1f}" stroke="{c["aim"]}" stroke-width="2"/>')
        out += [f'<circle cx="{p[0]:.1f}" cy="{p[1]:.1f}" r="9" fill="none" stroke="{c["aim"]}" stroke-width="3"/>' for p in (a, b)]
        return "".join(out)

    def closeup(x, y):
        k = pw / 30  # the panel is as wide as a 14-inch MacBook's screen, 30 cm
        cx, cy, bw, bh = x + pw / 2, y + art * .42, 3 * k, 1.4 * k  # a 3 x 1.4 cm button
        box = lambda z, style: f'<rect x="{cx - bw * z / 2:.1f}" y="{cy - bh * z / 2:.1f}" width="{bw * z:.1f}" height="{bh * z:.1f}" rx="{1 + z}" {style}/>'
        return (box(Picker.ZOOM, f'fill="{c["aim"]}" fill-opacity=".15" stroke="{c["aim"]}" stroke-width="2"') + box(1, f'fill="{c["aim"]}"')
                + f'<circle cx="{cx}" cy="{cy}" r="{MISS * k:.1f}" fill="none" stroke="{c["raw"]}" stroke-width="2" stroke-dasharray="5 4"/>'
                + text(cx, y + art * .9 + 4, "same button, 6x bigger", c["mute"], size * .85, anchor="middle"))

    out = []
    for i, (name, draw) in enumerate((("Measure the eyes", eyes), ("Calibrate", dots), ("Hold still", still), ("Zoom, then click", closeup))):
        x, y = i % columns * (pw + gap), i // columns * row
        out += [text(x, y + size * 1.1, f"{i + 1}. {name}", c["ink"], size, 600), draw(x, y + size * 2)]
    return svg(w, round(row * (4 // columns) - size), c, "Measure the eyes, calibrate, hold still, zoom and click", "".join(out))


def steady(c, w, h, size):
    """Sideways position over time."""
    top, bottom = size * 3, h - size * 2
    t = np.arange(len(RAW)) * DT
    lo, hi = RAW[:, 0].min(), RAW[:, 0].max()
    up = lambda v: bottom - (v - lo) / (hi - lo) * (bottom - top)
    place = lambda p: np.column_stack([t / t[-1] * w, up(p[:, 0])])
    out = [f'<path d="M0 {up(v):.1f}H{w}" stroke="{c["line"]}"/>' for v in (0, 6)]
    out += [line(place(RAW), c["raw"], 1.5), line(place(AIM), c["aim"], 3.5),
            f'<text x="0" y="{size * 1.1}" font-size="{size}" fill="{c["ink"]}" font-weight="600"><tspan fill="{c["raw"]}">&#9679;</tspan> raw gaze '
            f'<tspan dx="10" fill="{c["aim"]}">&#9679;</tspan> cursor</text>',
            text(w, size * 1.1, "simulated person", c["mute"], size, anchor="end"),
            text(w, up(0) - 6, "first spot", c["mute"], size * .9, anchor="end"),
            text(0, up(6) - 6, "second spot, 6 cm away", c["mute"], size * .9)]
    out += [text(s / t[-1] * w, h - size * .4, f"{s} s", c["mute"], size * .9, anchor="middle" if s else "start") for s in range(5)]
    return svg(w, h, c, "The raw gaze shakes; the cursor holds still, then jumps", "".join(out))


def eye(c, w, size):
    """Why this is hard: 0.2 mm at the eye is 1 cm on the screen. Not to scale."""
    r, h = w * .1, w * .34
    cx, cy, sx = r + 4, h / 2, w - size
    tip = cy - h * .3
    return svg(w, round(h + size * 2.5), c, "The iris moves 0.2 mm and the gaze moves 1 cm", "".join([
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="{c["mute"]}" stroke-width="2"/>',
        f'<path d="M{cx} {cy}H{sx}" stroke="{c["line"]}" stroke-width="2"/>',
        f'<path d="M{cx} {cy}L{sx} {tip}" stroke="{c["aim"]}" stroke-width="2"/>',
        f'<path d="M{cx + r * .95:.1f} {cy - r * .31:.1f}A{r} {r} 0 0 1 {cx + r * .95:.1f} {cy + r * .31:.1f}" fill="none" stroke="{c["raw"]}" stroke-width="8"/>',
        f'<path d="M{sx} {cy - h * .45}V{cy + h * .45}" stroke="{c["mute"]}" stroke-width="6" stroke-linecap="round"/>',
        f'<path d="M{sx} {tip}V{cy}" stroke="{c["aim"]}" stroke-width="6"/>',
        text(cx + r + 14, cy + r * .31 + size * 1.2, "iris moves 0.2 mm", c["ink"], size, 600),
        text(sx - 14, tip - size * .6, "gaze moves 1 cm", c["ink"], size, 600, "end"),
        text(0, h + size * 1.6, "Eye", c["mute"], size * .9),
        text(w, h + size * 1.6, "Screen, 58 cm away (not to scale)", c["mute"], size * .9, anchor="end")]))


if __name__ == "__main__":
    for name, c in THEMES.items():
        for phone in ("", "phone-"):
            save = lambda figure, art: (HERE / f"{figure}-{phone}{name}.svg").write_text(art)
            save("steps", steps(c, 360, 2, 14) if phone else steps(c, 880, 4, 16))
            save("steady", steady(c, 360, 220, 13) if phone else steady(c, 880, 300, 16))
            save("eye", eye(c, 360, 13) if phone else eye(c, 880, 18))
