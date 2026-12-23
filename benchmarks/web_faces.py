"""Test the website's calibration on real webcam photos (MPIIFaceGaze; needs Node.js and scipy, see real_faces.py):

  .venv/bin/python -m benchmarks.web_faces path/to/MPIIFaceGaze

before: the calibration the Mac app uses, and the website used until December 2026.
after:  the page's own gaze.js, with one model per eye and a tiny picture of each eye.
Five of the 15 people wear glasses, too few to say much about glasses in general. Each number is the typical miss in
cm, the median for each person and then the mean over people. One still photo per look, so jitter counts in full.
"""
import json
import subprocess
import sys
import tempfile
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

from benchmarks import real_faces
from eye_cursor.gaze import EYES, Calibration, observe

LAMPS = [(x, y) for y in (.08, .5, .92) for x in (.06, .5, .94)]
GRID = [(x, y) for y in (.06, .28, .5, .72, .94) for x in (.04, .27, .5, .73, .96)]
GLASSES = {1, 4, 7, 9, 10}  # seen in the photos
POINTS = [i for eye in EYES for i in eye]
SCRIPT = """
import fs from "node:fs";
import { Calibration, EYES, observe } from "./gaze.js";
const { points, pose, size, scale, target, jobs } = JSON.parse(fs.readFileSync("data.json")), eyes = fs.readFileSync("eyes.bin"), made = new Map();
const see = (i) => {
  if (!made.has(i)) {
    const all = [], cut = (e) => eyes.subarray((2 * i + e) * 1296, (2 * i + e + 1) * 1296);
    EYES.flat().forEach((k, n) => { all[k] = points[i][n]; });
    const o = observe(all, pose[i], ...size[i], [cut(0), cut(1)]);
    made.set(i, { ...o, d: o.d * scale[i] });
  }
  return made.get(i);
};
console.log(JSON.stringify(jobs.map(({ old, train, test, every }) => {
  const fit = new Calibration(), learn = (c, i) => c.learn([see(i)], target[i]);
  if (old) { const last = new Calibration(); old.forEach((i) => learn(last, i)); fit.resume(JSON.parse(JSON.stringify(last.save()))); }
  train.forEach((i) => learn(fit, i));
  return test.map((i, n) => {
    const p = fit.point(see(i));
    if (every && n % every === 0) learn(fit, i);
    return p;
  });
})));
"""


def look(frame):
    """All 478 landmarks, the head pose, the picture's size and both eyes cut out as in gaze.js, or None without a face."""
    h, w = frame.shape[:2]
    found = real_faces.net.detect(real_faces.mp.Image(real_faces.mp.ImageFormat.SRGB, cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)))
    if not found.face_landmarks:
        return None
    p, gray, eyes = np.array([(q.x * w, q.y * h) for q in found.face_landmarks[0]]), frame[:, :, 1], []
    for a, b in ((33, 133), (362, 263)):
        (dx, dy), (x, y) = p[b] - p[a], (p[a] + p[b]) / 2
        c, s = 36 * np.array([dx, dy]) / (dx * dx + dy * dy)
        eyes.append(cv2.warpAffine(gray, np.array([[c, s, 24 - c * x - s * y], [-s, c, 13.5 + s * x - c * y]]), (48, 27),
                                   flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE))
    return p, found.facial_transformation_matrixes[0], np.array([w, h]), np.array(eyes)


def measure(path):
    """The same for a file, with only the landmarks the page uses."""
    seen = look(cv2.imread(str(path)))
    return seen and (seen[0][POINTS], *seen[1:])


def load(folder):
    cache = folder / "web_measurements_27.npz"
    if not cache.exists():
        paths, rows = real_faces.photos(folder)
        with Pool(real_faces.WORKERS, real_faces.load_model) as pool:
            seen = pool.map(measure, paths, chunksize=50)
        keep = [i for i, s in enumerate(seen) if s]
        np.savez(cache, rows=rows[keep], order=np.array([int(paths[i].stem) for i in keep]),
                 **{k: np.array([seen[i][n] for i in keep]) for n, k in enumerate(("points", "pose", "size", "eyes"))})
    with np.load(cache) as z:
        return {k: z[k] for k in z.files}


