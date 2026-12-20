"""Make the labelled stand-in demo: the real eye-cursor mode, used by the simulated person on a sample page.

  .venv/bin/python -m demo.simulate
"""
import tempfile
from pathlib import Path

import cv2
import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE
from demo.make_demo import convert
from eye_cursor.picker import Picker
from tests.simulator import calibrate, make

# clickable things on assets/sample_page.png (1440 x 900), and the order in which the person clicks some of them
BOXES = [(60, 460, 270, 70), (1075, 22, 75, 32), (1185, 22, 60, 32), (1295, 22, 65, 32), (60, 620, 420, 220),
         (510, 620, 420, 220), (960, 620, 420, 220)]
VISITS = [0, 2, 5]
ARROW = np.array([(0, 0), (0, 24), (6, 19), (10, 28), (14, 26), (10, 18), (18, 18)])


def main():
    folder, stretch = Path(__file__).parent, np.array([1512 / 1440, 982 / 900] * 2)
    with tempfile.TemporaryDirectory() as tmp:
        modes.ROOT = Path(tmp)
        app, person, mac = make(1, **PEOPLE["rough"])
        calibrate(app, person)
        mac.boxes = [tuple(b) for b in np.array(BOXES) * stretch]
        regions, see = [], mac.capture
        mac.capture = lambda region: regions.append(region) or see(region)
        mouse, start, state = app.control.mouse, person.t, dict(on=False, goal=None, since=0, flash=-9, still=None)
        raw = Path(tmp) / "raw.mp4"
        video = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), 30, (app.w, app.h))

        def film(t):
            picture = app.zoom.image.copy() if app.zoom.visible else mac.picture.copy()
            if not app.zoom.visible:
                at = np.array(mouse.at, int)
                cv2.fillPoly(picture, [ARROW + at], (0, 0, 0), cv2.LINE_AA)
                cv2.polylines(picture, [ARROW + at], True, (255, 255, 255), 2, cv2.LINE_AA)
                if mouse.clicks and t - state["flash"] < .6:
                    centre = tuple(int(v) for v in mouse.clicks[-1])
                    cv2.circle(picture, centre, int(15 + 90 * (t - state["flash"])), (70, 160, 60), 4, cv2.LINE_AA)
            if app.panel.image is not None:
                picture[app.h - 204:app.h - 100, app.w - 440:app.w - 20] = app.panel.image
            cv2.rectangle(picture, (0, app.h - 44), (app.w, app.h), (32, 28, 26), -1)
            cv2.putText(picture, "SIMULATED: the app is real, the person and their eyes are not", (24, app.h - 14),
                        cv2.FONT_HERSHEY_SIMPLEX, .8, (90, 170, 250), 2, cv2.LINE_AA)
            video.write(picture)
            if app.zoom.visible:
                state["still"] = picture if len(mouse.clicks) == 0 else state["still"]

        def act(t):
            """Look at the next button, blink; find it in the close-up, blink again."""
            if t > start:
                film(t)
            if t - start > 1.5 and not state["on"]:
                state["on"] = True
                mac.press("toggle")
            done = len(mouse.clicks)
            if done == len(VISITS):
                if t - state["flash"] > 1.5:
                    mac.press("menu")
            else:
                x, y, w, h = mac.boxes[VISITS[done]]
                person.look = x + w / 2, y + h / 2
                if app.zoom.visible:
                    rx, ry, _, _ = regions[-1]
                    person.look = ((person.look[0] - rx) * Picker.ZOOM, app.notch + (person.look[1] - ry) * Picker.ZOOM)
            goal = done, app.zoom.visible
            if goal != state["goal"]:
                if state["goal"] and done > state["goal"][0]:
                    state["flash"] = t
                state.update(goal=goal, since=t + (2 if t - start < 1 else 0))
            person.shut = done < len(VISITS) and 1.5 < (t - state["since"]) % 4.7 < 1.95

        person.hook = act
        app.cursor()
        video.release()
        convert(raw, folder / "simulated.mp4")
        cv2.imwrite(str(folder / "simulated-closeup.png"), state["still"])
    print(f"Wrote demo/simulated.mp4 ({person.t - start:.0f} s, {len(mouse.clicks)} clicks) and its still")


if __name__ == "__main__":
    main()
