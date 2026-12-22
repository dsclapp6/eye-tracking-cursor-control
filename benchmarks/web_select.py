"""Compare ways of pressing buttons on the website, on simulated people (needs Node.js):

  .venv/bin/python -m benchmarks.web_select [people per condition] [presses per person]

before: the page as it was until December 2026 (from git): 50 dots, eight piano keys, and a close-up that opened by
        itself when two buttons were close.
after:  50 dots with some leaning about, five wide keys, nothing on the screen ever moves, and each press teaches the
        calibration a little. The rows in between change one thing at a time.
6, 8 and 12 buttons: the same, on a board like the page's. It has six buttons, and eight for choosing letters. The page's own gaze.js and pointer.js do the tracking.
Everything here is simulated: the people, their eyes, their laps and their glasses, at sizes that are guesses.
"""
import json
import subprocess
import sys
import tempfile
from multiprocessing import Pool
from pathlib import Path

import numpy as np

from benchmarks.compare import PEOPLE, REAL_ERROR
from eye_cursor.gaze import EYES
from tests.simulator import DISPLAY, make

(W, H), CM, _ = DISPLAY
LAMPS = [(x, y) for y in (.08, .5, .92) for x in (.06, .5, .94)]
GRID = [(x, y) for y in (.06, .28, .5, .72, .94) for x in (.04, .27, .5, .73, .96)]
LEAN = {25: (0, 0, 6), 31: (0, 0, -6), 38: (0, 4, 0), 44: (0, 0, 0)}  # before these dots: in, back, tilted, as you like
# the piano the page used to have. Before: the menu, a close button and eight keys. After: a menu button and five keys
OLD_BOXES = ([(14 + 92 * i, 14, 84, 44) for i in range(4)] + [(1270, 150, 80, 44)]
             + [(226 + 134 * i, 230, 126, 420) for i in range(8)])
NEW_BOXES = [(0, 0, 330, 150)] + [(302.4 * i, 330, 302.4, 652) for i in range(5)]
# the board of buttons, in a browser window that fills the screen
board = lambda columns, rows: [(16 + 1488 / columns * i, 290 + 684 / rows * j, 1488 / columns - 8, 684 / rows - 8)
                               for j in range(rows) for i in range(columns)]
OLD_PAGE = "bb2abed"
CONDITIONS = {"at a desk": {}, "on a lap": dict(lap=1), "glasses": dict(glasses=1), "lap and glasses": dict(lap=1, glasses=1)}
# page, buttons, how a press is chosen, whether it teaches, whether they leaned about while calibrating
VARIANTS = {"before": ("old", OLD_BOXES, "closeup", 0, False),
            "no close-up": ("old", OLD_BOXES, "nearest", 0, False),
            "+ new calibration": ("new", OLD_BOXES, "nearest", 0, True),
            "+ bigger buttons": ("new", NEW_BOXES, "nearest", 0, True),
            "+ score, not nearest": ("new", NEW_BOXES, "score", 0, True),
            "+ learns from presses": ("new", NEW_BOXES, "nearest", .3, True),
            **{f"{c * r} buttons": ("new", board(c, r), "nearest", .3, True) for c, r in ((3, 2), (4, 2), (4, 3))}}
TIMEOUT = 8

