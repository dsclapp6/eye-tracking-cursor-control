"""Make coarse gaze good enough to click with, and decide when it may drive the real cursor."""
import cv2
import numpy as np


def snap(p, boxes, reach):
    """Pull a point onto the nearest (x, y, w, h) box within reach -> (point, box or None)."""
    best = None
    for box in boxes:
        x, y, w, h = box
        gap = np.hypot(max(x - p[0], 0, p[0] - x - w), max(y - p[1], 0, p[1] - y - h))
        if gap <= reach and (best is None or (gap, w * h) < best[0]):  # inside several: the smallest wins
            best = (gap, w * h), box
    if not best:
        return p, None
    x, y, w, h = best[1]
    # the edge of a button is a risky place to click, so stay within its middle half
    return (float(np.clip(p[0], x + w / 4, x + 3 * w / 4)), float(np.clip(p[1], y + h / 4, y + 3 * h / 4))), best[1]


class Picker:
    """Click in two steps. The first signal magnifies the area around the gaze; the second picks inside it.

    The eye tracker's error stays the same size on the screen, but the picture is ZOOM times bigger, so the
    error shrinks ZOOM times. Nothing is clicked by the first signal, which also absorbs accidental ones.
    Looking near an edge slides the view that way, so a target that missed the close-up can still be reached.
    """
    ZOOM = 6  # chosen together with SLIDE in benchmarks/compare.py
    TIMEOUT = 8  # s
    REACH = 22   # screen points; how far a button pulls on the aim
    EDGE, SLIDE = .2, .6  # sliding starts this close to an edge, and speeds up to this many views per second

    def __init__(self, area, capture, buttons):
        """area: usable screen (x, y, w, h). capture(area) -> picture or None. buttons(area, near) -> boxes."""
        self.area, self.capture, self.buttons = area, capture, buttons
        self.close()

    def close(self):
        self.region = self.picture = self.box = None
        self.boxes = []

    @property
    def open(self):
        return self.region is not None

    def __call__(self, t, p, trigger, cancel):
        """p: gaze in screen points or None -> the screen point to click, or None."""
        if not self.open:
            return self._begin(t, p) if trigger and p else None
        if cancel or t - self.since > self.TIMEOUT:
            self.close()
        elif p:
            self._slide(t, p)
            (x, y, _, _), (ax, ay, _, _) = self.region, self.area
            self.aim, self.box = snap((x + (p[0] - ax) / self.ZOOM, y + (p[1] - ay) / self.ZOOM),
                                      self.boxes, self.REACH)
            if trigger:
                self.close()
                return self.aim
        return None

    def _begin(self, t, p):
        ax, ay, aw, ah = self.area
        w, h = aw / self.ZOOM, ah / self.ZOOM
        x, y = np.clip(p[0] - w / 2, ax, ax + aw - w), np.clip(p[1] - h / 2, ay, ay + ah - h)
        self.page, self.all_boxes = self.capture(self.area), self.buttons(self.area, p)
        if self.page is None:  # no permission to see the screen: click directly, still helped by snapping
            return snap(p, self.all_boxes, 2 * self.REACH)[0]
        self.since, self.last, self.aim = t, t, p
        self._show((float(x), float(y), w, h))
        return None

    def _show(self, region):
        self.region = x, y, w, h = region
        # only buttons that can be seen in the close-up may pull on the aim
        self.boxes = [b for b in self.all_boxes
                      if b[0] < x + w and b[0] + b[2] > x and b[1] < y + h and b[1] + b[3] > y]
        (ax, ay, aw, ah), k = self.area, self.page.shape[1] / self.area[2]  # k: picture pixels per screen point
        self.picture = cv2.warpAffine(self.page, np.array([[k / self.ZOOM, 0, (x - ax) * k],
                                                           [0, k / self.ZOOM, (y - ay) * k]]), (int(aw), int(ah)),
                                      flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)

    def _slide(self, t, p):
        x, y, w, h = self.region
        start, size = np.array(self.area[:2]), np.array(self.area[2:])
        at = (np.array(p) - start) / size  # 0 to 1 across the close-up
        push = np.clip((at - (1 - self.EDGE)) / self.EDGE, 0, 1) - np.clip((self.EDGE - at) / self.EDGE, 0, 1)
        dt, self.last = min(t - self.last, .1), t
        nx, ny = np.clip((x, y) + push * self.SLIDE * dt * [w, h], start, start + size - [w, h])
        if (nx, ny) != (x, y):
            self.since = t  # the time limit only runs while the view stands still
            self._show((float(nx), float(ny), w, h))

    def zoomed(self, x, y):
        """Where a screen point appears in the magnified view."""
        return (int(self.area[0] + (x - self.region[0]) * self.ZOOM), int(self.area[1] + (y - self.region[1]) * self.ZOOM))

    def _outline(self, image, box, color, thickness):
        x, y, w, h = box
        area = tuple(int(v) for v in self.area)
        inside = image[area[1]:area[1] + area[3], area[0]:area[0] + area[2]]  # do not paint outside the close-up
        corners = (np.subtract(self.zoomed(*c), area[:2]).tolist() for c in ((x, y), (x + w, y + h)))
        cv2.rectangle(inside, *corners, color, thickness, cv2.LINE_AA)

    def draw(self, image):
        """Paint the magnified view, the buttons in it and the current aim onto a full-screen image."""
        x, y, w, h = (int(v) for v in self.area)
        image[y:y + h, x:x + w] = self.picture
        for box in self.boxes:
            self._outline(image, box, (200, 170, 90), 2)
        accent = (0, 120, 255)
        if self.box:
            self._outline(image, self.box, accent, 5)
        c = self.zoomed(*self.aim)
        cv2.circle(image, c, 15, (255, 255, 255), 5, cv2.LINE_AA)  # white under orange shows on any picture
        cv2.circle(image, c, 15, accent, 3, cv2.LINE_AA)
        cv2.rectangle(image, (x, y), (x + w - 1, y + h - 1), accent, 6)


class Control:
    """Decides whether gaze may drive the real cursor. Every doubt ends in off."""
    LOST, HAND = .5, 40  # s without a face; points the cursor may be from where we put it

    def __init__(self, mouse):
        self.mouse, self.on, self.why, self.sent, self.seen = mouse, False, "off", [], 0

    def stop(self, why):
        self.on, self.why = False, why

    def toggle(self, t):
        if self.on:
            self.stop("off")
        elif not self.mouse.allowed():
            self.stop("needs Accessibility permission")
        else:
            self.sent, self.seen, self.on, self.why = [], t, True, "ON"

    def check(self, t, face):
        """Run every frame: switch off if the face is gone or a hand moved the mouse."""
        if face:
            self.seen = t
        elif t - self.seen > self.LOST:
            self.stop("off: face lost")
        if self.on and self.sent:
            x, y = self.mouse.position()
            if min(np.hypot(x - a, y - b) for a, b in self.sent) > self.HAND:
                self.stop("off: you moved the mouse")

    def move(self, p):
        if self.on:  # looked up at the last moment: Esc arrives on another thread
            self.mouse.move(p)
            self.sent = (self.sent + [p])[-5:]  # macOS may report a position a few events old

    def click(self, p):
        self.move(p)
        if self.on:
            self.mouse.click(p)
