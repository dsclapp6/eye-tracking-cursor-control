// Where is this person looking? Face landmarks and a tiny picture of each eye -> a point on the screen.
// The measurements are the same as in eye_cursor/gaze.py (tests/web_parity.py checks); the calibration has moved on.
// Units: cm, x right and y up in the unmirrored camera picture. See the Python file for the reasoning.

// landmark numbers: iris center, two eye corners, upper lid, lower lid
export const EYES = [[468, 33, 133, 159, 145], [473, 263, 362, 386, 374]];
export const EYE_W = 48, EYE_H = 28; // a cut-out eye, in pixels
const SQUARE = 2, ACROSS = EYE_W / SQUARE, PIC = ACROSS * EYE_H / SQUARE; // the eye as 24 x 14 squares
const MP_HALF_FOV = 31.5 * Math.PI / 180, CAMERA_HFOV = 65 * Math.PI / 180;

export const median = (values) => {
  const v = [...values].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
export const median2 = (points) => [median(points.map((p) => p[0])), median(points.map((p) => p[1]))];

/** Where to cut out eye e: a canvas transform that turns the picture so the eye's corners lie level, 36 pixels apart. */
export function cut(points, e) {
  const [p, q] = e ? [points[362], points[263]] : [points[33], points[133]], dx = q[0] - p[0], dy = q[1] - p[1];
  const k = 36 / (dx * dx + dy * dy), a = k * dx, b = k * dy, x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2;
  return [a, -b, b, a, EYE_W / 2 - a * x - b * y, EYE_H / 2 + b * x - a * y];
}

/** gray: a cut-out eye, 48 x 28 brightness values. iris: its place in there.
 *  pic: the eye as 24 x 14 ranks, darkest to brightest, so that light and glare change it little.
 *  covered: how much of the iris is brighter than most of the eye. An iris is dark, so that is a reflection. */
export function describe(gray, iris) {
  const small = new Array(PIC).fill(0), order = [...gray].sort((a, b) => a - b), bright = order[Math.floor(.6 * gray.length)];
  let disc = 0, lit = 0, light = 0;
  gray.forEach((v, i) => {
    const x = i % EYE_W, y = Math.floor(i / EYE_W);
    small[Math.floor(y / SQUARE) * ACROSS + Math.floor(x / SQUARE)] += v;
    light += v / gray.length;
    if ((x - iris[0]) ** 2 + (y - iris[1]) ** 2 > 30) return;
    disc++;
    if (v > bright) lit++;
  });
  const sorted = [...small].sort((a, b) => a - b), rank = new Map(); // equal values share their middle rank
  sorted.forEach((v, i) => rank.set(v, [rank.get(v)?.[0] ?? i, i]));
  const ranks = small.map((v) => (rank.get(v)[0] + rank.get(v)[1]) / 2 - (PIC - 1) / 2);
  const size = Math.hypot(...ranks) || 1;
  return { pic: ranks.map((v) => v / size), covered: disc ? lit / disc : 0, light };
}

/** points: 478 [x, y] in pixels. pose: MediaPipe's 4x4 head pose, 16 numbers, column by column.
 *  grays: both eyes cut out, if there is a picture. */
export function observe(points, pose, w, h, grays = null) {
  const f = h / 2 / Math.tan(MP_HALF_FOV), z = -pose[14], pxPerCm = f / z;
  const gap = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  const mid = [0, 0];
  const eyes = EYES.map(([iris, a, b, up, low], e) => {
    const m = [0, 1].map((i) => (points[a][i] + points[b][i]) / 2), [p, q, r, s, x, y] = cut(points, e), [ix, iy] = points[iris];
    mid[0] += m[0] / 2;
    mid[1] += m[1] / 2;
    return { ox: (ix - m[0]) / pxPerCm, oy: -(iy - m[1]) / pxPerCm, ear: gap(up, low) / gap(a, b),
      ...(grays && describe(grays[e], [p * ix + r * iy + x, q * ix + s * iy + y])) };
  });
  const realF = Math.max(w, h) / 2 / Math.tan(CAMERA_HFOV / 2); // the long side, so that upright phones work too
  const both = (k) => (eyes[0][k] + eyes[1][k]) / 2;
  return { ex: (mid[0] - w / 2) / pxPerCm, ey: -(mid[1] - h / 2) / pxPerCm, d: z * realF / f,
    ox: both("ox"), oy: both("oy"), fx: pose[8], fy: pose[9], ear: both("ear"), eyes };
}

// Where the eyes point if the geometry were perfect: eye position + distance * gaze direction. SPREAD: how far each
// weight may plausibly sit from that guess (big = free to change).
const G = 1, C = .9; // 1 / IRIS_R and CORNER_C / IRIS_R in the Python version
const PRIOR = [[0, 0, 1, 0, G, 0, C, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, G, 0, C, 0, 0, 0, 0]];
const SPREAD = [100, .3, .5, .5, 1, 1, .5, .5, 1, 1, 1, 1];
const N = SPREAD.length + PIC, PULL = 3, PICTURE = 10; // chosen on real photos (benchmarks/web_faces.py)
export const AWAY = .4; // of the iris covered: that eye is left out

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const terms = (o, eye) => [1, o.d - 55, o.ex, o.ey, o.d * eye.ox, o.d * eye.oy, o.d * o.fx, o.d * o.fy, o.d * (eye.ear - .3),
  o.d * eye.ox ** 2, o.d * eye.oy ** 2, o.d * eye.ox * eye.oy];
const guess = (basis) => PRIOR.map((p) => dot(basis, p));
const row = (basis, eye) => [...basis.map((v, i) => v * SPREAD[i]), ...(eye.pic ?? new Array(PIC).fill(0)).map((v) => v * PICTURE)];

/** Solve A x = b for several right-hand sides, A being symmetric and positive (Cholesky). */
function solve(A, sides) {
  const L = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * N + j];
      for (let k = 0; k < j; k++) s -= L[i * N + k] * L[j * N + k];
      L[i * N + j] = i === j ? Math.sqrt(s) : s / L[j * N + j];
    }
  }
  return sides.map((b) => {
    const x = [...b];
    for (let i = 0; i < N; i++) { for (let k = 0; k < i; k++) x[i] -= L[i * N + k] * x[k]; x[i] /= L[i * N + i]; }
    for (let i = N - 1; i >= 0; i--) { for (let k = i + 1; k < N; k++) x[i] -= L[k * N + i] * x[k]; x[i] /= L[i * N + i]; }
    return x;
  });
}

