"""Measure the parts written here against standard alternatives.

  python -m benchmarks.compare [calibration] [smoothing] [clicking] [tidy] [rough] [real]      (everything by default)

Uses simulated people, because the true gaze point has to be known. If calibration.npz exists (made by the app,
numbers only), the calibration methods are also compared on those real recordings.
"""
import contextlib
import copy
import io
import itertools
import math
import sys
import tempfile
from functools import partial
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

import eye_cursor.modes as modes
from eye_cursor.gaze import Calibration, Obs, basis
from eye_cursor.picker import Picker, snap
from eye_cursor.tracking import Fixation
from tests.simulator import DT, calibrate, make

# real: rough, plus a calibration error as large as benchmarks/real_faces.py finds on real webcam photos
PEOPLE = dict(tidy=dict(), rough=dict(noise=3, bend=.045), real=dict(noise=3, bend=.045))
REAL_ERROR = np.array([2.2, 3.0])  # cm sideways and up/down, medians over 15 people


# ------------------------------------------------------------------ rivals

class Polynomial:
    """The textbook method: least squares on iris offset and its squares, no geometry."""

    def __init__(self, obs, targets, groups):
        self.W = np.linalg.lstsq(np.array([self.terms(o) for o in obs]), np.asarray(targets), rcond=None)[0]

    def terms(self, o):
        return [1, o.ox, o.oy, o.ox ** 2, o.oy ** 2, o.ox * o.oy]

    def __call__(self, o):
        return self.terms(o) @ self.W


class PlainRidge(Polynomial):
    """Ridge regression on the same measurements as ours, pulled towards zero instead of the eye geometry."""

    def __init__(self, obs, targets, groups, lam=.1):
        A = np.array([basis(o) for o in obs])
        self.scale = A[:, 1:].std(0) + 1e-9
        B = np.c_[np.ones(len(A)), A[:, 1:] / self.scale]
        penalty = lam * len(A) * np.eye(B.shape[1]) / 10
        penalty[0, 0] = 0
        self.W = np.linalg.solve(B.T @ B + penalty, B.T @ np.asarray(targets))

    def terms(self, o):
        return np.r_[1, basis(o)[1:] / self.scale]


class OneEuro:
    """One Euro filter (Casiez, Roussel and Vogel, 2012)."""

    def __init__(self, min_cutoff, beta):
        self.min_cutoff, self.beta, self.x = min_cutoff, beta, None

    def __call__(self, x, t):
        if self.x is None:
            self.x, self.dx = x, np.zeros(2)
            return x
        alpha = lambda cutoff: 1 / (1 + 1 / (2 * math.pi * cutoff * DT))
        self.dx = self.dx + alpha(1) * ((x - self.x) / DT - self.dx)
        self.x = self.x + alpha(self.min_cutoff + self.beta * np.linalg.norm(self.dx)) * (x - self.x)
        return self.x


class Kalman:
    """OpenCV's Kalman filter with a constant-velocity model."""

    def __init__(self, process, noise):
        k = self.k = cv2.KalmanFilter(4, 2, 0, cv2.CV_64F)
        k.transitionMatrix = np.eye(4) + DT * np.eye(4, k=2)
        k.measurementMatrix = np.eye(2, 4)
        k.processNoiseCov = process * np.kron([[DT ** 3 / 3, DT ** 2 / 2], [DT ** 2 / 2, DT]], np.eye(2))
        k.measurementNoiseCov = noise ** 2 * np.eye(2)
        k.errorCovPost = 100 * np.eye(4)

    def __call__(self, x, t):
        self.k.predict()
        return self.k.correct(np.asarray(x, float).reshape(2, 1))[:2, 0]


class Average10:
    def __init__(self):
        self.last = []

    def __call__(self, x, t):
        self.last = (self.last + [x])[-10:]
        return np.mean(self.last, axis=0)


# ------------------------------------------------------------- comparisons

