"""Compare the website's two ways of pressing buttons, on simulated people (needs Node.js):

  .venv/bin/python -m benchmarks.web_select [people per kind] [presses per person] [first person]

before: nine calibration dots, then a slow blink opens a close-up and a second blink clicks in it.
after:  fifty dots in two shuffled rounds, a check of each part of the screen with more dots where it misses,
        then looking at a button for one second presses it. Between two neighbours a close-up opens first.
        Every press teaches the calibration a little.
The page's own gaze.js and pointer.js do the tracking; the calibration plans and the press logic follow app.js.
Everything here is simulated: the people, their eyes and where they look. Nobody's camera is used.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

from benchmarks.compare import PEOPLE, REAL_ERROR, look
from tests.simulator import DISPLAY, make

(W, H), CM, _ = DISPLAY
LAMPS = [(x, y) for y in (.08, .5, .92) for x in (.06, .5, .94)]
ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5]
GRID = [(x, y) for y in (.06, .28, .5, .72, .94) for x in (.04, .27, .5, .73, .96)]
CHECK = [(.15, .16), (.5, .16), (.85, .16), (.15, .5), (.5, .39), (.85, .5), (.15, .84), (.5, .84), (.85, .84)]
# the desktop on this screen: the menu, the piano's close button and eight keys, and the three apps in the dock
BOXES = ([(14 + 92 * i, 14, 84, 44) for i in range(4)] + [(1270, 150, 80, 44)]
         + [(226 + 134 * i, 230, 126, 420) for i in range(8)] + [(546 + 150 * i, 820, 120, 120) for i in range(3)])
TIMEOUT = 8

SCRIPT = """
import readline from "node:readline";
import { Calibration, clean, median } from "./gaze.js";
import { Picker, Press, Tracker } from "./pointer.js";
const [W, H, CM] = [%d, %d, %f], keys = ["ex", "ey", "d", "ox", "oy", "fx", "fy", "ear"];
const obs = (row) => row && Object.fromEntries(keys.map((k, i) => [k, row[i]]));
const toPx = (p) => [Math.min(Math.max(W / 2 - p[0] * CM, 0), W - 1), Math.min(Math.max(-p[1] * CM, 0), H - 1)];
const toCm = (p) => [(W / 2 - p[0]) / CM, -p[1] / CM];
let photo, phase, t = 0, group = 0, fitted = [], checked = [], learned = [], recent = [], fit, tracker, hold, picker, boxes;
// photo: also misses by about as much as on real photos, in waves across the screen that no calibration can learn
const fitAll = () => {
  const f = new Calibration([...fitted, ...learned]), point = f.point.bind(f), turn = 2 * Math.PI;
  f.point = (o) => {
    const [x, y] = point(o), k = Math.SQRT2;
    return [x + k * photo[0] * Math.sin(phase + turn * (x / 40 + y / 30)), y + k * photo[1] * Math.sin(phase + turn * (x / 30 - y / 40))];
  };
  return f;
};
const refit = () => { fit = fitAll(); tracker = new Tracker(fit); };
const answer = {
  start(m) { [photo, phase] = [m.photo, m.phase]; [t, group, fitted, checked, learned, recent, boxes] = [0, 0, [], [], [], [], m.boxes.map(([x, y, w, h], i) => ({ x, y, w, h, i, el: { i } }))]; },
  collect({ rows, spot, head }) { // as calibrate() in app.js: without blinks, and without outliers unless the head turns
    const got = rows.map(obs), usual = median(got.map((o) => o.ear)), open = got.filter((o) => o.ear > .7 * usual);
    for (const o of head ? open : clean(open)) fitted.push({ o, target: toCm(spot), group });
    t += rows.length / 30; group++;
  },
  refit() { refit(); return { error: fit.error }; },
  measure({ rows, spot }) { // as measure() in app.js: the miss in cm over the last part, and the samples to keep
    const points = [], seen = [];
    for (const row of rows) { const g = tracker.next(obs(row), t += 1 / 30); if (g) points.push(g.point); if (row[7] > .7 * fit.ear) seen.push(obs(row)); }
    if (!points.length) return { miss: null };
    const used = points.slice(-Math.ceil(points.length * .47)), goal = toCm(spot);
    const p = [0, 1].map((k) => used.reduce((a, q) => a + q[k], 0) / used.length);
    for (const o of clean(seen.slice(-Math.ceil(seen.length * .47)))) checked.push({ o, target: goal });
    return { miss: Math.hypot(p[0] - goal[0], p[1] - goal[1]) };
  },
  keep() { fitted.push(...checked.map((s) => ({ ...s, group }))); group++; }, // the checks count too, once scored
  ready({ how }) { refit(); picker = new Picker(W, H, 2.5, 2.6 * CM / 2.5); hold = new Press(picker, CM); },
  frame({ row, how }) {
    t += 1 / 30;
    const o = obs(row), g = tracker.next(o, t), p = g && toPx(g.point);
    if (o) recent = [...recent.filter(([s]) => s > t - 1.2), [t, o]];
    if (how === "blink") {
      const hit = picker.next(t, p, !!g && g.blink, !!g && g.cancel, boxes);
      if (hit || g?.blink || g?.cancel) tracker.restart(); // as app.js does when the picture changes
      const [x, y] = picker.region ?? [0, 0], z = picker.open ? picker.zoom : 1, aim = picker.open && picker.aim ? picker.aim : p;
      return { region: picker.region, cursor: aim && [(aim[0] - x) * z, (aim[1] - y) * z], hit: hit ? (hit.box ? hit.box.i : -1) : null };
    }
    const wasOpen = picker.open, look = hold.look(t, p, boxes, true);
    if (picker.open !== wasOpen) tracker.restart();
    if (!look?.pressed) return { region: picker.region, cursor: look && look.point, hit: null };
    const b = look.box, { i } = look.pressed, goal = toCm([b.x + b.w / 2, b.y + b.h / 2]); // learn, as learn() in app.js
    const seen = clean(recent.filter(([s]) => s > t - .6 && s < t - .1).map(([, q]) => q).filter((q) => q.ear > .7 * fit.ear));
    if (seen.length >= 5 && Math.hypot(...fit.miss(seen, goal)) <= 3) {
      learned = [...learned, ...seen.map((q) => ({ o: q, target: goal.map((v, k) => v - fit.offset[k]), group: "press " + t }))];
      const last = [...new Set(learned.map((s) => s.group))].slice(-20);
      learned = learned.filter((s) => last.includes(s.group));
      const offset = fit.offset; fit = fitAll(); fit.offset = offset; tracker.calibration = fit;
    }
    return { hit: i };
  },
};
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  console.log(JSON.stringify(answer[m.do](m) ?? {}));
}
""" % (W, H, CM)


class Node:
    def __init__(self, folder):
        web = Path(__file__).parent.parent / "web"
        for name in ("gaze.js", "pointer.js"):
            (folder / name).write_text((web / name).read_text())
        (folder / "package.json").write_text('{"type": "module"}')
        (folder / "run.js").write_text(SCRIPT)
        self.p = subprocess.Popen(["node", folder / "run.js"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def __call__(self, do, **m):
        self.p.stdin.write(json.dumps(dict(do=do, **m)) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())


rows = lambda obs: [list(map(float, o)) for o in obs]
px = lambda f: (f[0] * W, f[1] * H)


def calibrate(node, app, person, thorough, rng, photo=False):
    """The page's two calibration plans. Returns the miss measured by the check round (thorough only)."""
    miss = REAL_ERROR * (3.2 / 5 if thorough else 1) * photo  # 50 dots missed by 3.2 cm on the photos, 9 by 5.0
    node("start", boxes=BOXES, photo=list(miss), phase=rng.uniform(0, 6))
    spots = [GRID[i] for i in rng.permutation(25)] + [GRID[i] for i in rng.permutation(25)] if thorough \
        else [LAMPS[i] for i in ORDER]
    for f in spots:
        node("collect", rows=rows(look(app, person, px(f), .5 if thorough else .7)), spot=px(f))
    person.turning = True
    node("collect", rows=rows(look(app, person, px(LAMPS[4]), 5)), spot=px(LAMPS[4]), head=True)
    person.turning = False
    node("refit")
    if not thorough:
        return None
    errors, todo = {}, CHECK
    for round in range(3):
        for f in todo:
            errors[f] = node("measure", rows=rows(look(app, person, px(f), 1.0)), spot=px(f))["miss"]
        usual = np.median([e for e in errors.values() if e is not None])
        todo = [f for f in CHECK if round < 2 and (errors[f] or 0) > max(2, 1.4 * usual)]
        if not todo:
            break
        for f in todo:
            for g in sorted(GRID, key=lambda g: np.hypot(g[0] - f[0], g[1] - f[1]))[:2]:
                node("collect", rows=rows(look(app, person, px(g), .5)), spot=px(g))
        node("refit")
    node("keep")
    return np.mean([e for e in errors.values() if e is not None])