/** One linear model per eye, from its measurements and its picture to the screen, pulled towards the eye geometry.
 *  It keeps sums rather than samples, so it can go on learning, and be saved without any picture. */
export class Calibration {
  constructor() {
    this.sums = EYES.map(() => ({ A: Float64Array.from({ length: N * N }, (_, i) => (i % (N + 1) ? 0 : PULL)), b: [new Array(N).fill(0), new Array(N).fill(0)] }));
    [this.noise, this.ear, this.lids] = [.8, .3, .2];
  }

  /** obs: measurements while looking at target ([x, y] in cm). weight: 1 for a calibration dot. */
  learn(obs, target, weight = 1) {
    for (const o of obs) {
      o.eyes.forEach((eye, e) => {
        if (eye.covered > AWAY) return;
        const basis = terms(o, eye), x = row(basis, eye), rest = guess(basis), { A, b } = this.sums[e], w = weight / obs.length;
        for (let i = 0; i < N; i++) {
          for (let j = 0, wx = w * x[i]; j <= i; j++) A[i * N + j] += wx * x[j]; // A is symmetric: its lower half is enough
          for (const k of [0, 1]) b[k][i] += w * x[i] * (target[k] - rest[k]);
        }
      });
    }
    this.weights = null;
  }

  /** What each eye says, or null for an eye behind a reflection. */
  each(o) {
    this.weights ??= this.sums.map(({ A, b }) => solve(A, b));
    return o.eyes.map((eye, e) => {
      if (eye.covered > AWAY) return null;
      const basis = terms(o, eye), x = row(basis, eye), g = guess(basis);
      return g.map((v, k) => v + dot(x, this.weights[e][k]));
    });
  }

