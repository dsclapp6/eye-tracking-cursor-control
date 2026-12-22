"""Check the website's JavaScript (needs Node.js):

  .venv/bin/python -m tests.web_parity

The eye measurements, the steadying and the blinks must match the Python app. The website's calibration is its own,
so it is checked against the same least-squares problem solved here in one go.
"""
import json
import math
import subprocess
import tempfile
from pathlib import Path
from unittest import mock

import numpy as np

import eye_cursor.modes as modes
from benchmarks.compare import PEOPLE, session
from eye_cursor.gaze import Calibration, observe
from eye_cursor.tracking import Tracker

SCRIPT = """
import fs from "node:fs";
import { observe, Calibration, cut, describe, follow, FOLLOWED, grade } from "./gaze.js";
import { Press, Tracker } from "./pointer.js";
const data = JSON.parse(fs.readFileSync(0)), keys = ["ex", "ey", "d", "ox", "oy", "fx", "fy", "ear"];
// two keys side by side: resting at x presses which, and after how long?
const press = (x) => {
  const hold = new Press(50.2), keys = [0, 1].map((el) => ({ el: "ab"[el], x: 500 + 302 * el, y: 330, w: 302, h: 650 }));
  for (let i = 0; i < 90; i++) {
    const g = hold.look(i / 30, [x(i), 600], keys);
    if (g.pressed) return [g.pressed, i / 30];
  }
};
const { samples, extra, last } = data.model, fit = new Calibration(), old = new Calibration();
last.forEach(([o, target]) => old.learn([o], target));
fit.resume(JSON.parse(JSON.stringify(old.save())), .25);
fit.fit(samples.map(([o, target]) => ({ obs: [o], target })));
const before = fit.point(extra[0][0]);
extra.forEach(([o, target]) => fit.learn([o], target, .3));
const half = structuredClone(extra[0][0]), none = structuredClone(half);
half.eyes[0].covered = none.eyes[0].covered = none.eyes[1].covered = .9;
// an eye that is dark in the middle, and the same eye with a bright patch over the iris
const looks = (turn) => [-12, 9, 0, 14, -5, -14, 6, 12, -9].map((x, i) => [[{ ex: 1, d: 55, ox: turn * x / 55, fx: .02 * (-1) ** i }], [x, -10]]);
const iris = Array.from({ length: 48 * 28 }, (_, i) => (Math.hypot(i % 48 - 24, Math.floor(i / 48) - 14) < 6 ? 30 : 120 + i % 48));
const lit = iris.map((v, i) => (Math.abs(i % 48 - 24) < 5 && Math.abs(Math.floor(i / 48) - 14) < 5 ? 250 : v));
const [p, q, r, u, x, y] = cut(Object.assign([], { 33: [100, 200], 133: [160, 230] }), 0), moved = ([a, b]) => [p * a + r * b + x, q * a + u * b + y];
console.log(JSON.stringify({
  grades: [[2.9, 2.9], [2.2, 2.9], [1.4, 2.9], [.6, 2.9], [6.7, 8], [5.2, 9], [4.5, 9.1], [2, 8]].map((g) => grade(...g)),
  followed: [1, .5, 0, -1].map((turn) => follow(looks(turn)) >= FOLLOWED),
  presses: [() => 650, () => 790, (i) => (i < 25 ? 790 : 815), (i) => (i < 15 ? 650 : 950)].map(press),
  faces: data.faces.map(({ points, pose, w, h }) => { const o = observe(points, pose, w, h); return keys.map((k) => o[k]); }),
  before, after: fit.each(extra[0][0]), half: fit.each(half), halfPoint: fit.point(half), none: fit.point(none),
  covered: [iris, lit].map((g) => describe(g, [24, 14]).covered), brighter: describe(iris.map((v) => 1.7 * v), [24, 14]).pic.map((v, i) => v - describe(iris, [24, 14]).pic[i]),
  corners: [moved([100, 200]), moved([160, 230])],
  tracks: data.people.map(({ noise, ear, frames }) => {
    const tracker = new Tracker({ noise, ear, point: (o) => o.raw });
    return frames.map(([t, o]) => { const g = tracker.next(o, t); return g && [...g.raw, ...g.point, +g.blink, +g.cancel]; });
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
    for t, o in frames:
        g = tracker(o, t)
        out.append(g and [*map(float, g.raw), *map(float, g.point), int(g.blink), int(g.cancel)])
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
    return Calibration(obs, np.asarray(targets), np.asarray(groups)), frames


def ask_node(data):
    web = Path(__file__).parent.parent / "web"
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("gaze.js", "pointer.js"):
            (Path(tmp) / name).write_text((web / name).read_text())
        (Path(tmp) / "package.json").write_text('{"type": "module"}')
        (Path(tmp) / "run.js").write_text(SCRIPT)
        return json.loads(subprocess.run(["node", Path(tmp) / "run.js"], input=json.dumps(data), text=True,
                                         capture_output=True, check=True).stdout)


def look_at(rng):
    """Made-up measurements with made-up eye pictures, and where that person was looking."""
    eye = lambda: dict(ox=rng.normal(0, .15), oy=rng.normal(0, .1), ear=rng.uniform(.2, .4), covered=0,
                       pic=(lambda v: (v / np.linalg.norm(v)).tolist())(rng.normal(size=84)))
    o = dict(ex=rng.normal(0, 3), ey=rng.normal(-8, 2), d=rng.normal(55, 5), fx=rng.normal(0, .1), fy=rng.normal(0, .1), eyes=[eye(), eye()])
    return o, rng.normal((0, -10), (8, 5)).tolist()


def solve(groups, e):
    """groups: [(samples, weight)]. One eye's weights and its line of terms, by plain least squares."""
    spread = np.array([100, .3, .5, .5, 1, 1, .5, .5, 1, 1, 1, 1])
    prior = np.zeros((12, 2))
    prior[[2, 4, 6], 0], prior[[3, 5, 7], 1] = (1, 1, .9), (1, 1, .9)

    def terms(o):
        d, eye = o["d"], o["eyes"][e]
        x, y = eye["ox"], eye["oy"]
        return np.array([1, d - 55, o["ex"], o["ey"], d * x, d * y, d * o["fx"], d * o["fy"], d * (eye["ear"] - .3),
                         d * x * x, d * y * y, d * x * y])
    line = lambda o: np.r_[terms(o) * spread, 10 * np.array(o["eyes"][e]["pic"])]
    X = [math.sqrt(w) * line(o) for many, w in groups for o, _ in many]
    Y = [math.sqrt(w) * (np.array(target) - terms(o) @ prior) for many, w in groups for o, target in many]
    W = np.linalg.lstsq(np.r_[X, math.sqrt(3) * np.eye(96)], np.r_[Y, np.zeros((96, 2))], rcond=None)[0]
    return lambda o: (terms(o) @ prior + line(o) @ W).tolist()


