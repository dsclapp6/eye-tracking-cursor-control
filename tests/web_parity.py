"""Check that the website's JavaScript gives the same answers as the Python app (needs Node.js):

  .venv/bin/python -m tests.web_parity [path to MPIIFaceGaze, for the real photos]
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest import mock

import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE, session
from eye_cursor.gaze import Calibration, Obs, observe
from eye_cursor.picker import Picker
from eye_cursor.tracking import Tracker

BOXES = [(100, 100, 120, 60), (300, 120, 60, 40), (700, 500, 200, 120), (1300, 900, 80, 50)]
SCRIPT = """
import fs from "node:fs";
import { observe, Calibration, grade } from "./gaze.js";
import { Press, Tracker, Picker } from "./pointer.js";
const data = JSON.parse(fs.readFileSync(0)), keys = ["ex", "ey", "d", "ox", "oy", "fx", "fy", "ear"];
const obs = (row) => row && Object.fromEntries(keys.map((k, i) => [k, row[i]]));
// two keys side by side: resting at x presses which, after how long, and did a close-up open?
const press = (x) => {
  const picker = new Picker(1512, 982, 2.5, 52), hold = new Press(picker, 50.2);
  const keys = [0, 1].map((el) => ({ el: "ab"[el], x: 500 + 134 * el, y: 230, w: 126, h: 420 }));
  for (let i = 0, closeUp = false; i < 90; i++) {
    const [ox, oy] = picker.region ?? [0, 0], z = picker.open ? picker.zoom : 1; // the eyes follow the key as it moves
    const g = hold.look(i / 30, [(x - ox) * z, (440 - oy) * z], keys, true);
    closeUp ||= picker.open;
    if (g.pressed) return [g.pressed, i / 30, closeUp, picker.open];
  }
};
const boxes = data.boxes.map(([x, y, w, h]) => ({ x, y, w, h }));
console.log(JSON.stringify({
  grades: [[2.9, 2.9], [2.2, 2.9], [1.4, 2.9], [.6, 2.9], [6.7, 8], [5.2, 9], [4.5, 9.1], [2, 8]].map((g) => grade(...g)),
  presses: [563, 616, 644].map(press),
  faces: data.faces.map(({ points, pose, w, h }) => { const o = observe(points, pose, w, h); return keys.map((k) => o[k]); }),
  people: data.people.map(({ rows, targets, groups, frames, tests }) => {
    const fit = new Calibration(rows.map((r, i) => ({ o: obs(r), target: targets[i], group: groups[i] })));
    const tracker = new Tracker(fit), picker = new Picker(1512, 982, 6, 22);
    return { error: fit.error, lam: fit.lam, noise: fit.noise, ear: fit.ear, tests: tests.map((r) => fit.point(obs(r))),
      track: frames.map(([t, row]) => {
        const g = tracker.next(obs(row), t), p = g && [756 - 50.2 * g.point[0], -50.2 * g.point[1]];
        const at = p && [Math.min(Math.max(p[0], 0), 1511), Math.min(Math.max(p[1], 0), 981)];
        const hit = picker.next(t, at, !!g && g.blink, !!g && g.cancel, boxes);
        return [g ? [...g.raw, ...g.point, +g.blink, +g.dwell, +g.cancel] : null, picker.region, hit ? hit.point : null];
      }) };
  }) }));
