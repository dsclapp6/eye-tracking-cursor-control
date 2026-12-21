"""Check everything that does not need a live camera: ./run.sh --check"""
import math
import socket
import sys
import tempfile
from multiprocessing import Pipe, Process
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import cv2
import numpy as np

import eye_cursor.__main__ as start
import eye_cursor.modes as modes
from eye_cursor import mac
from eye_cursor.face import Face, deny_network
from eye_cursor.gaze import Obs, degrees
from eye_cursor.picker import Picker, snap
from eye_cursor.tracking import Blink, Dwell, Fixation, Tracker

from .simulator import DT, H, W, Mac, Window, calibrate, make


def test_parts():
    blink, shut = Blink(.3), []
    ear = lambda t: .05 if 2 < t < 2.12 or 4 < t < 4.5 or 6 < t < 8 else .15 if 9 < t < 12 else .3
    for i in range(400):
        held = blink(ear(i * DT), i * DT)
        if held:
            shut.append(held)
    # the half-lowered lids of looking down (9-12 s) must not count as shut
    assert np.allclose(shut, [.12, .5, 2], atol=.05), shut

    dwell, hits = Dwell(1.0, 1.0), []
    for i in range(180):
        t = i * DT
        if dwell(np.array([0. if t < 3 else 5., 0]) + .3 * math.sin(40 * t), t):
            hits.append(t)
    assert len(hits) == 2 and abs(hits[0] - 1) < .1 and abs(hits[1] - 4) < .1, hits

    rng, steady = np.random.default_rng(0), Fixation(noise_cm=.4)
    x = np.where(np.arange(240)[:, None] < 120, [0., 0.], [10., 0.]) + rng.normal(0, .35, (240, 2))
    x[90] += 8  # one wild sample must not move the cursor
    y = np.array([steady(v, i * DT) for i, v in enumerate(x)])
    calm = np.std(x[60:89]) / np.std(y[60:120])
    lag = np.argmax(y[120:, 0] > 9) * DT
    assert calm > 3 and lag < .15, (calm, lag)

    assert abs(degrees((0, 0), (10, 0), (0, 0, 50)) - math.degrees(math.atan(.2))) < 1e-6
    print("ok  blink, dwell, steadying")


class StraightUp:
    """A calibration that just passes the iris height through, to test what surrounds it."""
    noise_cm = .3

    def __init__(self, ear):
        self.ear = ear

    def __call__(self, o):
        return np.array([0., o.oy])


def run_blink(tracker, seconds, open_ear, start=0.0):
    """Look at 0, blink, look at 0 again. Half-shut lids before and after drag the iris estimate down to -8."""
    seen, first, last = [], start + 1.5, start + 1.5 + seconds
    for i in range(int((seconds + 3) / DT)):
        t = start + i * DT
        half = first - .07 < t < first or last <= t < last + .1
        ear = .03 if first <= t < last else .75 * open_ear if half else open_ear
        seen.append((t, tracker(Obs(0, 0, 58, 0, -8. if half else 0., 0, 0, ear), t)))
    return [(t, g) for t, g in seen if g], last


def test_blinks():
    for ear in (.3, .2, .15, .1):  # wide eyes to very narrow ones
        tracker = Tracker(StraightUp(ear))
        for seconds, blink, cancel in ((.2, 0, 0), (.5, 1, 0), (1.5, 0, 1)):
            seen, _ = run_blink(tracker, seconds, ear)
            assert (sum(g.blink for _, g in seen), sum(g.cancel for _, g in seen)) == (blink, cancel), (ear, seconds)
            tracker.reset()
        seen, last = run_blink(tracker, .5, ear)
        assert [abs(g.point[1]) < .1 for _, g in seen if g.blink] == [True]  # where they looked before the blink
        assert all(abs(g.raw[1]) < .1 for t, g in seen if t >= last)        # nothing from the half-shut lids after it
        tracker(None, 9)                                                    # leaves, and returns in mid-blink
        seen = [tracker(Obs(0, 0, 58, 0, 0., 0, 0, .03 if i < 6 else ear), 10 + i * DT) for i in range(60)]
        assert all(seen[12:]), f"shut out with an eye opening of {ear}"
    tracker = Tracker(StraightUp(.3))  # the eyes look narrower from now on, e.g. in new light
    assert tracker(Obs(0, 0, 58, 0, 0., 0, 0, .03), 0) is None
    assert tracker(Obs(0, 0, 58, 0, 0., 0, 0, .18), .1) is None
    assert any(tracker(Obs(0, 0, 58, 0, 0., 0, 0, .18), .1 + i * DT) for i in range(90))
    print("ok  short blinks ignored, clicks land where you looked before, narrow eyes never shut out")


