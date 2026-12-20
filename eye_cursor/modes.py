"""The screens and modes: calibrate, practice, eye cursor, accuracy test, heatmap."""
import os
import time
import zipfile
from pathlib import Path

import cv2
import numpy as np

from .gaze import Calibration, Obs, clean, degrees
from .picker import Control, Picker
from .tracking import Tracker

ROOT = Path(__file__).parent.parent
BG, FG, DIM = (32, 28, 26), (240, 240, 240), (165, 160, 155)
ACCENT, GOOD, BAD = (60, 190, 255), (130, 210, 120), (90, 90, 240)  # BGR
ESC = "\x1b"

CAL_DOTS = [(x, y) for y in (.08, .5, .92) for x in (.06, .5, .94)]
# none of these are calibration dots, so the test cannot just replay what was fitted
TEST_DOTS = [(.25, .25), (.75, .25), (.5, .3), (.12, .6), (.88, .6), (.28, .75), (.72, .75), (.5, .85)]
SETTLE, COLLECT, HEAD = .8, .7, 5.0  # seconds: eyes travel to the dot, samples taken, head-turn stage
MAX_TOUCH_UP = 5  # cm; a bigger shift means something went wrong


class Back(Exception):
    """Esc: leave this mode."""


class Quit(Exception):
    """Q: leave the app."""


def heat_overlay(image, seconds, sigma):
    """Tint image by how long the gaze rested near each pixel."""
    heat = cv2.GaussianBlur(seconds.astype(np.float32), (0, 0), sigma)
    if heat.max() <= 0:
        return image.copy()
    heat /= heat.max()
    color = cv2.applyColorMap((heat * 255).astype(np.uint8), cv2.COLORMAP_TURBO)
    alpha = (.65 * np.clip(heat * 2.5, 0, 1))[..., None]
    return (image * (1 - alpha) + color * alpha).astype(np.uint8)