def session(seed, **traits):
    """Calibrate one simulated person and keep the samples."""
    app, person, mac = make(seed, **traits)
    app.canvas = lambda: app.blank  # drawing is slow and nobody is watching
    app.text = app.circle = lambda *args: None
    calibrate(app, person)
    with np.load(modes.ROOT / "calibration.npz") as z:
        data = [Obs(*row) for row in z["obs"]], z["targets"], z["groups"]
    return app, person, mac, data


def look(app, person, p, seconds, lean=(0, 0, 0)):
    """Samples while the person looks at a screen point, after the eyes have arrived."""
    person.look, person.lean, person.natural_blinks = p, np.array(lean, float), False
    for _ in range(15):
        person()
    out = [person()[1] for _ in range(int(seconds / DT))]
    return [o._replace(d=o.d * app.d_scale) for o in out]


def compare_calibration(sessions):
    print("\nCALIBRATION: error in cm (1 cm is about 1 degree)")
    print(f"{'':34}{'sitting still':>14}{'head moved 4 cm':>17}")
    everyone = {}
    for app, person, _, (obs, targets, groups) in sessions:
        groups = np.asarray(groups)
        five = np.isin(groups, (0, 1, 2, 3, 4))  # the center and the four corners
        still = groups != 9                      # without the head-turning stage
        pick = lambda keep: ([o for o, k in zip(obs, keep) if k], targets[keep], groups[keep])
        fits = {"ours, 9 dots + head turn": Calibration(obs, targets, groups),
                "ours, 9 dots": Calibration(*pick(still)),
                "ours, 5 dots + head turn": Calibration(*pick(five | ~still)),
                "ours, 5 dots": Calibration(*pick(five)),
                "plain ridge, 9 dots + head turn": PlainRidge(obs, targets, groups),
                "polynomial, 9 dots": Polynomial(*pick(still))}
        for i, lean in enumerate(((0, 0, 0), (3, 1, 3))):
            tests = [(app.to_cm(app.at(d)), look(app, person, app.at(d), .5, lean)) for d in modes.TEST_DOTS]
            for name, fit in fits.items():
                error = np.mean([np.linalg.norm(np.mean([fit(o) for o in seen], 0) - goal) for goal, seen in tests])
                everyone.setdefault(name, ([], []))[i].append(error)
    for name, (still, moved) in everyone.items():
        print(f"{name:34}{np.mean(still):14.2f}{np.mean(moved):17.2f}")


