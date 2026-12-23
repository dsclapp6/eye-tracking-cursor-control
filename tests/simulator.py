"""Stand-ins for the camera and the Mac, so that the self-check can run every mode without touching either.

They feed the app made-up measurements that differ from what eye_cursor/gaze.py assumes. This only checks that the code
does what it should. How well the app follows eyes is measured on photos of real people: see benchmarks/.
"""
import math

import cv2
import numpy as np

import eye_cursor.modes as modes
from eye_cursor.gaze import EYES, MP_HALF_FOV, Obs, observe
from eye_cursor.modes import ROOT, App

W, H = 1280, 720
DISPLAY = ((1512, 982), 50.2, 32)  # this MacBook's screen
DT = 1 / 30
PEOPLE = dict(tidy=dict(), rough=dict(noise=3, bend=.045))


def rotation(yaw, pitch, roll):
    (cy, cp, cr), (sy, sp, sr) = np.cos((yaw, pitch, roll)), np.sin((yaw, pitch, roll))
    return (np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cp, sp], [0, -sp, cp]])
            @ np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]]))


class Person:
    """Looks at app.target (or self.look) with human-like delay, head sway, blinks and landmark errors."""

    def __init__(self, seed=0, noise=1.0, bend=0.0, lids=1.0, lap=0.0, glasses=0.0):
        """noise: frame-to-frame landmark error. bend: error that varies with where they look, in cm of iris.
        lids: how open the eyes are, compared with ordinary ones.
        lap: 1 for a laptop on someone's lap: it creeps to and fro by about 1.5 cm and 2.5 degrees within a minute or so, and every
        8 s or so a bump shakes it by about 0.7 degrees. glasses: 1 for lenses that catch the light: jitter grows by
        half, and a fifth of the time a reflection drags one iris 0.15 cm aside. These sizes are guesses."""
        self.rng = np.random.default_rng(seed)
        self.noise, self.bend, self.lids, self.lap, self.glasses = noise * (1 + .5 * glasses), bend, lids, lap, glasses
        self.extra = np.random.default_rng(1000 + seed)  # its own dice, so that the other people stay as they were
        self.rates, self.starts, self.bump = 2 * math.pi / self.extra.uniform(30, 90, 4), self.extra.uniform(0, 6, 4), -9.0
        self.glare, self.covered = None, [False, False]
        self.t, self.app, self.look, self.eye_px = 0.0, None, None, np.array([756., 500.])
        self.r, self.c = 1.0 + self.rng.normal(0, .06), .8 + self.rng.normal(0, .06)
        self.kappa = self.rng.normal(0, math.radians(2), 2)  # line of sight is not the eyeball's axis
        self.shrink = np.array([.85, .7])                     # landmark nets under-report eye rotation
        self.drift, self.phase = np.zeros(2), self.rng.uniform(0, 6, 5)
        self.face, self.shut, self.turning, self.natural_blinks = True, False, False, True
        self.waves = self.rng.uniform(-1, 1, (4, 4)) * [3, 3, 3, 6]
        self.lean = np.zeros(3)  # shift of the whole head, cm
        self.hook = lambda t: None
        self.frame = np.zeros((H, W, 3), np.uint8)

    def __call__(self):
        self.t += DT
        t = self.t
        self.hook(t)
        goal = self.look if self.look is not None else self.app.target
        if goal is not None:
            self.eye_px = self.eye_px + .5 * (np.array(goal) - self.eye_px)  # reaches the target in ~0.2 s
        frame = self.frame
        if not self.face:
            return t, None, frame
        s = np.sin(np.array([.31, .23, .17, .4, .27]) * t + self.phase)
        head = np.array([1.5 * s[0], -8 + s[1], -58 + 2 * s[2]]) + self.lean
        yaw, pitch, roll = math.radians(3) * s[3], math.radians(2) * s[4], .03 * s[0]
        if self.turning:
            yaw += math.radians(12) * math.sin(1.6 * t)
            pitch += math.radians(8) * math.sin(1.0 * t)
        R = rotation(yaw, pitch, roll)
        if self.lap:  # the camera and the screen move together, so to the camera it is the head that moves
            *creep, tilt = self.lap * math.sqrt(2) * np.array([1.5, 1.5, 1.5, 2.5]) * np.sin(self.rates * t + self.starts)
            if self.extra.random() < DT / 8:
                self.bump = t
            since = t - self.bump
            shake = .7 * self.lap * math.exp(-since / .4) * math.sin(2 * math.pi * 4 * since)
            tip, hinge = rotation(0, math.radians(tilt + shake), 0), np.array([0, -20, 0])
            head, R = tip @ (head - hinge) + hinge + creep, tip @ R
        if self.glasses:
            if self.glare and t > self.glare[0]:
                self.glare = None
            if not self.glare and self.extra.random() < DT / 8:  # 2 s, every 10 s
                way = self.extra.uniform(0, 2 * math.pi)
                # the page's test for reflections is assumed to notice half of them
                self.glare = (t + 2, self.extra.integers(2), .15 * np.array([math.cos(way), math.sin(way), 0]), self.extra.random() < .5)
        self.covered = [bool(self.glare and self.glare[1] == e and self.glare[3]) for e in (0, 1)]
        ppcm = self.app.ppcm
        target = np.array([(self.app.w / 2 - self.eye_px[0]) / ppcm, -self.eye_px[1] / ppcm, 0])
        shut = self.shut or (self.natural_blinks and t % 4 < .15)
        self.drift = .95 * self.drift + self.rng.normal(0, .003 * self.noise, 2)
        u = self.eye_px / [self.app.w, self.app.h]
        # no simple formula can undo this part, like the uneven errors of a real landmark detector
        bent = self.bend * np.array([sum(np.sin(a * u[0] + b * u[1] + 2 * c) for a, b, c, _ in self.waves[i:i + 2]) / 2
                                     for i in (0, 2)])
        f = W / 2 / math.tan(math.radians(61) / 2)  # the real lens; gaze.py guesses 65 degrees
        proj = lambda P: np.array([W / 2 + P[0] * f / -P[2], H / 2 - P[1] * f / -P[2]])
        points = np.zeros((478, 2))
        for side, (iris, a, b, up, low) in zip((-1, 1), EYES):
            ball = head + R @ [3.2 * side, 3, 2]
            g = target - ball
            g = g / np.linalg.norm(g) + [*self.kappa, 0]
            g /= np.linalg.norm(g)
            rest = R[:, 2]
            g[:2] = rest[:2] + self.shrink * (g[:2] - rest[:2])
            mid = ball + R @ [0, 0, self.c]
            lid = .03 if shut else self.lids * (.42 + .25 * (g[1] - rest[1]))
            noise = lambda: self.rng.normal(0, .006 * self.noise, 3)
            points[iris] = proj(ball + self.r * g + noise() + [*(self.drift + bent), 0] - ([0, .15, 0] if shut else 0))
            if self.glare and self.glare[1] == (side + 1) // 2:
                points[iris] += f / -ball[2] * self.glare[2][:2]
            for i, at in ((a, [-1.5, 0, 0]), (b, [1.5, 0, 0]), (up, [0, lid, 0]), (low, [0, -lid, 0])):
                points[i] = proj(mid + R @ at + noise())
        pose = np.eye(4)
        pose[:3, :3] = rotation(yaw + self.rng.normal(0, .004), pitch - .18 + self.rng.normal(0, .004), roll)
        if self.lap:
            pose[:3, :3] = tip @ pose[:3, :3]
        pose[:3, 3] = head
        pose[2, 3] *= H / 2 / math.tan(MP_HALF_FOV) / f  # MediaPipe's depth depends on the lens it assumes
        self.points, self.pose = points, pose
        return t, observe(points, pose, W, H), frame


