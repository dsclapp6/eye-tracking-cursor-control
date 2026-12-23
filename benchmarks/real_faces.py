"""Test the calibration on real webcam photos of 15 people whose true gaze point is known (MPIIFaceGaze).

  .venv/bin/python -m pip install scipy
  .venv/bin/python -m benchmarks.real_faces path/to/MPIIFaceGaze

The dataset (940 MB, CC BY-NC-SA 4.0, non-commercial research) is at https://datasets.d2.mpi-inf.mpg.de/MPIIGaze/.
Laptop webcams took these photos over many days. Each is one still per gaze point, and people moved between them, so
this is harder than the app, which averages about 20 frames per dot in one sitting. It does not test blinks,
steadying or clicking.
"""
import math
import sys
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

from eye_cursor.face import MODEL, deny_network
from eye_cursor.gaze import CAMERA_HFOV, Calibration, Obs, basis, degrees, observe
from eye_cursor.modes import CAL_DOTS

WORKERS, REPEATS = 4, 5


class HeadOnly(Calibration):
    """Our calibration with the irises hidden: how much of the result is really head movement?"""

    def __init__(self, obs, targets, groups):
        super().__init__([self.hide(o) for o in obs], targets, groups)

    @staticmethod
    def hide(o):
        return o._replace(ox=0, oy=0, ear=.3)

    def __call__(self, o):
        return super().__call__(self.hide(o))


class Middle:
    """Always answers with the average calibration target. Anything useful has to beat this."""

    def __init__(self, obs, targets, groups):
        self.guess = np.mean(targets, axis=0)

    def __call__(self, o):
        return self.guess


class Polynomial:
    """The textbook method: least squares on iris offset and its squares, no geometry."""

    def __init__(self, obs, targets, groups):
        self.W = np.linalg.lstsq(np.array([self.terms(o) for o in obs]), np.asarray(targets), rcond=None)[0]

    def terms(self, o):
        return [1, o.ox, o.oy, o.ox ** 2, o.oy ** 2, o.ox * o.oy]

    def __call__(self, o):
        return self.terms(o) @ self.W


class PlainRidge(Polynomial):
    """Ridge regression on the same measurements as ours, pulled towards zero instead of the eye geometry."""

    def __init__(self, obs, targets, groups, lam=.1):
        A = np.array([basis(o) for o in obs])
        self.scale = A[:, 1:].std(0) + 1e-9
        B = np.c_[np.ones(len(A)), A[:, 1:] / self.scale]
        penalty = lam * len(A) * np.eye(B.shape[1]) / 10
        penalty[0, 0] = 0
        self.W = np.linalg.solve(B.T @ B + penalty, B.T @ np.asarray(targets))

    def terms(self, o):
        return np.r_[1, basis(o)[1:] / self.scale]


def load_model():
    global net, mp
    deny_network()
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    net = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL)), output_facial_transformation_matrixes=True))


def measure(path):
    frame = cv2.imread(str(path))
    h, w = frame.shape[:2]
    found = net.detect(mp.Image(mp.ImageFormat.SRGB, cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)))
    if not found.face_landmarks:
        return [np.nan] * len(Obs._fields)
    points = np.array([(p.x * w, p.y * h) for p in found.face_landmarks[0]])
    return list(observe(points, found.facial_transformation_matrixes[0], w, h))


def photos(folder):
    """All photos -> paths, and for each: person, day, gaze in the app's camera frame (cm), screen size (cm), lens."""
    from scipy.io import loadmat
    paths, rows = [], []
    for person, annotations in enumerate(sorted(folder.glob("p*/p*.txt"))):
        screen = loadmat(annotations.parent / "Calibration" / "screenSize.mat")
        (wp, hp, wm, hm) = (float(screen[k].item()) for k in ("width_pixel", "height_pixel", "width_mm", "height_mm"))
        lens = loadmat(annotations.parent / "Calibration" / "Camera.mat")["cameraMatrix"]
        # the app assumes a typical lens; a measured distance (--distance) corrects that, as this factor does here
        zoom = lens[0, 0] / lens[0, 2] * math.tan(math.radians(CAMERA_HFOV / 2))
        for line in annotations.read_text().splitlines():
            name, x, y = line.split()[:3]
            paths.append(annotations.parent / name)
            rows.append([person, int(name.split("/")[0][3:]), (wp / 2 - float(x)) / wp * wm / 10,
                         -float(y) / hp * hm / 10, wm / 10, hm / 10, zoom])
    return paths, np.array(rows)


def read(folder):
    paths, rows = photos(folder)
    with Pool(WORKERS, load_model) as pool:
        obs = pool.map(measure, paths, chunksize=50)
    return rows, np.array(obs)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    folder = Path(sys.argv[1])
    cache = folder / "measurements.npz"
    if not cache.exists():
        rows, obs = read(folder)
        np.savez(cache, rows=rows, obs=obs)
    with np.load(cache) as z:
        rows, obs = z["rows"], z["obs"]
    found = ~np.isnan(obs).any(1)
    print(f"{len(rows)} photos of {len(set(rows[:, 0]))} people; face found in {found.mean():.1%}")
    rows, obs = rows[found], obs[found]
    as_obs = lambda i: Obs(*obs[i])._replace(d=obs[i, 2] * rows[i, 6])
    methods = {"ours": Calibration, "ours, irises hidden": HeadOnly, "plain ridge": PlainRidge,
               "polynomial": Polynomial, "middle of the screen": Middle}
    rng = np.random.default_rng(0)
    for dots in (9, 27):
        # errors[method][person] = list of (cm, degrees, cm sideways, cm up or down)
        errors = {m: {} for m in methods}
        for person, day in sorted({(r[0], r[1]) for r in rows}):
            where = np.flatnonzero((rows[:, 0] == person) & (rows[:, 1] == day))
            if len(where) < 60:
                continue
            for _ in range(REPEATS):
                pool, train = list(rng.permutation(where)[:len(where) // 2]), []
                for i in range(dots):  # the photo nearest to each of the app's nine calibration dots
                    fx, fy = CAL_DOTS[i % 9]
                    goal = [(.5 - fx) * rows[where[0], 4], -fy * rows[where[0], 5]]
                    train.append(pool.pop(int(np.argmin(np.linalg.norm(rows[pool, 2:4] - goal, axis=1)))))
                test = np.setdiff1d(where, train)
                for name, method in methods.items():
                    fit = method([as_obs(i) for i in train], rows[train, 2:4], np.arange(dots))
                    for i in test:
                        o, true = as_obs(i), rows[i, 2:4]
                        miss = fit(o) - true
                        errors[name].setdefault(person, []).append(
                            (np.linalg.norm(miss), degrees(fit(o), true, (o.ex, o.ey, o.d)), *np.abs(miss)))
        print(f"\nCalibrated with {dots} photos, tested on the same person's other photos from that day"
              f" ({len(errors['ours'])} people)")
        print(f"{'':24}{'typical cm':>11}{'degrees':>9}{'sideways':>10}{'up/down':>9}{'best person':>13}{'worst':>7}")
        for name, by_person in errors.items():
            each = np.array([np.median(v, axis=0) for v in by_person.values()])  # every person counts equally
            cm, deg, sideways, vertical = each.mean(0)
            print(f"{name:24}{cm:11.1f}{deg:9.1f}{sideways:10.1f}{vertical:9.1f}{each[:, 0].min():13.1f}{each[:, 0].max():7.1f}")


if __name__ == "__main__":
    main()