def ask(data, jobs):
    """The page's answers. Only the photos a job needs are sent."""
    used = sorted({int(i) for job in jobs for k in ("old", "train", "test") for i in (job.get(k) if job.get(k) is not None else ())})
    new = {i: n for n, i in enumerate(used)}
    jobs = [{k: v if k == "every" else [new[int(i)] for i in v] for k, v in job.items() if v is not None} for job in jobs]
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        (tmp / "gaze.js").write_text((Path(__file__).parent.parent / "web" / "gaze.js").read_text())
        (tmp / "package.json").write_text('{"type": "module"}')
        (tmp / "run.js").write_text(SCRIPT)
        (tmp / "eyes.bin").write_bytes(data["eyes"][used].tobytes())
        (tmp / "data.json").write_text(json.dumps(dict(
            points=data["points"][used].tolist(), pose=data["pose"][used].transpose(0, 2, 1).reshape(-1, 16).tolist(),
            size=data["size"][used].tolist(), scale=data["rows"][used, 6].tolist(), target=data["rows"][used, 2:4].tolist(), jobs=jobs)))
        return json.loads(subprocess.run(["node", "run.js"], cwd=tmp, text=True, capture_output=True, check=True).stdout)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    data = load(Path(sys.argv[1]))
    rows, Y, rng = data["rows"], data["rows"][:, 2:4], np.random.default_rng(0)

    def as_obs(i):
        points = np.zeros((478, 2))
        points[POINTS] = data["points"][i]
        o = observe(points, data["pose"][i], *data["size"][i])
        return o._replace(d=o.d * rows[i, 6])
    obs = {}

    def see(i):
        if i not in obs:
            obs[i] = as_obs(i)
        return obs[i]
    place = lambda i: np.array(see(i)[:3])

    def nearest(where, plan):
        """Take the photo nearest to each dot of a calibration out of the list `where`."""
        out = []
        for fx, fy in plan:
            goal = [(.5 - fx) * rows[where[0], 4], -fy * rows[where[0], 5]]
            out.append(where.pop(int(np.argmin(np.linalg.norm(Y[where] - goal, axis=1)))))
        return out

    days = {}
    for p, day in sorted({(r[0], r[1]) for r in rows}):
        where = np.flatnonzero((rows[:, 0] == p) & (rows[:, 1] == day))
        if len(where) >= 140:
            days.setdefault(int(p), []).append(where[np.argsort(data["order"][where])])
    jobs = []  # (name, person, job)
    for p, all_days in days.items():
        for where in all_days[:4]:
            for name, plan in (("9 dots", LAMPS), ("50 dots", GRID * 2)):
                pool = list(rng.permutation(where)[:len(where) // 2])
                train = nearest(pool, plan)
                jobs.append((name, p, dict(train=train, test=np.setdiff1d(where, train)[:120])))
            # calibrate with the head at its usual place; then test wherever it had moved more than 4 cm away
            at = np.array([place(i) for i in where])
            off = np.linalg.norm((at - np.median(at, axis=0)) * [1, 1, .5], axis=1)
            still, moved = where[np.argsort(off)[:60]], rng.permutation(where[np.argsort(off)[60:]])
            far = [i for i in moved[20:] if np.linalg.norm(place(i) - np.mean([place(j) for j in still], axis=0)) > 4][:40]
            if len(far) >= 10:
                jobs.append(("moved over 4 cm since 60 dots", p, dict(train=still, test=far)))
                jobs.append(("the same, 20 of the 60 leaning about", p, dict(train=[*still[:40], *moved[:20]], test=far)))
            jobs.append(("one sitting, in time order", p, dict(train=where[:50], test=where[50:200])))
            jobs.append(("the same, learning from every third look", p, dict(train=where[:50], test=where[50:200], every=3)))
        for old, new in zip(all_days[:4], all_days[1:5]):
            pool = list(rng.permutation(new)[:len(new) // 2])
            nine, last = nearest(pool, LAMPS), nearest(list(old), GRID * 2)
            test = np.setdiff1d(new, nine)[:120]
            jobs.append(("another day, 9 dots", p, dict(train=nine, test=test)))
            jobs.append(("the same, on top of last time's 50", p, dict(old=last, train=nine, test=test)))
    answers, table = ask(data, [job for *_, job in jobs]), {}
    for (name, p, job), after in zip(jobs, answers):
        test, train = job["test"], job["train"]
        miss = np.array([np.linalg.norm(a - Y[i]) if a else np.inf for a, i in zip(after, test)])
        before = np.nan
        if "old" not in job and "every" not in job:  # the old calibration could do neither
            fit = Calibration([see(i) for i in train], Y[train], np.arange(len(train)))
            before = np.median([np.linalg.norm(fit(see(i)) - Y[i]) for i in test])
        table.setdefault(name, {}).setdefault(p, []).append((before, np.median(miss)))
    print(f"{len(rows)} photos, {len(days)} people with enough of them on one day, {len(GLASSES & set(days))} with glasses\n")
    print(f"{'typical miss, cm':44}{'before':>8}{'after':>8}{'glasses: before':>18}{'after':>8}{'none: before':>15}{'after':>8}")
    for name, by in table.items():
        each = np.array([np.mean(v, axis=0) for v in by.values()])
        worn = np.array([p in GLASSES for p in by])
        a, g, n = each.mean(0), each[worn].mean(0), each[~worn].mean(0)
        show = lambda v: "" if np.isnan(v) else f"{v:.1f}"
        print(f"{name:44}{show(a[0]):>8}{show(a[1]):>8}{show(g[0]):>18}{show(g[1]):>8}{show(n[0]):>15}{show(n[1]):>8}")


if __name__ == "__main__":
    main()