class App:
    """Runs the modes. `sense` and `system` (normally the mac module) are passed in so tests can simulate them."""

    def __init__(self, sense, system, distance=None, image=None):
        self.sense, self.system = sense, system
        (self.w, self.h), self.ppcm, self.notch = system.display()
        self.area = 0, self.notch, self.w, self.h - self.notch
        self.distance, self.image = distance, image
        self.screen = system.Window(0, 0, self.w, self.h)
        self.zoom = system.Window(0, 0, self.w, self.h, overlay=True)
        self.panel = system.Window(self.w - 440, self.h - 204, 420, 104, overlay=True)
        self.control = Control(system.Mouse())
        self.blank = np.full((self.h, self.w, 3), BG, np.uint8)
        self.d_scale, self.measured, self.tracker, self.clicks = 1.0, False, None, "blink"
        self.target = None  # where the user is asked to look, if anywhere

    # screen points <-> cm in the camera frame. Assumes the camera sits at the top center of the screen;
    # calibration absorbs a moderate offset. x flips because the camera faces the user.
    def to_cm(self, p):
        return np.array([(self.w / 2 - p[0]) / self.ppcm, -p[1] / self.ppcm])

    def to_px(self, c):
        return (float(np.clip(self.w / 2 - c[0] * self.ppcm, 0, self.w - 1)),
                float(np.clip(-c[1] * self.ppcm, 0, self.h - 1)))

    def at(self, f):
        """Fraction of the usable screen -> point, keeping clear of the notch."""
        return f[0] * self.w, self.notch + f[1] * (self.h - self.notch)

    def tick(self, window_keys=True):
        """Next camera frame -> (time, Obs or None, key pressed or '')."""
        t, o, self.frame = self.sense()
        key = self.screen.key()
        if not window_keys:
            key = ""
        if key == "q":
            raise Quit
        if key == ESC:
            raise Back
        return t, o and o._replace(d=o.d * self.d_scale), key

    # ------------------------------------------------------------- drawing
    def canvas(self):
        return self.blank.copy()  # filling it afresh every frame is slow

    def text(self, img, s, x, y, size=.8, color=FG, center=False):
        if center:
            x -= cv2.getTextSize(s, cv2.FONT_HERSHEY_SIMPLEX, size, 1)[0][0] / 2
        cv2.putText(img, s, (int(x), int(y)), cv2.FONT_HERSHEY_SIMPLEX, size, color, 1, cv2.LINE_AA)

    def circle(self, img, p, r, color, thick=-1):
        cv2.circle(img, (int(p[0]), int(p[1])), int(r), color, thick, cv2.LINE_AA)

    # --------------------------------------------------------- calibration
    def watch_dot(self, p, label, seconds, take, settle=SETTLE):
        """Show a shrinking dot; after it settles call take(t, obs) until `seconds` of face time passed."""
        self.target = p
        got, start, last = 0.0, None, None
        while got < seconds:
            t, o, _ = self.tick()
            start = t if start is None else start
            if o and t - start > settle:
                take(t, o)
                got += min(t - last, .1)  # time without a face does not count
            last = t
            img = self.canvas()
            left = max(0, 1 - (t - start) / (settle or SETTLE))
            self.circle(img, p, 9 + 26 * left, ACCENT)
            self.circle(img, p, 3, BG)
            note = label if o else "I can't see your face"
            below = p[1] + (-60 if p[1] > self.h * .7 else 75)
            if note:
                self.text(img, note, np.clip(p[0], self.w * .27, self.w * .73), below, .8, FG if o else BAD, True)
            self.screen.show(img)

    def calibrate(self):
        samples, targets, groups = [], [], []
        # scattered order, so nobody can predict the next dot and look there early
        stages = [(CAL_DOTS[i], "", COLLECT, SETTLE) for i in (4, 0, 8, 2, 6, 1, 7, 3, 5)]
        stages[0] = (CAL_DOTS[4], "Look at each dot until it moves", COLLECT, 2)
        stages.append(((.5, .5), "Keep looking at the dot while you slowly turn your head a little: "
                                 "left, right, up, down", HEAD, 2))
        for i, (dot, label, seconds, settle) in enumerate(stages):
            got = []
            self.watch_dot(self.at(dot), label, seconds, lambda t, o: got.append(o), settle)
            ear = np.median([o.ear for o in got])
            got = [o for o in got if o.ear > .7 * ear]  # blinks
            if seconds != HEAD:  # turning the head moves the iris in the eye, which is not a stray glance
                got = clean(got)
            samples += got
            targets += [self.to_cm(self.at(dot))] * len(got)
            groups += [i] * len(got)
        numbers = np.array(samples)
        self.measured = bool(self.distance)
        if self.distance:  # replace the guessed camera focal length with the measured distance
            k = self.distance / np.median(numbers[:, 2])
            numbers[:, 2] *= k
            self.d_scale *= k
        unfinished = ROOT / "calibration-unfinished.npz"  # so that quitting halfway cannot damage the saved one
        np.savez(unfinished, obs=numbers, targets=targets, groups=groups, d_scale=self.d_scale, measured=self.measured)
        os.replace(unfinished, ROOT / "calibration.npz")
        self.fit(numbers, targets, groups)

    def fit(self, numbers, targets, groups):
        cal = Calibration([Obs(*row) for row in numbers], targets, groups)
        self.tracker = Tracker(cal)
        deg = np.degrees(np.arctan2(cal.cv_error_cm, np.median(numbers[:, 2])))
        poor = deg > 5
        self.notice = (f"Calibrated. Dots left out of the fit were missed by {deg:.1f} degrees on average"
                       + (": poor. Try again with more light on your face." if poor else "."), BAD if poor else GOOD)

    def load(self):
        """Reuse the last calibration, if there is one."""
        path = ROOT / "calibration.npz"
        if path.exists():
            try:
                with np.load(path) as saved:
                    numbers, targets, groups = saved["obs"], saved["targets"], saved["groups"]
                    self.d_scale = float(saved["d_scale"])
                    self.measured = "measured" in saved and bool(saved["measured"])
                if not (np.isfinite(numbers).all() and np.isfinite(targets).all()):
                    raise ValueError("numbers missing")
                self.fit(numbers, targets, groups)
            except (OSError, EOFError, KeyError, IndexError, TypeError, ValueError, zipfile.BadZipFile):
                self.d_scale, self.measured, self.tracker = 1.0, False, None
                kept = path.with_name(time.strftime("calibration-damaged-%Y%m%d-%H%M%S.npz"))
                path.rename(kept)
                self.notice = (f"The saved calibration could not be read (kept as {kept.name}). Press 1 to calibrate.", BAD)
                return
            self.notice = ("Last calibration loaded. Press 2 for a quick touch-up, or 1 if you moved a lot.", FG)

    def touch_up(self):
        """One dot: shift the old calibration to fit how the person sits now."""
        goal, got = self.at((.5, .5)), []
        self.watch_dot(goal, "Look at the dot", COLLECT, lambda t, o: got.append(o), 1.5)
        cal = self.tracker.calibration
        seen = [o for o in got if o.ear > .7 * cal.ear]
        shift = cal.miss(clean(seen), self.to_cm(goal)) if len(seen) > len(got) / 2 else None
        if shift is None:
            self.notice = ("Not touched up: your eyes looked shut. Press 2 to try again.", BAD)
        elif np.linalg.norm(shift) > MAX_TOUCH_UP:
            self.notice = (f"Not touched up: that would move the aim {np.linalg.norm(shift):.0f} cm. "
                           "Look at the dot, or press 1 to calibrate again.", BAD)
        else:
            cal.offset = cal.offset + shift
            self.notice = ("Touched up.", GOOD)

    # ------------------------------------------------------------ clicking
    def next_clicks(self):
        self.clicks = {"blink": "dwell", "dwell": "none", "none": "blink"}[self.clicks]

    def pick(self, picker, t, g):
        """Feed one gaze sample to the two-step picker -> screen point to click, or None."""
        was_open = picker.open
        trigger = bool(g) and {"blink": g.blink, "dwell": g.dwell, "none": False}[self.clicks]
        p = picker(t, self.to_px(g.point) if g else None, trigger, bool(g) and g.cancel)
        if picker.open != was_open:
            self.tracker.restart()  # the picture just changed under their eyes
        return p

    def practice(self, seed=None):
        """Twelve buttons of three sizes to hit with the eyes. Touches nothing outside this window."""
        rng = np.random.default_rng(seed)
        sizes = [(150, 64), (92, 42), (50, 34)]
        ax, ay, aw, ah = self.area
        cells = [(c, r) for r in range(4) for c in range(6)]
        boxes = [(ax + (c + .5) * aw / 6 - sizes[i % 3][0] / 2, ay + (r + .5) * ah / 4.4 - sizes[i % 3][1] / 2,
                  *sizes[i % 3]) for i, (c, r) in enumerate(cells)]
        goals = [int(i) for k in range(3) for i in rng.permutation(np.arange(k, 24, 3))[:4]]
        goals = [goals[i] for i in rng.permutation(12)]

        def board(goal):
            img = self.canvas()
            for i, (x, y, w, h) in enumerate(boxes):
                corners = (int(x), int(y)), (int(x + w), int(y + h))
                cv2.rectangle(img, *corners, ACCENT if i == goal else (74, 68, 64), -1, cv2.LINE_AA)
            return img

        def capture(region):
            x, y, w, h = (int(v) for v in region)
            return board(goal)[y:y + h, x:x + w]

        picker = Picker(self.area, capture, lambda area, near: boxes)
        hits, times, flash = {s: [] for s in sizes}, [], None
        self.tracker.reset()
        start = None
        for goal in goals:
            x, y, w, h = boxes[goal]
            while True:
                t, o, key = self.tick()
                start = t if start is None else start
                if key == "b":
                    self.next_clicks()
                g = self.tracker(o, t)
                center = (x + w / 2, y + h / 2)
                p = self.pick(picker, t, g)
                self.target = picker.zoomed(*center) if picker.open else center
                img = board(goal)
                if picker.open:
                    picker.draw(img)
                elif g:
                    self.circle(img, self.to_px(g.raw), 3, DIM)
                    self.circle(img, self.to_px(g.point), 14, ACCENT, 3)
                if flash and t - flash[1] < .5:
                    self.circle(img, flash[0], 14 + 100 * (t - flash[1]), flash[2], 3)
                tip = {"blink": "shut both eyes for half a second", "dwell": "keep looking at it for a second",
                       "none": "clicking is off"}[self.clicks]
                self.text(img, f"Hit the bright button: {tip}. Then again in the close-up.   "
                               "B: other click type   Esc: menu" if o else "I can't see your face",
                          self.w / 2, self.h - 22, .55, FG if o else BAD, True)
                self.screen.show(img)
                if p:
                    hit = x <= p[0] <= x + w and y <= p[1] <= y + h
                    hits[w, h].append(hit)
                    times.append(t - start)
                    flash, start = (p, t, GOOD if hit else BAD), t
                    break
        lines = [f"Hit {sum(map(sum, hits.values()))} of {len(goals)} buttons, {np.median(times):.1f} s each"]
        lines += [f"{w / self.ppcm:.1f} x {h / self.ppcm:.1f} cm: {sum(v)} of {len(v)}" for (w, h), v in hits.items()]
        print("\nPRACTICE", *lines, sep="\n  ")
        img = self.canvas()
        self.results(img, lines)
        return lines, hits

    def results(self, img, lines, note="Space: menu"):
        """Show summary lines until Space is pressed."""
        for i, s in enumerate(lines):
            self.text(img, s, self.w / 2, self.h * .44 + 34 * i, .9 if i == 0 else .65, FG if i == 0 else DIM, True)
        self.text(img, note, self.w / 2, self.h - 24, .55, DIM, True)
        self.screen.show(img)
        while self.tick()[2] != " ":
            pass

    def cursor(self):
        """Drive the real cursor. Only the global keys count here, because another app is in front."""
        pending, leave = [], []

        def on_key(name):  # runs on the keyboard thread
            if name == "kill":
                self.control.stop("off: Esc pressed")
                pending.clear()
            else:
                (leave if name == "menu" else pending).append(name)

        picker = self.picker = Picker(self.area, self.system.capture, self.system.buttons)
        keys = self.system.GlobalKeys(on_key)
        self.tracker.reset()
        self.control.stop("off")
        self.screen.hide()
        close_up = self.system.ask_to_see_screen()
        self.panel.open()
        keys.start()
        try:
            while not leave:
                t, o, _ = self.tick(window_keys=False)
                while pending:
                    if pending.pop(0) == "toggle":
                        self.control.toggle(t)
                    else:
                        self.next_clicks()
                self.control.check(t, o is not None)
                g, was_open, p = self.tracker(o, t), picker.open, None
                if self.control.on:
                    p = self.pick(picker, t, g)
                else:
                    picker.close()
                if picker.open:
                    img = self.canvas()
                    picker.draw(img)
                    self.zoom.show(img)
                    if not was_open:
                        self.zoom.open()
                elif was_open:
                    self.zoom.hide()
                if p:
                    self.control.click(p)
                elif g and not picker.open:
                    self.control.move(self.to_px(g.point))
                self.panel.show(self.status(close_up))
        finally:
            self.control.stop("off")
            keys.stopped = True
            self.zoom.hide()
            self.panel.hide()
            self.screen.open()

    def status(self, close_up):
        """The small always-visible panel."""
        img = np.full((104, 420, 3), BG, np.uint8)
        self.circle(img, (22, 24), 8, GOOD if self.control.on else DIM)
        self.text(img, f"Eye cursor {self.control.why}", 40, 31, .6)
        keys = "Control+Option+G on/off   Esc: stop"
        self.text(img, keys if close_up else "No close-up: allow Screen Recording, restart Terminal", 14, 60, .48,
                  DIM if close_up else BAD)
        self.text(img, f"Control+Option  B: clicks = {self.clicks}   M: menu", 14, 86, .48, DIM)
        return img

    # ---------------------------------------------------------- other modes
    def accuracy(self):
        self.tracker.reset()
        rows = []
        for dot in TEST_DOTS:
            p, got = self.at(dot), []

            def take(t, o):
                g = self.tracker(o, t)
                if g:
                    got.append((g.raw, g.point, (o.ex, o.ey, o.d)))

            # the tracker also runs while the eyes settle, or its filter would start on the dot for free
            self.watch_dot(p, "Look at each dot" if not rows else "", SETTLE + COLLECT, take, settle=0)
            got = got[-int(len(got) * COLLECT / (SETTLE + COLLECT)):]
            if not got:
                rows.append(None)
                continue
            raw, smooth, eye = (np.array(v) for v in zip(*got))
            eye, goal = np.median(eye, axis=0), self.to_cm(p)
            mean = smooth.mean(0)
            rows.append(dict(
                target=p, mean=self.to_px(mean), px=np.linalg.norm(mean - goal) * self.ppcm,
                deg=degrees(mean, goal, eye),
                jitter_raw=np.sqrt(((raw - raw.mean(0)) ** 2).sum(1).mean()) * self.ppcm,
                jitter=np.sqrt(((smooth - mean) ** 2).sum(1).mean()) * self.ppcm, d=eye[2]))
        ok = [r for r in rows if r]
        missed = len(rows) - len(ok)
        if not ok:
            self.notice = ("Accuracy test got no usable gaze samples.", BAD)
            return None
        mean = lambda k: float(np.mean([r[k] for r in ok]))
        worst = max(ok, key=lambda r: r["px"])
        source = "measured" if self.measured else "guessed: calibrate with --distance to measure it"
        lines = [
            f"Average error {mean('px'):.0f} px = {mean('deg'):.1f} degrees",
            f"Worst dot {worst['px']:.0f} px = {worst['deg']:.1f} degrees",
            f"Jitter {mean('jitter_raw'):.0f} px raw, {mean('jitter'):.0f} px smoothed",
            f"Eye distance {mean('d'):.0f} cm ({source})",
        ] + ([f"{missed} dots had no usable samples and are left out"] if missed else [])
        print("\nACCURACY TEST", *lines, sep="\n  ")
        img = self.canvas()
        for r in ok:
            cv2.line(img, *(tuple(int(v) for v in r[k]) for k in ("target", "mean")), DIM, 1, cv2.LINE_AA)
            self.circle(img, r["target"], 12, FG, 1)
            self.circle(img, r["mean"], 6, ACCENT)
        self.results(img, lines, "circle = where you looked, dot = where I thought you looked. Space: menu")
        return dict(px=mean("px"), deg=mean("deg"), missed=missed)

    def heatmap(self):
        self.tracker.reset()
        room = self.h - self.notch
        k = min(self.w / self.image.shape[1], room / self.image.shape[0])
        pic = cv2.resize(self.image, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR)
        ph, pw = min(pic.shape[0], room), min(pic.shape[1], self.w)
        pic, x0, y0 = pic[:ph, :pw], (self.w - pw) // 2, self.notch + (room - ph) // 2
        page = self.canvas()
        page[y0:y0 + ph, x0:x0 + pw] = pic
        self.screen.show(page)  # no gaze dot here: it would pull the eyes and spoil the recording
        seconds, last = np.zeros((ph, pw)), None
        while True:
            t, o, key = self.tick()
            g = self.tracker(o, t)
            if g and last is not None:
                x, y = self.w / 2 - g.raw[0] * self.ppcm - x0, -g.raw[1] * self.ppcm - y0
                if 0 <= x < pw and 0 <= y < ph:  # looking off the picture counts for nothing
                    seconds[int(y), int(x)] += min(t - last, .1)
            last = t
            if key == " ":
                break
        result = heat_overlay(pic, seconds, sigma=self.ppcm)  # 1 cm is about 1 degree, the eye's sharp spot
        path = self.save(result)
        page[y0:y0 + ph, x0:x0 + pw] = result
        cv2.rectangle(page, (0, self.h - 40), (self.w, self.h), BG, -1)
        self.results(page, [], f"{seconds.sum():.0f} s of gaze, saved to {path}. Space: menu")
        return seconds

    def save(self, picture):
        path = ROOT / "heatmaps" / time.strftime("%Y%m%d-%H%M%S.png")
        path.parent.mkdir(exist_ok=True)
        if not cv2.imwrite(str(path), picture):
            raise OSError(f"could not write {path}")
        return path.relative_to(ROOT)

    # ---------------------------------------------------------------- menu
    def run(self):
        self.notice = ("Press 1 to calibrate. Sit comfortably, light on your face, screen at arm's length.", FG)
        self.load()
        modes = {"1": ("Calibrate (about 25 s)", self.calibrate), "2": ("Touch up (one dot)", self.touch_up),
                 "3": ("Practice clicking", self.practice), "4": ("Eye cursor", self.cursor),
                 "5": ("Accuracy test", self.accuracy), "6": ("Heatmap", self.heatmap)}
        self.screen.open()
        while True:
            try:
                _, o, key = self.tick()
            except (Quit, Back):
                return
            if key in modes and key != "1" and not self.tracker:
                self.notice = ("Calibrate first: press 1.", BAD)
            elif key in modes:
                try:
                    modes[key][1]()
                except Back:
                    pass
                except Quit:
                    return
                self.target = None
            else:
                self.screen.show(self.menu(modes, o))

    def menu(self, modes, o):
        img, x, y = self.canvas(), self.w * .12, self.h * .38
        self.text(img, "Eye cursor", x, self.h * .2, 1.5)
        self.text(img, self.notice[0], x, self.h * .27, .65, self.notice[1])
        for i, (k, (name, _)) in enumerate(modes.items()):
            self.text(img, f"{k}   {name}", x, y + 46 * i, .85, FG if k == "1" or self.tracker else DIM)
        self.text(img, "Q   Quit", x, y + 46 * len(modes), .85)
        # the camera picture is only for framing yourself; it is never stored
        small = cv2.resize(self.frame[:, ::-1], (480, 480 * self.frame.shape[0] // self.frame.shape[1]))
        right, top = int(self.w * .88), int(self.h * .35)
        img[top:top + small.shape[0], right - 480:right] = small
        self.text(img, f"Face found, about {o.d:.0f} cm away" if o else "No face found: more light, or try another "
                  "camera number", right - 480, top + small.shape[0] + 32, .55, GOOD if o else BAD)
        return img