def main():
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
    rng = np.random.default_rng(0)
    last, samples, extra = ([look_at(rng) for _ in range(n)] for n in (40, 9, 5))
    js = ask_node(dict(faces=faces, model=dict(last=last, samples=samples, extra=extra), people=[
        dict(noise=fit.noise_cm, ear=fit.ear, frames=[(t, o and dict(ex=o.ex, ey=o.ey, ear=o.ear, raw=fit(o).tolist())) for t, o in frames])
        for fit, frames in people]))
    same("observe", seen, js["faces"])
    # a phone and then a laptop: eyes that never move must not be praised because the screen is small
    assert js["grades"] == ["useless", "rough", "normal", "good", "useless", "rough", "normal", "good"], js["grades"]
    # eyes that turn with the dots, turn half as far, stay still, and turn the other way
    assert js["followed"] == [True, True, False, False], js["followed"]
    # resting on a key, near its edge, slipping a little onto the next one, and really moving to it
    slow = [1, 1, None, 1.5]
    assert [k for k, _ in js["presses"]] == ["a", "a", "b", "b"], js["presses"]
    assert all(s is None or abs(t - s) < .25 for s, (_, t) in zip(slow, js["presses"])), js["presses"]

    first = [solve([(last, .25), (samples, 1)], e)(extra[0][0]) for e in (0, 1)]
    then = [solve([(last, .25), (samples, 1), (extra, .3)], e)(extra[0][0]) for e in (0, 1)]
    same("calibration", np.mean(first, axis=0).tolist(), js["before"], 1e-3)  # saved numbers are rounded
    same("calibration after learning", then, js["after"], 1e-3)
    assert js["half"][0] is None and js["none"] is None and js["halfPoint"] == js["half"][1] == js["after"][1], js["half"]
    assert js["covered"][0] < .1 and js["covered"][1] > .5, js["covered"]
    same("the same eye in brighter light", [0] * 84, js["brighter"])
    same("eye corners", [[6, 14], [42, 14]], js["corners"])

    clicks = 0
    for i, ((fit, frames), theirs) in enumerate(zip(people, js["tracks"])):
        ours = python_track(fit, frames)
        same(f"person {i}", ours, theirs, 1e-5)
        clicks += sum(g is not None and g[4] for g in ours)
    assert clicks > 10, clicks
    print(f"ok  same eye measurements, cursor and {clicks} blinks on 6 simulated people; the calibration solves its equations")


if __name__ == "__main__":
    main()