SCRIPT = """
import readline from "node:readline";
const [W, H, CM, old] = [%d, %d, %f, process.argv[2] === "old"];
const { Calibration, EYES, clean, median, observe } = await import(`./${process.argv[2]}/gaze.js`);
const { Picker, Press, Tracker } = await import(`./${process.argv[2]}/pointer.js`);
const obs = (m) => {
  if (!m) return null;
  const all = [];
  EYES.flat().forEach((k, n) => { all[k] = m[0][n]; });
  const o = observe(all, m[1], 1280, 720);
  if (!old) o.eyes.forEach((eye, e) => { eye.covered = m[2][e] ? 1 : 0; });
  return o;
};
const toPx = (p) => [Math.min(Math.max(W / 2 - p[0] * CM, 0), W - 1), Math.min(Math.max(-p[1] * CM, 0), H - 1)];
const toCm = (p) => [(W / 2 - p[0]) / CM, -p[1] / CM];
let photo, phase, t = 0, dots = [], fit, tracker, hold, picker, boxes, how, teach, recent = [], score = new Map();
const off = (p, b) => Math.hypot(Math.max(b.x - p[0], 0, p[0] - b.x - b.w), Math.max(b.y - p[1], 0, p[1] - b.y - b.h));
/** The rival rule: every button collects evidence, and one is pressed when it is well ahead of all the others. */
const scored = (p) => {
  if (!p) return null;
  const like = boxes.map((b) => Math.exp(-((off(p, b) / (1.2 * CM)) ** 2) / 2)), all = like.reduce((a, b) => a + b, .3);
  const s = boxes.map((b, i) => { const v = (score.get(b.el) ?? 0) * Math.exp(-1 / 30) + like[i] / all / 30; score.set(b.el, v); return v; });
  const [first, second] = [...s].sort((a, b) => b - a), box = boxes[s.indexOf(first)];
  if (hold.fired && (score.get(hold.fired) ?? 0) < .25) hold.fired = false;
  const pressed = first - second > .55 && hold.fired !== box.el ? box.el : null;
  if (pressed) hold.fired = pressed;
  return { box, point: p, pressed };
};
const answer = {
  start(m) { [photo, phase, how, teach] = [m.photo, m.phase, m.how, m.teach]; boxes = m.boxes.map(([x, y, w, h], i) => ({ x, y, w, h, el: { i } })); },
  collect({ rows, spot, head }) { // as in live.js: without blinks, and without outliers unless the head turns
    const got = rows.map(obs), usual = median(got.map((o) => o.ear)), open = got.filter((o) => o.ear > .7 * usual);
    dots.push({ obs: head ? open : clean(open), target: toCm(spot), weight: head ? 5 : 1 });
    t += rows.length / 30;
  },
  ready() { // photo: also miss by about as much as on real photos, in waves across the screen that nothing here can learn
    const group = dots.flatMap((d, i) => d.obs.map((o) => ({ o, target: d.target, group: i })));
    fit = old ? new Calibration(group) : new Calibration().fit(dots);
    const point = fit.point.bind(fit), turn = 2 * Math.PI, k = Math.SQRT2;
    fit.point = (o) => {
      const p = point(o);
      return p && [p[0] + k * photo[0] * Math.sin(phase + turn * (p[0] / 40 + p[1] / 30)), p[1] + k * photo[1] * Math.sin(phase + turn * (p[0] / 30 - p[1] / 40))];
    };
    tracker = new Tracker(fit);
    picker = old && new Picker(W, H, 2.5, 2.6 * CM / 2.5);
    hold = old ? new Press(picker, CM) : new Press(CM);
  },
  frame({ row }) {
    t += 1 / 30;
    const o = obs(row), g = tracker.next(o, t), p = g && toPx(g.point), wasOpen = picker?.open;
    if (g) recent = [...recent, o].slice(-15);
    const look = how === "score" ? scored(p) : hold.look(t, p, boxes, how === "closeup");
    if (picker?.open !== wasOpen) tracker.restart();
    if (!look?.pressed) return { region: picker?.region, cursor: look && look.point, raw: g && g.point, hit: null };
    const b = boxes.find((v) => v.el === look.pressed);
    if (teach) fit.learn(clean(recent), toCm([b.x + b.w / 2, b.y + b.h / 2]), teach);
    return { hit: look.pressed.i };
  },
};
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  console.log(JSON.stringify(answer[m.do](m) ?? {}));
}
""" % (W, H, CM)
SEEN = [i for eye in EYES for i in eye]