  /** The gaze in cm, or null when both eyes are behind reflections. */
  point(o) {
    const seen = this.each(o).filter(Boolean);
    return seen.length ? [0, 1].map((k) => mean(seen.map((p) => p[k]))) : null;
  }

  /** dots: [{ obs, target }]. Learn them all, how open the eyes are, and how much the gaze jitters. */
  fit(dots) {
    for (const { obs, target, weight } of dots) this.learn(obs, target, weight);
    const all = dots.flatMap(({ obs }) => obs);
    [this.ear, this.lids] = [median(all.map((o) => o.ear)), median(all.map((o) => o.lids ?? .2))];
    const wobble = dots.map(({ obs }) => {
      const at = obs.map((o) => this.point(o)).filter(Boolean), m = at.length && median2(at);
      return at.length > 1 ? median(at.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1]))) : null;
    }).filter((v) => v !== null);
    if (wobble.length) this.noise = median(wobble);
    return this;
  }

  save() {
    const short = (list) => Array.from(list, (v) => +v.toPrecision(6));
    return this.sums.map(({ A, b }) => ({ A: short(A.filter((_, i) => i % N <= Math.floor(i / N))), b: b.map(short) }));
  }

  /** Can this calibration go on from `saved`? Not when the eye was cut into other squares then. */
  static fits = (saved) => saved?.length === EYES.length && saved.every(({ A }) => A.length === N * (N + 1) / 2);

  /** Start from an earlier calibration, counted for `trust` of what it was. */
  resume(saved, trust = .25) {
    saved.forEach(({ A, b }, e) => {
      let at = 0;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j <= i; j++) {
          const v = trust * (A[at++] - (i === j ? PULL : 0)) + (i === j ? PULL : 0);
          this.sums[e].A[i * N + j] = v;
        }
      }
      this.sums[e].b = b.map((list) => list.map((v) => v * trust));
    });
    this.weights = null;
    return this;
  }
}

/** Drop glances away: keep samples near this dot's median iris offset. */
export function clean(obs) {
  const m = median2(obs.map((o) => [o.ox, o.oy])), far = obs.map((o) => Math.hypot(o.ox - m[0], o.oy - m[1]));
  const limit = Math.max(3 * median(far), .02);
  return obs.filter((_, i) => far[i] <= limit);
}

/** How good is a miss of `missed` cm, when always guessing the middle of this screen would miss by `guess` cm?
 *  A small screen makes every miss small, so centimeters alone would praise a useless calibration.
 *  On real photos of 15 people the ratio was about a half (4.5 and 9.1 cm). */
export const grade = (missed, guess) =>
  (missed > .8 * guess ? "useless" : missed > 5 || missed > .6 * guess ? "rough" : missed < 2.5 && missed < .3 * guess ? "good" : "normal");

/** Did the eyes move along with the dots? looks: [[obs, target], ...]. The correlation, side to side, between where the
 *  uncalibrated eyes point and the dots: near 1 for eyes that follow, near 0 for eyes that do not. */
export function follow(looks) {
  const seen = looks.filter(([obs]) => obs.length).map(([obs, [x]]) => [median(obs.map((o) => o.ex + o.d * (G * o.ox + C * o.fx))), x]);
  const [a, b] = [0, 1].map((k) => { const m = mean(seen.map((s) => s[k])); return seen.map((s) => s[k] - m); });
  return dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) || 1);
}
export const FOLLOWED = .6; // below this they did not