def compare_smoothing(sessions):
    """Each rival is tried with many settings. Listed: two fair settings, and the quickest that is as steady as ours."""
    print("\nSMOOTHING: shake while looking at one spot, and time to cover 80% of a jump")
    print(f"{'':34}{'shake, cm':>14}{'3 cm jump, ms':>17}{'12 cm jump, ms':>17}")
    everyone = {}
    tuned = {f"One Euro {a}/{b}": partial(OneEuro, a, b) for a in (.05, .1, .2, .3, .5, 1) for b in (.003, .01, .03, .1, .3)}
    tuned |= {f"Kalman {p}/{q}": partial(Kalman, p, q) for p in (1, 10, 30, 100, 1000) for q in (.5, 1, 2, 4)}
    for app, person, _, _ in sessions:
        fit = app.tracker.calibration
        for start, jump in itertools.product(([250, 300], [250, 700], [800, 300], [800, 700]), (3, 12)):
            start = np.array(start, float)
            a = look(app, person, start, 2)
            person.look = start + [jump * app.ppcm, 0]
            b = [person()[1]._replace(d=58) for _ in range(60)]
            raw = np.array([fit(o) for o in a + b])
            # take out the fixed calibration error, which no smoothing can fix
            settled = raw[-40:].mean(0)
            for name, make_filter in {
                    **tuned, "ours (fixation detector)": lambda: Fixation(fit.noise_cm),
                    "One Euro, steady": lambda: OneEuro(.3, .03), "One Euro, quick": lambda: OneEuro(.5, .1),
                    "Kalman, steady": lambda: Kalman(30, 1), "Kalman, quick": lambda: Kalman(1000, 1),
                    "average of last 10": Average10, "no smoothing": lambda: lambda x, t: x}.items():
                f = make_filter()
                y = np.array([f(x, i * DT) for i, x in enumerate(raw)])
                rest = y[30:60]
                covered = (y[60:] - rest.mean(0)) @ (settled - rest.mean(0)) / np.sum((settled - rest.mean(0)) ** 2)
                arrived = int(np.argmax(covered > .8)) or len(covered)
                row = everyone.setdefault(name, dict(shake=[]))
                row["shake"].append(np.sqrt(((rest - rest.mean(0)) ** 2).sum(1).mean()))
                row.setdefault(jump, []).append(arrived * DT * 1000)
    score = {name: [np.mean(r[k]) for k in ("shake", 3, 12)] for name, r in everyone.items()}
    ours = score["ours (fixation detector)"]
    as_steady = [n for n in tuned if score[n][0] <= ours[0]]
    better = [n for n in as_steady if score[n][1] <= ours[1] and score[n][2] <= ours[2]]
    for name in [n for n in score if n not in tuned] + sorted(as_steady, key=lambda n: score[n][1])[:1]:
        print(f"{name:34}" + "{:14.2f}{:17.0f}{:17.0f}".format(*score[name]))
    print(f"of {len(tuned)} rival settings, {len(as_steady)} are as steady as ours, {len(better)} also as quick on both jumps")


def straight_click(picker, t, p):
    """Click on the first signal, without a close-up."""
    return snap(p, picker.buttons(None, p), 2 * picker.REACH)[0]


class Skewed:
    """A calibration with an extra error that changes smoothly over the screen, as real ones do."""

    def __init__(self, calibration, seed):
        self.calibration, self.noise_cm = calibration, calibration.noise_cm
        self.phase = np.random.default_rng(seed).uniform(0, 2 * math.pi, 2)

    def __call__(self, o):
        p = self.calibration(o)
        wave = np.sin(self.phase + 2 * math.pi * np.array([p[0] / 40 + p[1] / 30, p[0] / 30 - p[1] / 40]))
        return p + REAL_ERROR * math.sqrt(2) * wave  # the median of |sin| is 1 / sqrt(2)


def compare_clicking(traits, real=False, people=8):
    print(f"\nCLICKING: share of {people * 12} clicks in practice mode that hit, by button width")
    rows = {"straight click": (1, 0, 0), "straight click + snapping": (1, 22, 0), "4x close-up + snapping": (4, 22, 0),
            "5x close-up + snapping": (5, 22, 0), "4x + snapping + sliding": (4, 22, .6),
            "5x + sliding, no snapping": (5, 0, .6), "5x + snapping + sliding": (5, 22, .6),
            "6x + snapping + sliding": (6, 22, .6)}
    print(f"{'':34}{'3 cm':>8}{'1.8 cm':>8}{'1 cm':>8}{'all':>8}{'s each':>9}")
    sessions = [session(seed, **traits)[:2] for seed in range(people)]
    starts = [copy.deepcopy({k: v for k, v in person.__dict__.items() if k not in ("app", "hook")})
              for _, person in sessions]
    if real:
        for seed, (app, _) in enumerate(sessions):
            app.tracker.calibration = Skewed(app.tracker.calibration, seed)
    fits = [copy.deepcopy(app.tracker) for app, _ in sessions]
    for name, (zoom, reach, slide) in rows.items():
        hits, seconds = {}, []
        for seed, (app, person) in enumerate(sessions):
            # every method gets the same person, calibration and buttons
            person.__dict__.update(copy.deepcopy(starts[seed]))
            app.tracker, app.screen.keys = copy.deepcopy(fits[seed]), []
            play(app, person, slide)
            with contextlib.redirect_stdout(io.StringIO()), mock.patch.multiple(
                    Picker, ZOOM=zoom, REACH=reach, SLIDE=slide, draw=lambda *args: None):
                if zoom == 1:
                    with mock.patch.object(Picker, "_begin", straight_click):
                        lines, result = app.practice(seed)
                else:
                    lines, result = app.practice(seed)
            for size, v in result.items():
                hits.setdefault(size, []).extend(v)
            seconds.append(float(lines[0].split(", ")[1].split()[0]))
        rates = [np.mean(v) for v in hits.values()]
        print(f"{name:34}" + "".join(f"{r:8.0%}" for r in rates) + f"{np.mean(rates):8.0%}{np.mean(seconds):9.1f}")