def press(node, app, person, target, how, linger=.4):
    """One attempt to press BOXES[target]. Returns (pressed box or None, seconds).
    Like a real person, they watch the cursor: when it sits off the button, they look a little the other way."""
    x, y, w, h = BOXES[target]
    center, began, shut_until, next_blink, region = np.array([x + w / 2, y + h / 2]), person.t, -1, person.t + 1, None
    nudge, nudged, cursor = np.zeros(2), person.t + .4, None
    while person.t - began < TIMEOUT:
        # with the close-up open, the button is drawn bigger, somewhere else
        z, corner = (1, 0) if region is None else (2.5, region)
        goal, half = (center - corner) * z, np.array([w, h]) * z / 2
        if person.t > nudged + .4 and cursor is not None and np.any(np.abs(np.array(cursor) - goal) > half):
            nudge, nudged = np.clip(nudge + .6 * (goal - cursor), -150, 150), person.t
        person.look = goal + nudge
        if how == "blink" and person.t >= next_blink:
            shut_until, next_blink = person.t + .45, person.t + (1.25 if region is None else 1.6)
        person.shut = person.t < shut_until
        _, o, _ = person()
        o = o and o._replace(d=o.d * app.d_scale)  # as look() does
        out = node("frame", row=o and list(map(float, o)), how=how)
        region, cursor = out.get("region") and np.array(out["region"]), out.get("cursor")
        if out["hit"] is not None:
            person.shut = False
            seconds = person.t - began
            while person.t - began < seconds + linger:  # the eyes stay a moment to see what happened
                _, o, _ = person()
                again = node("frame", row=o and list(map(float, o._replace(d=o.d * app.d_scale))), how=how)["hit"]
                assert again is None, "pressed something else on the way out"
            return (out["hit"] if out["hit"] >= 0 else None), seconds
    person.shut = False
    return None, TIMEOUT