"""


def same(name, a, b, tolerance=1e-6):
    """Compare nested lists of numbers and Nones."""
    if a is None or b is None:
        assert a is None and b is None, (name, a, b)
    elif isinstance(a, (list, tuple)):
        assert len(a) == len(b), name
        for i, (x, y) in enumerate(zip(a, b)):
            same(f"{name}[{i}]", x, y, tolerance)
    else:
        assert abs(a - b) < tolerance, (name, a, b)


def python_track(fit, frames):
    """The Python answers to what SCRIPT computes."""
    tracker, out = Tracker(fit), []
    page = np.zeros((982, 1512, 3), np.uint8)
    picker = Picker((0, 0, 1512, 982), lambda area: page, lambda area, near: BOXES)
    for t, o in frames:
        g = tracker(o, t)
        p = g and (float(np.clip(756 - 50.2 * g.point[0], 0, 1511)), float(np.clip(-50.2 * g.point[1], 0, 981)))
        hit = picker(t, p, bool(g) and g.blink, bool(g) and g.cancel)
        out.append([g and [*g.raw, *g.point, int(g.blink), int(g.dwell), int(g.cancel)],
                    picker.region and list(picker.region[:2]), hit and list(hit)])
    return out


def record(seed, traits):
    """One simulated person: their calibration, then a minute of looking around, blinking and leaving."""
    app, person, _, (obs, targets, groups) = session(seed, **traits)
    rng, start, frames = np.random.default_rng(seed), person.t, []
    for i in range(1800):
        if i % 40 == 0:
            person.look = rng.uniform((0, 0), (1512, 982))
        if i % 60 == 0:
            blink = rng.choice((5, 15, 15, 15, 36))  # frames: ordinary, deliberate, long
        person.face, person.shut = not 900 < i < 930, i % 60 >= 60 - blink
        t, o, _ = person()
        frames.append((t - start, o))
    return obs, np.asarray(targets), np.asarray(groups), frames


def ask_node(data):
    web = Path(__file__).parent.parent / "web"
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("gaze.js", "pointer.js"):
            (Path(tmp) / name).write_text((web / name).read_text())
        (Path(tmp) / "package.json").write_text('{"type": "module"}')
        (Path(tmp) / "run.js").write_text(SCRIPT)
        return json.loads(subprocess.run(["node", Path(tmp) / "run.js"], input=json.dumps(data), text=True,
                                         capture_output=True, check=True).stdout)


def person_data(obs, targets, groups, frames=(), tests=()):
    return dict(rows=[list(map(float, o)) for o in obs], targets=np.asarray(targets).tolist(),
                groups=np.asarray(groups).tolist(), frames=[(t, o and list(map(float, o))) for t, o in frames],
                tests=[list(map(float, o)) for o in tests])


def simulated():
    faces, seen = [], []

    def spy(points, pose, w, h):
        o = observe(points, pose, w, h)
        if len(faces) < 50:
            faces.append(dict(points=points.tolist(), pose=pose.T.ravel().tolist(), w=w, h=h))
            seen.append(list(map(float, o)))
        return o

    with tempfile.TemporaryDirectory() as tmp, mock.patch.object(modes, "ROOT", Path(tmp)), \
            mock.patch("tests.simulator.observe", spy):
        people = [record(seed, PEOPLE[kind]) for kind in ("tidy", "rough") for seed in range(3)]
    js = ask_node(dict(faces=faces, boxes=BOXES, people=[person_data(*p) for p in people]))
    same("observe", seen, js["faces"])
    # a phone and then a laptop: eyes that never move must not be praised because the screen is small
    assert js["grades"] == ["useless", "rough", "normal", "good", "useless", "rough", "normal", "good"], js["grades"]
    (k1, t1, *middle), (k2, t2, *left), (k3, _, *right) = js["presses"]
    assert (k1, k2, k3) == ("a", "a", "b") and middle == [False, False] and left == right == [True, False], js["presses"]
    assert .95 < t1 < 1.1 and 1.1 < t2 < 1.4, js["presses"]
    clicks = 0
    for i, ((obs, targets, groups, frames), theirs) in enumerate(zip(people, js["people"])):
        fit = Calibration(obs, targets, groups)
        same(f"fit {i}", [fit.cv_error_cm, fit.lam, fit.noise_cm, fit.ear],
             [theirs[k] for k in ("error", "lam", "noise", "ear")])
        ours = python_track(fit, frames)
        same(f"person {i}", ours, theirs["track"], 1e-5)
        clicks += sum(hit is not None for _, _, hit in ours)
    assert clicks > 10, clicks
    print(f"ok  same eye measurements, calibration, cursor and {clicks} clicks on 6 simulated people")


def real(folder):
    """Nine photos per person to calibrate, the rest to test, measured earlier by benchmarks/real_faces.py."""
    with np.load(folder / "measurements.npz") as z:
        rows, obs = z["rows"], z["obs"]
    found = ~np.isnan(obs).any(1)
    rows, obs = rows[found], obs[found]
    people = []
    for person in range(15):
        where = np.random.default_rng(person).permutation(np.flatnonzero(rows[:, 0] == person))[:509]
        train, test = where[:9], where[9:]
        people.append(([Obs(*obs[i]) for i in train], rows[train, 2:4], np.arange(9), (), [Obs(*obs[i]) for i in test]))
    js = ask_node(dict(faces=[], boxes=[], people=[person_data(*p) for p in people]))
    for (obs, targets, groups, _, tests), theirs in zip(people, js["people"]):
        fit = Calibration(obs, targets, groups)
        same("real photos", [fit(o).tolist() for o in tests], theirs["tests"], 1e-5)
    print(f"ok  same gaze points on {sum(len(p[4]) for p in people)} real photos of 15 people")


if __name__ == "__main__":
    simulated()
    if sys.argv[1:]:
        real(Path(sys.argv[1]))