def play(app, person, slide):
    """Let the person blink deliberately once the target has been in view for a second.

    They never react to where the cursor is, as a real person would. If the close-up misses the target they look at
    the edge it is behind when the view slides, or else back out with a longer blink. The third time, they click
    anyway, which counts as a miss.
    """
    state = dict(target=(0, 0), since=0, seen=True, shut=False, gone=0)
    person.lean = np.zeros(3)

    def hook(t):
        x, y = app.target or (0, 0)
        visible = 0 <= x < app.w and app.notch <= y < app.h
        if visible != state["seen"] or math.dist((x, y), state["target"]) > 60:  # a new picture, not a sliding one
            state["since"] = t
        state.update(target=(x, y), seen=visible)
        person.look = float(np.clip(x, 0, app.w)), float(np.clip(y, app.notch, app.h))
        waited = t - state["since"]
        if visible or state["gone"] >= 3:
            shut_for = .45
        else:
            shut_for, waited = 1.4, waited - (4 if slide else 0)
        # retry every 3.7 s, out of step with the natural blinks every 4 s that would otherwise spoil each one
        person.shut = waited > 0 and 1 < waited % 3.7 < 1 + shut_for
        if person.shut and not state["shut"]:
            state["gone"] = 0 if visible or state["gone"] >= 3 else state["gone"] + 1
        state["shut"] = person.shut
        if not app.screen.keys:
            app.screen.keys.append(" ")  # leaves the result screen
    person.hook = hook


def compare_real(path):
    with np.load(path) as z:
        obs, targets, groups = [Obs(*r) for r in z["obs"]], z["targets"], z["groups"]
    print("\nYOUR OWN CALIBRATION: error in cm on each dot when it is left out of the fit")
    for name, method in (("ours", Calibration), ("plain ridge", PlainRidge), ("polynomial", Polynomial)):
        errors = []
        for k in range(9):
            train, test = groups != k, groups == k
            fit = method([o for o, use in zip(obs, train) if use], targets[train], groups[train])
            guess = np.mean([fit(o) for o, use in zip(obs, test) if use], axis=0)
            errors.append(np.linalg.norm(guess - targets[test][0]))
        print(f"{name:34}{np.mean(errors):14.2f}")


def main():
    parts = sys.argv[1:] or ["calibration", "smoothing", "clicking"]
    people = {k: v for k, v in PEOPLE.items() if k in parts} or PEOPLE
    real = modes.ROOT / "calibration.npz"
    if real.exists() and "calibration" in parts:
        compare_real(real)
    with tempfile.TemporaryDirectory() as tmp:
        picture_root, modes.ROOT = modes.ROOT, Path(tmp)  # never overwrite the user's own calibration
        for name, traits in people.items():
            print(f"\n======== simulated people: {name} {traits or ''}")
            # fresh people for each part, so that its numbers do not depend on what ran before it
            if "calibration" in parts:
                compare_calibration([session(seed, **traits) for seed in range(6)])
            if "smoothing" in parts:
                compare_smoothing([session(seed, **traits) for seed in range(24)])
            if "clicking" in parts:
                compare_clicking(traits, name == "real")
        modes.ROOT = picture_root


if __name__ == "__main__":
    main()
