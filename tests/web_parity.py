"""Check the website's JavaScript (needs Node.js):

  .venv/bin/python -m tests.web_parity

The eye measurements and the steadying must match the Python app. The website's calibration is its own,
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
from eye_cursor.gaze import Calibration, observe
from eye_cursor.tracking import Fixation
from tests.simulator import PEOPLE, session

SCRIPT = """
import fs from "node:fs";
import { observe, Calibration, cut, describe, follow, FOLLOWED, grade } from "./gaze.js";
import { Fixation, Press, Tracker } from "./pointer.js";
const data = JSON.parse(fs.readFileSync(0)), keys = ["ex", "ey", "d", "ox", "oy", "fx", "fy", "ear"];
// two keys side by side: resting at x presses which, and after how long?
const press = (x) => {
  const hold = new Press(50.2), keys = [0, 1].map((el) => ({ el: "ab"[el], x: 500 + 302 * el, y: 330, w: 302, h: 650 }));
  for (let i = 0; i < 90; i++) {
    const g = hold.look(i / 30, [x(i), 600], keys);
    if (g.pressed) return [g.pressed, i / 30];
  }
};
// how many presses in 8 s, and did the cursor stay put while the eyes were shut?
const blinks = (lids) => {
  const tracker = new Tracker({ noise: .8, ear: lids(0).ear, lids: lids(0).lids, point: (o) => [0, o.lids > .5 ? -20 : -10] });
  let count = 0, moved = false;
  for (let t = 0; t < 8; t += 1 / 30) {
    const g = tracker.next({ ex: 0, ey: 0, ...lids(t) }, t);
    count += !!g?.blink;
    moved ||= !!g && g.point[1] !== -10;
  }
  return [count, moved];
};
const { samples, extra, last } = data.model, fit = new Calibration(), old = new Calibration();
last.forEach(([o, target]) => old.learn([o], target));
fit.resume(JSON.parse(JSON.stringify(old.save())), .25);
fit.fit(samples.map(([o, target]) => ({ obs: [o], target })));
const before = fit.point(extra[0][0]);
extra.forEach(([o, target]) => fit.learn([o], target, .3));
const kept = JSON.parse(JSON.stringify(old.save())), short = kept.map(({ A, b }) => ({ A: A.slice(0, 4656), b }));
const half = structuredClone(extra[0][0]), none = structuredClone(half);
half.eyes[0].covered = none.eyes[0].covered = none.eyes[1].covered = .9;
// an eye that is dark in the middle, and the same eye with a bright patch over the iris
const looks = (turn) => [-12, 9, 0, 14, -5, -14, 6, 12, -9].map((x, i) => [[{ ex: 1, d: 55, ox: turn * x / 55, fx: .02 * (-1) ** i }], [x, -10]]);
const iris = Array.from({ length: 48 * 27 }, (_, i) => (Math.hypot(i % 48 - 24, Math.floor(i / 48) - 13) < 6 ? 30 : 120 + i % 48));
const lit = iris.map((v, i) => (Math.abs(i % 48 - 24) < 5 && Math.abs(Math.floor(i / 48) - 13) < 5 ? 250 : v));
const [p, q, r, u, x, y] = cut(Object.assign([], { 33: [100, 200], 133: [160, 230] }), 0), moved = ([a, b]) => [p * a + r * b + x, q * a + u * b + y];
console.log(JSON.stringify({
  grades: [[2.9, 2.9], [2.2, 2.9], [1.4, 2.9], [.6, 2.9], [6.7, 8], [5.2, 9], [4.5, 9.1], [2, 8]].map((g) => grade(...g)),
  followed: [1, .5, 0, -1].map((turn) => follow(looks(turn)) >= FOLLOWED),
  presses: [() => 650, () => 790, (i) => (i < 25 ? 790 : 815), (i) => (i < 15 ? 650 : 950)].map(press),
  faces: data.faces.map(({ points, pose, w, h }) => { const o = observe(points, pose, w, h); return keys.map((k) => o[k]); }),
  fits: [kept, short, null].map((s) => Calibration.fits(s)),
  before, after: fit.each(extra[0][0]), half: fit.each(half), halfPoint: fit.point(half), none: fit.point(none),
  covered: [iris, lit].map((g) => describe(g, [24, 13]).covered), brighter: describe(iris.map((v) => 1.5 * v), [24, 13]).pic.map((v, i) => v - describe(iris, [24, 13]).pic[i]),
  corners: [moved([100, 200]), moved([160, 230])],
  // narrow eyes shut for some seconds, whose gap only falls to 55%; then ordinary eyes that look down
  shut: [.15, .8, 2.5].map((s) => blinks((t) => (t > 3 && t < 3 + s ? { ear: .11, lids: .65 } : { ear: .2, lids: .25 }))),
  down: blinks((t) => (t > 3 && t < 6 ? { ear: .22, lids: .35 } : { ear: .3, lids: .1 })),
  tracks: data.people.map(({ noise, frames }) => {
    const steady = new Fixation(noise);
    return frames.map(([t, raw]) => steady.next(raw, t));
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


def record(seed, traits):
    """Made-up measurements: a calibration, then a minute of looking around, blinking and leaving -> noise, gaze points."""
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
    fit = Calibration(obs, np.asarray(targets), np.asarray(groups))
    return fit.noise_cm, [(t, fit(o).tolist()) for t, o in frames if o]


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
                       pic=(lambda v: (v / np.linalg.norm(v)).tolist())(rng.normal(size=144)))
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
    W = np.linalg.lstsq(np.r_[X, math.sqrt(3) * np.eye(156)], np.r_[Y, np.zeros((156, 2))], rcond=None)[0]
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
        dict(noise=noise, frames=frames) for noise, frames in people]))
    same("observe", seen, js["faces"])
    # a phone and then a laptop: eyes that never move must not be praised because the screen is small
    assert js["grades"] == ["useless", "rough", "normal", "good", "useless", "rough", "normal", "good"], js["grades"]
    # eyes that turn with the dots, turn half as far, stay still, and turn the other way
    assert js["followed"] == [True, True, False, False], js["followed"]
    # resting on a key, near its edge, slipping a little onto the next one, and really moving to it
    slow = [1, 1, None, 1.5]
    assert [k for k, _ in js["presses"]] == ["a", "a", "b", "b"], js["presses"]
    assert all(s is None or abs(t - s) < .25 for s, (_, t) in zip(slow, js["presses"])), js["presses"]

    # last time's calibration can be used, but not one from before December 23, 2026, when the squares were bigger
    assert js["fits"] == [True, False, False], js["fits"]

    first = [solve([(last, .25), (samples, 1)], e)(extra[0][0]) for e in (0, 1)]
    then = [solve([(last, .25), (samples, 1), (extra, .3)], e)(extra[0][0]) for e in (0, 1)]
    same("calibration", np.mean(first, axis=0).tolist(), js["before"], 1e-3)  # saved numbers are rounded
    same("calibration after learning", then, js["after"], 1e-3)
    assert js["half"][0] is None and js["none"] is None and js["halfPoint"] == js["half"][1] == js["after"][1], js["half"]
    assert js["covered"][0] < .1 and js["covered"][1] > .5, js["covered"]
    same("the same eye in brighter light", [0] * 144, js["brighter"])
    same("eye corners", [[6, 13.5], [42, 13.5]], js["corners"])

    assert js["shut"] == [[0, False], [1, False], [1, False]], js["shut"]
    assert js["down"][0] == 0, js["down"]
    for i, ((noise, frames), theirs) in enumerate(zip(people, js["tracks"])):
        steady = Fixation(noise)
        same(f"cursor {i}", [steady(np.array(p), t).tolist() for t, p in frames], theirs, 1e-5)
    print("ok  same eye measurements and cursor as the app; shut eyes press once; the calibration solves its equations")


if __name__ == "__main__":
    main()