def test_picker():
    button = (500, 400, 60, 30)
    assert snap((480, 410), [button], 22) == ((515, 410), button)      # pulled in, away from the edge
    assert snap((470, 410), [button], 22) == ((470, 410), None)        # too far
    assert snap((510, 410), [(0, 0, 1500, 900), button], 22)[1] == button  # the smaller of two

    pick = Picker((0, 0, 1500, 900), lambda region: np.zeros((900, 1500, 3), np.uint8), lambda area, near: [button])
    assert pick(0, (560, 460), False, False) is None and not pick.open
    assert pick(0, (560, 460), True, False) is None and pick.open      # the first signal only zooms
    x, y = pick.zoomed(530, 415)
    pick(1, (x + 70, y - 70), False, False)                            # 100 points off is 16 in the close-up
    p = pick(1.1, (x + 70, y - 70), True, False)
    assert not pick.open and 500 < p[0] < 560 and 400 < p[1] < 430, p

    for cancel, t in ((True, 1), (False, Picker.TIMEOUT + 1)):
        pick(0, (5, 895), True, False)
        assert pick.open and pick.region[:2] == (0, 750)               # stays on the screen in a corner
        assert pick(t, (5, 5), True, cancel) is None and not pick.open
    pick.buttons = lambda area, near: [button, (500, 780, 60, 30)]
    pick(0, (530, 415), True, False)
    assert pick.boxes == [button]                                      # never snaps to something out of view
    for i in range(1, 200):
        pick(i * .05, (750, 899), False, False)                        # looking at the bottom edge slides down
    assert pick.region[1] == 750 and pick.boxes == [(500, 780, 60, 30)]
    assert pick.since < 199 * .05                                      # at the end of the page the timer runs again
    pick.close()
    pick.capture = lambda region: None
    assert pick(0, (530, 440), True, False)[1] < 430                   # no screen permission: snaps directly
    print("ok  zoom and snapping")


def test_accuracy():
    out = []
    for seed in range(4):
        app, person, _ = make(seed)
        calibrate(app, person)
        person.look = (700, 500)
        assert abs(person()[1].d * app.d_scale - 58) < 5               # --distance corrected the lens guess
        person.look, person.hook = None, lambda t: app.screen.keys.append(" ")
        result = app.accuracy()
        assert result["missed"] == 0
        out.append(result["deg"])
        assert app.measured
    assert np.mean(out) < 2 and max(out) < 3, out
    print(f"ok  calibrate and accuracy test on 4 simulated people: {np.mean(out):.1f} degrees")

    # a saved calibration survives a restart, and a touch-up repairs it after a change of seat
    again, _, _ = make(3)
    again.sense = person
    person.app, person.hook = again, lambda t: None
    again.load()
    assert np.allclose(again.tracker.calibration.W, app.tracker.calibration.W)
    person.kappa, person.natural_blinks = person.kappa + .06, False
    error = lambda: np.linalg.norm(np.mean([again.tracker.calibration(again.tick()[1]) for _ in range(40)], 0)
                                   - again.to_cm(person.look))
    person.look = again.at((.5, .5))
    for _ in range(20):
        person()
    before = error()
    person.look = None
    again.touch_up()
    person.look = again.at((.5, .5))
    after = error()
    assert before > 2 and after < before / 3, (before, after)

    offset = again.tracker.calibration.offset
    person.look, person.shut = None, True
    again.touch_up()
    person.shut, person.look = False, (100, 900)
    assert again.notice[0].startswith("Not touched up: your eyes looked shut")
    again.touch_up()
    assert again.notice[0].startswith("Not touched up: that would move the aim")
    assert np.array_equal(again.tracker.calibration.offset, offset)
    print("ok  saved calibration; touch-up repairs it, and refuses shut eyes or a glance elsewhere")