class Window:
    def __init__(self, *_, overlay=False):
        self.keys, self.image, self.visible = [], None, False

    def open(self): self.visible = True
    def hide(self): self.visible = False
    def show(self, image): self.image = image
    def key(self): return self.keys.pop(0) if self.keys else ""


class Mouse:
    def __init__(self):
        self.at, self.moves, self.clicks, self.ok = (0, 0), 0, [], True

    def allowed(self): return self.ok
    def position(self): return self.at
    def move(self, p): self.at, self.moves = p, self.moves + 1
    def click(self, p): self.clicks.append(p)


class Mac:
    """Stands in for the eye_cursor.mac module."""
    Window, Mouse = Window, Mouse

    def __init__(self):
        self.picture = cv2.imread(str(ROOT / "assets" / "sample_page.png"))
        self.picture = cv2.resize(self.picture, (1512, 982), interpolation=cv2.INTER_AREA)
        self.boxes, self.see = [], True

    def display(self):
        return (1512, 982), 50.2, 32  # a 14-inch MacBook Pro

    def ask_to_see_screen(self):
        return self.see

    def capture(self, region):
        x, y, w, h = (int(v) for v in region)
        return self.picture[y:y + h, x:x + w] if self.see else None

    def buttons(self, region, near):
        return self.boxes

    def GlobalKeys(self, on_key):
        self.press = on_key
        return self

    def start(self): pass


def make(seed=0, distance=58, **traits):
    """App wired to the stand-ins -> (app, person, mac)."""
    person, mac = Person(seed, **traits), Mac()
    app = App(person, mac, distance, mac.picture)
    person.app = app
    return app, person, mac


def calibrate(app, person):
    began = person.t
    person.hook = lambda t: setattr(person, "turning", t - began > 17)  # roughly the head-turning stage
    app.calibrate()
    person.hook, person.turning = lambda t: None, False


def session(seed, **traits):
    """Calibrate once and keep the samples."""
    app, person, mac = make(seed, **traits)
    app.canvas = lambda: app.blank  # drawing is slow and nobody is watching
    app.text = app.circle = lambda *args: None
    calibrate(app, person)
    with np.load(modes.ROOT / "calibration.npz") as z:
        data = [Obs(*row) for row in z["obs"]], z["targets"], z["groups"]
    return app, person, mac, data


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
