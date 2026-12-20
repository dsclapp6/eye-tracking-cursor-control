"""Check everything that does not need a live camera: ./run.sh --check"""
import math
import socket
import tempfile
from multiprocessing import Pipe, Process
from pathlib import Path

import cv2
import numpy as np

import eye_cursor.modes as modes
from eye_cursor.face import Face, deny_network
from eye_cursor.gaze import degrees
from eye_cursor.picker import Picker, snap
from eye_cursor.tracking import Blink, Dwell, Fixation

from .simulator import DT, H, W, calibrate, make


def test_parts():
    blink, shut = Blink(), []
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
    print("ok  saved calibration and touch-up")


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
        at(t, 3, "shut", shut(True))
        at(t, 3.5, "open", shut(False))
        # the close-up is centerd on the gaze, so the button now appears near the middle of the screen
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


def _try_network(pipe):
    deny_network()
    try:
        socket.create_connection(("1.1.1.1", 443), 3)
        pipe.send("connected")
    except PermissionError:
        pipe.send("blocked")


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
        for test in (test_parts, test_picker, test_accuracy, test_practice, test_cursor, test_heatmap_and_menu,
                     test_real_face):
            test()
    print("\nSelf-check passed. Live accuracy needs a person: run the accuracy test in the app.")


if __name__ == "__main__":
    main()