def test_saved_file():
    path, app = modes.ROOT / "calibration.npz", make(1, distance=None)[0]
    calibrate(app, app.sense)
    again = make(1, distance=58)[0]
    again.load()
    assert again.tracker and not again.measured  # it was saved with a guessed distance
    good = path.read_bytes()
    for damaged in (b"", b"hello", good[:len(good) // 2], good[:200] + b"?" * 200 + good[400:]):
        path.write_bytes(damaged)
        app, person, _ = make(1)
        app.load()
        kept, = modes.ROOT.glob("calibration-damaged-*.npz")
        assert app.tracker is None and kept.name in app.notice[0] and "could not be read" in app.notice[0]
        assert kept.read_bytes() == damaged and not path.exists()
        kept.unlink()
    calibrate(app, person)
    assert app.tracker and path.exists()
    print("ok  damaged calibration files are reported and kept")


def test_narrow_eyes():
    """Calibrating must teach the app how open this person's eyes are, or it takes narrow ones for shut."""
    app, person, _ = make(1, lids=.54)
    calibrate(app, person)
    app.load()  # the saved file must bring it back too
    assert .1 < app.tracker.calibration.ear < .2, app.tracker.calibration.ear
    person.look, person.natural_blinks, seen = (756, 500), False, []
    for i in range(180):
        person.face, person.shut = not 60 <= i < 90, 90 <= i < 96  # leaves, and returns in mid-blink
        t, o, _ = person()
        seen.append(app.tracker(o, t) is not None)
    assert all(seen[:60]) and all(seen[105:]), "narrow eyes were taken for shut"
    print("ok  narrow eyes keep working after calibration, also when they return in mid-blink")


def test_practice():
    from benchmarks.compare import play
    app, person, _ = make(1)
    calibrate(app, person)
    play(app, person, Picker.SLIDE)
    _, hits = app.practice()
    assert sum(map(sum, hits.values())) >= 11, hits
    print(f"ok  practice: {sum(map(sum, hits.values()))} of 12 buttons hit by deliberate blinks")


def test_cursor():
    """Off until asked, follows, needs two blinks to click, and every safety stop works."""
    app, person, mac = make(2)
    calibrate(app, person)
    mouse, button = app.control.mouse, (480, 385, 50, 30)
    mac.boxes = [button]
    goal = button[0] + 25, button[1] + 15
    person.look, person.natural_blinks = goal, False
    start, log, done = person.t, {}, set()

    def at(t, when, name, action=lambda: None):
        if t - start > when and name not in done:
            done.add(name)
            log[name] = (app.control.on, mouse.moves, len(mouse.clicks), app.zoom.visible)
            action()

    shut = lambda value: lambda: setattr(person, "shut", value)

    def script(t):
        at(t, 1, "on", lambda: mac.press("toggle"))
        at(t, 2, "short", shut(True))
        at(t, 2.2, "short over", shut(False))
        at(t, 3, "shut", shut(True))
        at(t, 3.5, "open", shut(False))
        # the close-up is centered on the gaze, so the button now appears near the middle of the screen
        at(t, 3.8, "zoomed", lambda: setattr(person, "look", (app.w / 2, app.notch + (app.h - app.notch) / 2)))
        at(t, 5, "shut2", shut(True))
        at(t, 5.5, "open2", shut(False))
        at(t, 5.8, "clicked", lambda: setattr(person, "look", (500, 400)))
        at(t, 7, "esc", lambda: mac.press("kill"))
        at(t, 8, "on2", lambda: mac.press("toggle"))
        at(t, 9, "lose", lambda: setattr(person, "face", False))
        at(t, 9.1, "lost")
        at(t, 10, "back", lambda: setattr(person, "face", True))
        at(t, 11, "on3", lambda: mac.press("toggle"))
        at(t, 12, "hand", lambda: setattr(mouse, "at", (1400, 50)))
        at(t, 13, "dwell", lambda: mac.press("clicks"))
        at(t, 13.2, "on4", lambda: mac.press("toggle"))
        at(t, 15, "glance", lambda: setattr(person, "look", (1000, 600)))
        at(t, 17, "dwelt", lambda: mac.press("kill"))
        at(t, 17.2, "killed", lambda: mac.press("menu"))
    person.hook = script
    app.cursor()
    on, moves, clicks, zoom = range(4)
    assert log["on"] == (False, 0, 0, False)                                   # starts off
    assert not log["shut"][zoom]                                               # an ordinary blink does nothing
    assert log["shut"][on] and log["shut"][moves] > 40
    assert log["zoomed"][zoom] and log["zoomed"][clicks] == 0                  # one blink only zooms
    assert log["clicked"][clicks] == 1 and not log["clicked"][zoom]            # the second one clicks
    x, y, w, h = button
    assert x < mouse.clicks[0][0] < x + w and y < mouse.clicks[0][1] < y + h, mouse.clicks
    assert not log["on2"][on] and log["on2"][moves] == log["esc"][moves]       # Esc: not one move after
    assert log["lose"][on] and log["lost"][moves] - log["lose"][moves] <= 1    # face gone: no moves at once
    assert not log["back"][on] and not log["on3"][on]                          # ...and stays off when it returns
    assert log["hand"][on] and not log["dwell"][on] and log["dwell"][moves] == log["hand"][moves]
    assert not log["glance"][zoom]                                             # already staring: no surprise
    assert log["dwelt"][zoom] and not log["killed"][zoom]                      # dwell zooms; Esc closes the zoom
    assert log["killed"][clicks] == 1 and not app.control.on
    mouse.ok = False
    app.control.toggle(0)
    assert not app.control.on
    print("ok  cursor: two-step click; Esc, lost face, hand on mouse and missing permission all stop it")


def test_heatmap_and_menu():
    app, person, _ = make(2)
    calibrate(app, person)
    start, spots = person.t, [app.at((.3, .4)), app.at((.7, .7))]

    def look(t):
        person.look = spots[0] if t - start < 6 else spots[1]
        if t - start > 8 and not app.screen.keys:
            app.screen.keys.append(" ")
    person.hook = look
    seconds = app.heatmap()
    assert len(list(modes.ROOT.glob("heatmaps/*.png"))) == 1
    heat = cv2.GaussianBlur(seconds, (0, 0), app.ppcm)
    y, x = np.unravel_index(heat.argmax(), heat.shape)
    x, y = x + (app.w - seconds.shape[1]) // 2, y + app.notch + (app.h - app.notch - seconds.shape[0]) // 2
    assert 6 < seconds.sum() < 8.2 and np.hypot(x - spots[0][0], y - spots[0][1]) < 3 * app.ppcm
    nothing = modes.heat_overlay(np.ones((9, 9, 3), np.uint8), np.zeros((9, 9)), 1)
    assert nothing.max() == 1

    (modes.ROOT / "calibration.npz").unlink()
    app, _, _ = make(3)
    app.screen.keys = ["4", "", "q"]
    app.run()
    assert app.notice[0].startswith("Calibrate first")
    print("ok  heatmap and menu")


def test_mac():
    """The real macOS code, with the last step replaced: nothing is clicked, moved, captured or shown."""
    Q = mac.Q
    with mock.patch.object(Q, "CGEventPost") as post:
        mac.Mouse().click((300, 200))
    sent = [call.args[1] for call in post.call_args_list]
    assert [Q.CGEventGetType(e) for e in sent] == [Q.kCGEventLeftMouseDown, Q.kCGEventLeftMouseUp]
    assert all(tuple(Q.CGEventGetLocation(e)) == (300, 200) for e in sent)

    both = Q.kCGEventFlagMaskControl | Q.kCGEventFlagMaskAlternate
    # Apple's key codes, from HIToolbox/Events.h: Esc, G, B, M
    for code, flags, name in ((53, 0, "kill"), (5, both, "toggle"), (11, both, "clicks"), (46, both, "menu"),
                              (5, 0, None)):
        heard = []
        keys = mac.GlobalKeys(heard.append)
        with (mock.patch.object(Q, "CGEventSourceKeyState", lambda _, key: key == code),
              mock.patch.object(Q, "CGEventSourceFlagsState", lambda _: flags),
              mock.patch.object(mac.time, "sleep", lambda _: setattr(keys, "stopped", True))):
            keys.run()
        assert heard == ([name] if name else []), (code, heard)

    with mock.patch.object(mac, "AppKit") as kit:
        kit.NSScreen.screens()[0].safeAreaInsets().top = 32.0
        assert mac.display()[2] == 32

    pixels = np.zeros((4, 6, 4), np.uint8)
    pixels[:] = 10, 20, 30, 255  # blue, green, red, opaque
    image = Q.CGImageCreate(6, 4, 8, 32, 24, Q.CGColorSpaceCreateDeviceRGB(),
                            Q.kCGImageAlphaNoneSkipFirst | Q.kCGBitmapByteOrder32Little,
                            Q.CGDataProviderCreateWithCFData(pixels.tobytes()), None, False,
                            Q.kCGRenderingIntentDefault)
    with (mock.patch.object(Q, "CGPreflightScreenCaptureAccess", lambda: True),
          mock.patch.object(Q, "CGWindowListCreateImage", lambda *_: image)):
        assert np.array_equal(mac.capture((0, 0, 6, 4)), pixels[:, :, :3])
    print("ok  Mac events: button down and up, Esc and the other keys, notch, screen colors")


def test_start():
    """Start the app as ./run.sh does, with a photo as the camera and no real window."""
    portrait = cv2.imread(str(Path(__file__).parent.parent / "models" / "test_face.png"))
    lens = SimpleNamespace(set=lambda *_: None, isOpened=lambda: True, read=lambda: (True, portrait.copy()))
    seen, keys, sense = [], iter(["", "", "1", "", "q"]), start.camera

    def camera(source):
        look = sense(source)
        return lambda: seen.append(look()) or seen[-1]

    with (mock.patch.object(start.cv2, "VideoCapture", lambda _: lens), mock.patch.object(start, "mac", Mac()),
          mock.patch.object(start, "camera", camera), mock.patch.object(Window, "key", lambda _: next(keys)),
          mock.patch.object(sys, "argv", ["run.sh"])):
        start.main()
    assert len(seen) == 5 and seen[-1][1] is not None  # it saw the face, opened a mode and quit
    print("ok  the app starts, sees a face and quits")


def _try_network(pipe):
    deny_network()
    try:
        socket.create_connection(("1.1.1.1", 443), 3)
        pipe.send("connected")
    except PermissionError:
        pipe.send("blocked")


def test_directions():
    """Looking up must raise the iris measurement, and looking to the viewer's right must lower it."""
    app, person, _ = make(1)
    person.natural_blinks, iris = False, []
    for spot in ((756, 50), (756, 930), (50, 500), (1460, 500)):
        person.look = spot
        iris.append(np.mean([person()[1][3:5] for _ in range(40)][10:], axis=0))
    up, down, left, right = iris
    assert up[1] > down[1] + .1 and left[0] > right[0] + .1, iris
    print("ok  up, down, left and right")


def test_real_face():
    """The real detector on a real photo: NASA's portrait of Eileen Collins (public domain)."""
    ours, theirs = Pipe()
    Process(target=_try_network, args=(theirs,)).start()
    assert ours.recv() == "blocked"

    portrait = cv2.imread(str(Path(__file__).parent.parent / "models" / "test_face.png"))
    face, clock = Face(), iter(range(1000))

    def see(flip=False, angle=0.0, size=1.6):
        src, x = (portrait[:, ::-1], 288) if flip else (portrait, 224)
        M = cv2.getRotationMatrix2D((x, 120), angle, size)
        M[:, 2] += (W / 2 - x, H / 2 - 120)
        frame = cv2.warpAffine(src, M, (W, H), borderValue=(128, 128, 128))
        for _ in range(12):
            o = face(frame, next(clock) * DT)
        return o

    a, b, tilted, near = see(), see(flip=True), see(angle=15), see(size=2.4)
    assert face(np.full((H, W, 3), 128, np.uint8), next(clock) * DT) is None
    assert abs(a.ox + b.ox) < .05 and abs(a.fx + b.fx) < .05           # a mirrored picture mirrors the numbers
    assert abs(a.oy - b.oy) < .05 and abs(a.d / near.d - 1.5) < .1     # 1.5x bigger is 1.5x closer
    assert .15 < a.ear < .5 and abs(tilted.ear - a.ear) < .05
    print("ok  landmarks on a real photo, with network access blocked")


def main():
    with tempfile.TemporaryDirectory() as tmp:
        modes.ROOT = Path(tmp)  # keep the user's own calibration and heatmaps out of this
        for test in (test_parts, test_blinks, test_directions, test_picker, test_accuracy, test_saved_file,
                     test_narrow_eyes, test_practice, test_cursor, test_heatmap_and_menu, test_mac, test_start, test_real_face):
            test()
    print("\nSelf-check passed. Live accuracy needs a person: run the accuracy test in the app.")


if __name__ == "__main__":
    main()
