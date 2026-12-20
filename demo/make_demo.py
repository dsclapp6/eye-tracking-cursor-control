"""Make the demo files: the real eye-cursor mode, used by the simulated person on a sample page.

  .venv/bin/python -m demo.make_demo [person]      (simulated person number, default 2)
"""
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path

import cv2
import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE, play
from eye_cursor.picker import Picker
from tests.simulator import calibrate, make

# clickable things on assets/sample_page.png (1440 x 900), and the order in which the person clicks some of them
BOXES = [(60, 460, 270, 70), (1075, 22, 75, 32), (1185, 22, 60, 32), (1295, 22, 65, 32), (60, 620, 420, 220),
         (510, 620, 420, 220), (960, 620, 420, 220)]
VISITS = {0: "See the routes", 2: "Tides", 5: "Salt marsh"}
LOOP = 1, 9  # seconds of the clip that make up the short preview
PURPLE, GREEN, RED = (223, 80, 130), (70, 160, 60), (50, 50, 210)  # BGR
ARROW = np.array([(0, 0), (0, 24), (6, 19), (10, 28), (14, 26), (10, 18), (18, 18)])


def preview(clip, target):
    """Save a small looping WebP, because GitHub does not play MP4 files inside a README."""
    video, loop = cv2.VideoCapture(str(clip)), cv2.Animation()
    frames = []
    for i in range(LOOP[1] * 30):
        ok, frame = video.read()
        assert ok, "the clip is shorter than the loop"
        if i >= LOOP[0] * 30 and i % 2 == 0:
            frames.append(cv2.resize(frame, (1000, 650), interpolation=cv2.INTER_AREA))
    loop.frames, loop.durations = frames, np.full(len(frames), 67, np.int32)
    assert cv2.imwriteanimation(str(target), loop, [cv2.IMWRITE_WEBP_QUALITY, 90])


def main(seed):
    folder, stretch = Path(__file__).parent, np.array([1512 / 1440, 982 / 900] * 2)
    with tempfile.TemporaryDirectory() as tmp:
        modes.ROOT = Path(tmp)
        app, person, mac = make(seed, **PEOPLE["rough"])
        calibrate(app, person)
        mac.boxes = [tuple(b) for b in np.array(BOXES) * stretch]
        raws, calibration = deque(maxlen=12), app.tracker.calibration
        app.tracker.calibration = lambda o: raws.append(app.to_px(calibration(o))) or calibration(o)
        mouse, start, state = app.control.mouse, person.t, dict(on=False, still=None)
        goals, results = list(VISITS), []  # still to click; (time, point, name, hit?) of every click so far
        play(app, person, Picker.SLIDE)  # the same person as in the click benchmark: misses are not staged or hidden
        react = person.hook
        raw = Path(tmp) / "raw.mp4"
        video = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), 30, (app.w, app.h))

        def film(t):
            picture = app.zoom.image.copy() if app.zoom.visible else mac.picture.copy()
            if not app.zoom.visible:
                at = np.array(mouse.at, int)
                cv2.fillPoly(picture, [ARROW + at], (0, 0, 0), cv2.LINE_AA)
                cv2.polylines(picture, [ARROW + at], True, (255, 255, 255), 2, cv2.LINE_AA)
                for when, (x, y), name, hit in results[-1:]:
                    if t - when < 1.5:  # green ring and "opened" only for a click inside the button
                        color, words = (GREEN, f"{name}: opened") if hit else (RED, f"Missed {name}")
                        cv2.circle(picture, (int(x), int(y)), int(15 + 60 * min(t - when, 1)), color, 4, cv2.LINE_AA)
                        left, top = int(min(x + 30, app.w - 440)), int(y + 50 if y < app.h - 320 else y - 110)
                        cv2.rectangle(picture, (left, top), (left + 400, top + 56), color, -1)
                        cv2.putText(picture, words, (left + 20, top + 38), cv2.FONT_HERSHEY_SIMPLEX, .95,
                                    (255, 255, 255), 2, cv2.LINE_AA)
            for p in raws:
                cv2.circle(picture, tuple(int(v) for v in p), 7, (255, 255, 255), -1, cv2.LINE_AA)
                cv2.circle(picture, tuple(int(v) for v in p), 5, PURPLE, -1, cv2.LINE_AA)
            if app.panel.image is not None:
                picture[app.h - 204:app.h - 100, app.w - 440:app.w - 20] = app.panel.image
            cv2.rectangle(picture, (0, app.h - 44), (app.w, app.h), (32, 28, 26), -1)
            say = lambda s, x, color: cv2.putText(picture, s, (x, app.h - 14), cv2.FONT_HERSHEY_SIMPLEX, .75, color, 2,
                                                  cv2.LINE_AA)
            say("SIMULATED person, real app", 24, (90, 170, 250))
            cv2.circle(picture, (420, app.h - 22), 7, (255, 140, 188), -1, cv2.LINE_AA)
            say("raw gaze", 436, (255, 140, 188))
            clicked = results and t - results[-1][0] < 1.5
            say("Long blink" if person.shut else "Aim inside the close-up" if app.zoom.visible else
                ("Hit" if results[-1][3] else "Missed") if clicked else "Look at a button", 1090, (240, 240, 240))
            video.write(picture)
            if app.zoom.visible and not mouse.clicks:
                state["still"] = picture

        def act(t):
            """Switch on, then look at each button in turn until a click lands inside it."""
            if t > start:
                film(t)
            if t - start > 1.5 and not state["on"]:
                state["on"] = True
                mac.press("toggle")
            if len(mouse.clicks) > len(results):
                (px, py), (x, y, w, h) = mouse.clicks[-1], mac.boxes[goals[0]]
                hit = x <= px <= x + w and y <= py <= y + h
                results.append((t, (px, py), VISITS[goals[0]], hit))
                if hit:
                    goals.pop(0)  # after a miss they try the same button again
            if goals:
                x, y, w, h = mac.boxes[goals[0]]
                center = x + w / 2, y + h / 2
                app.target = app.picker.zoomed(*center) if app.picker.open else center
                react(t)
            else:
                person.shut = False
                if t - results[-1][0] > 1.5:
                    mac.press("menu")

        person.hook = act
        app.cursor()
        video.release()
        clip = folder / "demo.mp4"
        subprocess.run(["avconvert", "--source", raw, "--preset", "Preset1920x1080", "--output", clip, "--replace",
                        "--multiPass"], check=True, capture_output=True)  # macOS's own converter, makes H.264
    preview(clip, folder / "demo.webp")
    cv2.imwrite(str(folder / "still.jpg"), state["still"], [cv2.IMWRITE_JPEG_QUALITY, 90])
    sizes = ", ".join(f"{f.name} {f.stat().st_size / 1e6:.1f} MB" for f in sorted(folder.glob("*.*")) if f.suffix != ".py")
    print(f"{person.t - start:.0f} s, {sum(r[3] for r in results)} of {len(results)} clicks hit: {sizes}")


if __name__ == "__main__":
    main(int(sys.argv[1]) if sys.argv[1:] else 2)
