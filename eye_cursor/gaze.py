"""Where is this person looking? Face landmarks -> eye measurements -> a point on the screen.

Camera frame used throughout: cm, x right and y up in the (unmirrored) image, z towards the camera.
"""
import math
from collections import namedtuple

import numpy as np

# MediaPipe landmark numbers: (iris centre, two eye corners, upper lid, lower lid)
EYES = ((468, 33, 133, 159, 145), (473, 263, 362, 386, 374))

MP_HALF_FOV = math.radians(31.5)  # MediaPipe assumes every camera sees 63 degrees vertically
CAMERA_HFOV = 65.0                # typical laptop webcam; --distance replaces this guess with a measurement

IRIS_R = 1.0    # cm, eyeball centre to iris centre
CORNER_C = 0.9  # cm, eyeball centre back from the line joining the eye corners

# ex, ey: eye position (cm). d: distance (cm). ox, oy: iris offset from the eye-corner midpoint (cm).
# fx, fy: direction the head faces. ear: eye aspect ratio = lid gap / eye width, small when closed.
# irises: their pixel positions, only used to show the eyes on screen.
Obs = namedtuple("Obs", "ex ey d ox oy fx fy ear irises", defaults=[None])


def observe(points, pose, w, h):
    """478 landmarks in pixels (x, y) + MediaPipe's 4x4 head pose -> Obs."""
    f = h / 2 / math.tan(MP_HALF_FOV)
    z = -pose[2, 3]
    px_per_cm = f / z
    mids, offs, ears = [], [], []
    for iris, a, b, up, low in EYES:
        mid = (points[a] + points[b]) / 2
        mids.append(mid)
        offs.append((points[iris] - mid) / px_per_cm)
        ears.append(np.linalg.norm(points[up] - points[low]) / np.linalg.norm(points[a] - points[b]))
    mid, off = np.mean(mids, axis=0), np.mean(offs, axis=0)  # averaging both eyes cancels vergence and noise
    real_f = w / 2 / math.tan(math.radians(CAMERA_HFOV / 2))
    return Obs((mid[0] - w / 2) / px_per_cm, -(mid[1] - h / 2) / px_per_cm, z * real_f / f,
               off[0], -off[1], pose[0, 2], pose[1, 2], float(np.mean(ears)),
               np.array([points[e[0]] for e in EYES]))


# ---------------------------------------------------------------- calibration

def basis(o):
    """Terms the regression may use. Each is roughly 'cm moved on the screen'."""
    return np.array([1, o.d - 55, o.ex, o.ey, o.d * o.ox, o.d * o.oy, o.d * o.fx, o.d * o.fy, o.d * (o.ear - .3),
                     o.d * o.ox ** 2, o.d * o.oy ** 2, o.d * o.ox * o.oy])


# Where the eyes point if the geometry were perfect: eye position + distance * gaze direction.
_g, _c = 1 / IRIS_R, CORNER_C / IRIS_R
PRIOR = np.array([[0, 0, 1, 0, _g, 0, _c, 0, 0, 0, 0, 0],
                  [0, 0, 0, 1, 0, _g, 0, _c, 0, 0, 0, 0]], float).T
# How far each weight may plausibly sit from that guess (big = free to change).
SPREAD = np.array([100, .3, .5, .5, 1, 1, .5, .5, 1, 1, 1, 1], float)


class Calibration:
    """Ridge regression pulled towards the eye geometry instead of towards zero.

    That lets a handful of dots correct the geometry for one person and one camera, while head movement
    still behaves sensibly even if it barely happened during calibration.
    """

    def __init__(self, obs, targets_cm, groups):
        """targets_cm: (N, 2) in the camera frame. groups: which dot each sample came from."""
        A, Y = np.array([basis(o) for o in obs]), np.asarray(targets_cm, float)
        g = np.asarray(groups)
        weight = np.array([1 / np.sqrt(np.sum(g == k)) for k in g])[:, None]  # every dot counts equally
        # Pick the regularisation by predicting each dot from the others.
        errs = {}
        for lam in (.01, .1, 1, 10, 100):
            errs[lam] = np.mean([
                np.linalg.norm((A[g == k] @ self._fit(A[g != k], Y[g != k], weight[g != k], lam) - Y[g == k]).mean(0))
                for k in set(g.tolist())])
        self.lam = min(errs, key=errs.get)
        self.cv_error_cm = errs[self.lam]
        self.W = self._fit(A, Y, weight, self.lam)
        self.offset = np.zeros(2)  # set by a touch-up, after the person has shifted in their seat
        wobble = [P - np.median(P, axis=0) for P in (A[g == k] @ self.W for k in set(g.tolist()))]
        self.noise_cm = float(np.median([np.median(np.linalg.norm(p, axis=1)) for p in wobble]))

    @staticmethod
    def _fit(A, Y, weight, lam):
        B = A * SPREAD * weight
        R = (Y - A @ PRIOR) * weight
        return PRIOR + SPREAD[:, None] * np.linalg.solve(B.T @ B + lam * np.eye(B.shape[1]), B.T @ R)

    def __call__(self, o):
        return basis(o) @ self.W + self.offset

    def touch_up(self, obs, target_cm):
        """Shift all estimates so that these samples land on the target."""
        self.offset = self.offset + target_cm - np.median([self(o) for o in obs], axis=0)


def clean(samples):
    """Drop glances away: keep samples near this dot's median iris offset (cm)."""
    off = np.array([(o.ox, o.oy) for o in samples])
    dist = np.linalg.norm(off - np.median(off, axis=0), axis=1)
    return [o for o, e in zip(samples, dist) if e <= max(3 * np.median(dist), .02)]


def degrees(a, b, eye):
    """Angle at the eye between two points on the screen plane (z = 0). eye = (x, y, distance), all cm."""
    u, v = (np.array([p[0] - eye[0], p[1] - eye[1], eye[2]]) for p in (a, b))
    return math.degrees(math.atan2(np.linalg.norm(np.cross(u, v)), u @ v))