def main(n_people=4, n_presses=25, first=0):
    print("SIMULATED people only. Each tries to press random buttons on the website's desktop, "
          f"{len(BOXES)} buttons on a {W}x{H} screen.\n")
    print(f"{'':32}{'pressed':>9}{'wrong':>8}{'none':>7}{'seconds':>9}{'check miss':>12}")
    with tempfile.TemporaryDirectory() as tmp:
        node = Node(Path(tmp))
        for kind, traits in (("tidy", "tidy"), ("rough", "rough"), ("photo", "rough")):
            for how, thorough, name in (("blink", False, "before: blink, 9 dots"), ("dwell", True, "after: look 1 s, 50 dots")):
                right = wrong = none = 0
                times, checks = [], []
                for seed in range(first, first + n_people):
                    rng = np.random.default_rng(seed)
                    app, person, _ = make(seed, **PEOPLE[traits])
                    checks.append(calibrate(node, app, person, thorough, rng, kind == "photo"))
                    node("ready", how=how)
                    person.natural_blinks = True
                    order = np.random.default_rng(1000 + seed)
                    targets = np.cumsum(order.integers(1, len(BOXES), size=n_presses)) % len(BOXES)  # no repeats
                    for target in targets:
                        hit, seconds = press(node, app, person, int(target), how)
                        right += hit == target
                        wrong += hit is not None and hit != target
                        none += hit is None
                        if hit == target:
                            times.append(seconds)
                total = right + wrong + none
                check = f"{np.mean(checks):.1f} cm" if thorough else ""
                print(f"{kind + ', ' + name:32}{right / total:9.0%}{wrong / total:8.0%}{none / total:7.0%}"
                      f"{np.median(times):9.1f}{check:>12}")
        node.p.stdin.close()
        node.p.wait()
    print("\ntidy: a steady gaze. rough: webcam-like jitter. photo: rough, plus errors as large as on real photos."
          "\npressed: the right button within 8 s. wrong: another button. none: nothing in 8 s. "
          "seconds: median time to a right press.")


if __name__ == "__main__":
    main(*map(int, sys.argv[1:]))
