"""Turn a jittery stream of gaze points into a steady pointer, deliberate blinks and dwells."""
import math
from collections import deque, namedtuple

import numpy as np


class Fixation:
    """Steady the gaze the way eyes really move: they rest (fixate), then jump (saccade).

    While the eye rests, the output is an average that gets steadier the longer the rest lasts. When several
    samples in a row agree that the gaze is somewhere else, the output jumps there at once.
    """
    MEMORY = .8  # s; longest averaging time, so slow drift is still followed

    def __init__(self, noise_cm):
        # a stray sample must not count as a jump, so the limits grow with this person's jitter
        self.far, self.near = max(1.5, 4 * noise_cm), max(.6, 1.6 * noise_cm)
        self.reset()

    def reset(self):
        self.center, self.age, self.t = None, 0.0, None
        self.recent = deque(maxlen=8)

    def __call__(self, x, t):
        x = np.asarray(x, float)
        self.recent.append(x)
        if self.center is None:
            self.center, self.t = x, t
            return x
        dt, self.t = t - self.t, t
        for count, limit in ((3, self.far), (8, self.near)):  # big jumps show in 3 samples, small ones in 8
            samples = list(self.recent)
            moved = np.linalg.norm(np.median(samples[-count:], axis=0) - self.center) > limit
            if len(samples) >= count and moved:
                # land on the newest samples only; older ones may still be from before the jump
                self.center, self.age = np.median(samples[-3:], axis=0), 3 * dt
                self.recent = deque(samples[-3:], maxlen=self.recent.maxlen)
                return self.center
        if np.linalg.norm(x - self.center) < self.far:
            self.age = min(self.age + dt, self.MEMORY)
            self.center = self.center + dt / (self.age + dt) * (x - self.center)
        return self.center


class Blink:
    """Tells a deliberate blink from an ordinary one by how long the eyes stay shut."""
    HALF_SHUT = 2  # s; lids that stay only half lowered this long are how the person looks now

    def __init__(self, usual):
        """usual: this person's open-eye ratio. Narrow eyes must not be taken for shut ones."""
        self.open = deque([usual] * 30, maxlen=150)  # kept when the face is lost; adapts as the light changes
        self.reset()

    def reset(self):
        self.since = self.half = None

    @property
    def closed(self):
        return self.since is not None

    def __call__(self, ear, t):
        """Seconds the eyes were shut, on the frame they reopen; otherwise 0."""
        base = np.median(self.open)
        shut = ear < base * .5
        # reopening needs a higher ratio than closing, so a half-shut eye does not flicker between states
        if shut or self.closed and ear < base * .7:
            if not self.closed:
                self.since = t
            self.half = None if shut else self.half or t
            if shut or t - self.half < self.HALF_SHUT:
                return 0
        held = t - self.since if self.closed else 0
        self.since = self.half = None
        self.open.append(ear)
        return held


class Dwell:
    """True once when the gaze stays inside a circle long enough; leaving the circle re-arms it."""

    def __init__(self, radius, seconds=1.0):
        self.radius, self.seconds = radius, seconds
        self.reset()

    def reset(self):
        self.center, self.start, self.fired = None, 0, False

    def __call__(self, p, t):
        if self.center is None or np.linalg.norm(p - self.center) > self.radius:
            self.center, self.start, self.fired = np.array(p), t, False
        if self.fired or t - self.start < self.seconds:
            return False
        self.fired = True
        return True


# raw and point are cm in the camera frame. blink and dwell ask for a click; cancel is a long eye closure.
Gaze = namedtuple("Gaze", "raw point blink dwell cancel")


class Tracker:
    """Calibration, steadying and click detection, with one rule for blinks and for a lost face."""
    BLINK = .3, 1.0    # s; ordinary blinks are shorter, resting the eyes is longer
    SETTLE = .15       # s; half-shut lids around a blink drag the iris estimate down
    DWELL_RADIUS = 1.6  # cm

    def __init__(self, calibration):
        self.calibration = calibration
        self.steady, self.blink = Fixation(calibration.noise_cm), Blink(calibration.ear)
        self.dwell = Dwell(max(self.DWELL_RADIUS, 3 * calibration.noise_cm))
        self.reset()

    def reset(self):
        self.blink.reset()
        self.restart()

    def restart(self):
        """Forget the current fixation, e.g. because the picture under the eyes just changed."""
        self.steady.reset()
        self.dwell.reset()
        self.history = deque(maxlen=30)  # (t, point), to look back to before a blink started
        self.anchor, self.reopened = None, -math.inf

    def __call__(self, o, t):
        """Obs or None -> Gaze, or None while there is no trustworthy gaze."""
        if o is None:
            self.reset()
            return None
        was_closed = self.blink.closed
        shut = self.blink(o.ear, t)
        if self.blink.closed:
            if not was_closed:
                before = [p for s, p in self.history if s <= t - .1]
                self.anchor = before[-1] if before else None
            return None
        if was_closed:
            anchor = self.anchor
            self.restart()
            self.reopened = t
            if anchor is not None and shut >= self.BLINK[0]:  # click where they looked before blinking
                deliberate = shut <= self.BLINK[1]
                return Gaze(anchor, anchor, deliberate, False, not deliberate)
        if t - self.reopened < self.SETTLE:
            return None
        raw = self.calibration(o)
        p = self.steady(raw, t)
        self.history.append((t, p))
        return Gaze(raw, p, False, self.dwell(p, t), False)
