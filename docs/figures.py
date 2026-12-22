"""Draws the steadying chart in the build log. Run from the repository root:  .venv/bin/python -m docs.figures

The raw gaze and the cursor come from the real calibration and steadying code, following the simulated person in
tests/simulator.py.
"""
import tempfile
from pathlib import Path

import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE, look, session
from eye_cursor.tracking import Fixation
from tests.simulator import DT

HERE = Path(__file__).parent
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"
THEMES = {  # raw and aim match the purple dots and the orange cursor in the demo
    "light": dict(bg="#ffffff", ink="#1f2328", mute="#59636e", line="#d1d9e0", raw="#8250df", aim="#bc4c00"),
    "dark": dict(bg="#0d1117", ink="#f0f6fc", mute="#9198a1", line="#3d444d", raw="#bc8cff", aim="#f0883e"),
}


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


if __name__ == "__main__":
    for name, c in THEMES.items():
        for phone in ("", "phone-"):
            art = steady(c, 360, 220, 13) if phone else steady(c, 880, 300, 16)
            (HERE / f"steady-{phone}{name}.svg").write_text(art)