class Node:
    def __init__(self, folder, page):
        root = Path(__file__).parent.parent
        for name in ("gaze.js", "pointer.js"):
            (folder / page).mkdir(exist_ok=True)
            text = (root / "web" / name).read_text() if page == "new" else subprocess.run(
                ["git", "show", f"{OLD_PAGE}:web/{name}"], cwd=root, capture_output=True, text=True, check=True).stdout
            (folder / page / name).write_text(text)
        (folder / "package.json").write_text('{"type": "module"}')
        (folder / "run.js").write_text(SCRIPT)
        self.p = subprocess.Popen(["node", folder / "run.js", page], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def __call__(self, do, **m):
        self.p.stdin.write(json.dumps(dict(do=do, **m)) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())


px = lambda f: np.array([f[0] * W, f[1] * H])


def see(person):
    """One camera picture, as the page's face finder would describe it."""
    _, o, _ = person()
    return o and [person.points[SEEN].tolist(), person.pose.T.ravel().tolist(), person.covered]


def watch(person, spot, seconds, settle=.8):
    person.look = spot
    for _ in range(round(settle * 30)):
        person()
    return [see(person) for _ in range(round(seconds * 30))]


def calibrate(node, person, leaning, rng):
    person.natural_blinks = True
    for i, k in enumerate([*rng.permutation(25), *rng.permutation(25)]):
        if leaning and i in LEAN:
            person.lean = np.array(LEAN[i], float)
        node("collect", rows=watch(person, px(GRID[k]), .5), spot=px(GRID[k]).tolist())
    person.lean, person.turning = np.zeros(3), True
    node("collect", rows=watch(person, px((.5, .5)), 5), spot=px((.5, .5)).tolist(), head=True)
    person.turning = False
    node("ready")


def press(node, person, box, target):
    """One attempt to press a button. Returns (pressed button or None, seconds, misses in cm).
    Like a real person, they watch the cursor: when it sits off the button, they look a little the other way."""
    x, y, w, h = box
    center, began, region = np.array([x + w / 2, y + h / 2]), person.t, None
    nudge, nudged, cursor, misses = np.zeros(2), person.t + .4, None, []
    while person.t - began < TIMEOUT:
        z, corner = (1, 0) if region is None else (2.5, region)  # with the close-up open, it is drawn bigger, elsewhere
        goal, half = (center - corner) * z, np.array([w, h]) * z / 2
        if person.t > nudged + .4 and cursor is not None and np.any(np.abs(np.array(cursor) - goal) > half):
            nudge, nudged = np.clip(nudge + .6 * (goal - cursor), -150, 150), person.t
        person.look = goal + nudge
        out = node("frame", row=see(person))
        region, cursor = out.get("region") and np.array(out["region"]), out.get("cursor")
        if out.get("raw") and region is None and person.t - began > .7:
            misses.append(np.hypot(W / 2 / CM - out["raw"][0] - person.look[0] / CM, -out["raw"][1] - person.look[1] / CM))
        if out["hit"] is not None:
            for _ in range(12):  # the eyes stay a moment to see what happened
                node("frame", row=see(person))
            return out["hit"], person.t - began, misses
    return None, TIMEOUT, misses


def one(job):
    condition, variant, seed, presses = job
    page, boxes, how, teach, leaning = VARIANTS[variant]
    rng, order = np.random.default_rng(seed), np.random.default_rng(1000 + seed)
    _, person, _ = make(seed, **PEOPLE["rough"], **CONDITIONS[condition])
    with tempfile.TemporaryDirectory() as tmp:
        node = Node(Path(tmp), page)
        # 50 dots missed by 3.2 cm on real photos with the old page, and by 2.4 with this one; 9 dots by 5.0
        node("start", boxes=boxes, photo=list(REAL_ERROR * (3.2 if page == "old" else 2.4) / 5), phase=rng.uniform(0, 6), how=how, teach=teach)
        calibrate(node, person, leaning, rng)
        out, misses = [], []
        for target in np.cumsum(order.integers(1, len(boxes), size=presses)) % len(boxes):  # no repeats
            hit, seconds, miss = press(node, person, boxes[target], target)
            out.append((hit == target, hit is not None and hit != target, hit is None, seconds))
            misses += miss
        node.p.stdin.close()
        node.p.wait()
    return condition, variant, np.array(out, float), np.median(misses)


def main(people=6, presses=25):
    print("SIMULATED people only, with errors as large as on real photos. Each tries to press buttons.\n")
    print(f"{'':40}{'right':>7}{'wrong':>7}{'none':>7}{'seconds':>9}{'miss, cm':>10}")
    jobs = [(c, v, s, presses) for c in CONDITIONS for v in VARIANTS for s in range(people)]
    with Pool(3) as pool:
        done = pool.map(one, jobs, chunksize=1)
    for c in CONDITIONS:
        for v in VARIANTS:
            mine = [(out, miss) for a, b, out, miss in done if (a, b) == (c, v)]
            all_ = np.concatenate([out for out, _ in mine])
            right, wrong, none, _ = all_.mean(0)
            print(f"{c + ', ' + v:40}{right:7.0%}{wrong:7.0%}{none:7.0%}{np.median(all_[all_[:, 0] == 1, 3]):9.1f}"
                  f"{np.mean([m for _, m in mine]):10.1f}")
    print("\nright: the button they wanted, within 8 s. wrong: another one. none: nothing in 8 s. seconds: to a right press."
          "\nmiss: typical distance from where they look to the steadied cursor.")


if __name__ == "__main__":
    main(*map(int, sys.argv[1:]))
