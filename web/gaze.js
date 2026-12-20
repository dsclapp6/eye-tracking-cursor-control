// Where is this person looking? Face landmarks -> eye measurements -> a point on the screen.
// The same math as eye_cursor/gaze.py; tests/web_parity.py checks that both give the same numbers.
// Units: cm, x right and y up in the unmirrored camera picture. See the Python file for the reasoning.

// landmark numbers: iris center, two eye corners, upper lid, lower lid
export const EYES = [[468, 33, 133, 159, 145], [473, 263, 362, 386, 374]];
const MP_HALF_FOV = 31.5 * Math.PI / 180, CAMERA_HFOV = 65 * Math.PI / 180;

export const median = (values) => {
  const v = [...values].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
export const median2 = (points) => [median(points.map((p) => p[0])), median(points.map((p) => p[1]))];

/** points: 478 [x, y] in pixels. pose: MediaPipe's 4x4 head pose, 16 numbers, column by column. */
export function observe(points, pose, w, h) {
  const f = h / 2 / Math.tan(MP_HALF_FOV), z = -pose[14], pxPerCm = f / z;
  const gap = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  const mid = [0, 0], off = [0, 0];
  let ear = 0;
  for (const [iris, a, b, up, low] of EYES) {
    for (let i = 0; i < 2; i++) {
      const m = (points[a][i] + points[b][i]) / 2;
      mid[i] += m / 2;
      off[i] += (points[iris][i] - m) / pxPerCm / 2;
    }
    ear += gap(up, low) / gap(a, b) / 2;
  }
  const realF = Math.max(w, h) / 2 / Math.tan(CAMERA_HFOV / 2); // the long side, so that upright phones work too
  return { ex: (mid[0] - w / 2) / pxPerCm, ey: -(mid[1] - h / 2) / pxPerCm, d: z * realF / f,
    ox: off[0], oy: -off[1], fx: pose[8], fy: pose[9], ear };
}

const basis = (o) => [1, o.d - 55, o.ex, o.ey, o.d * o.ox, o.d * o.oy, o.d * o.fx, o.d * o.fy, o.d * (o.ear - .3),
  o.d * o.ox ** 2, o.d * o.oy ** 2, o.d * o.ox * o.oy];

const G = 1, C = .9; // 1 / IRIS_R and CORNER_C / IRIS_R in the Python version
const PRIOR = [[0, 0, 1, 0, G, 0, C, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, G, 0, C, 0, 0, 0, 0]];
const SPREAD = [100, .3, .5, .5, 1, 1, .5, .5, 1, 1, 1, 1], N = SPREAD.length;

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Solve M x = v for several right-hand sides v, by Gaussian elimination. */
function solve(M, sides) {
  const rows = M.map((row, i) => [...row, ...sides.map((v) => v[i])]), n = M.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[best][c])) best = r;
    [rows[c], rows[best]] = [rows[best], rows[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = rows[r][c] / rows[c][c];
      for (let j = c; j < rows[r].length; j++) rows[r][j] -= k * rows[c][j];
    }
  }
  return sides.map((_, s) => rows.map((row, i) => row[n + s] / row[i]));
}

/** samples: [{ o, target: [x, y] in cm, group }] -> weights, pulled towards the eye geometry. */
function fit(samples, weight, lam) {
  const M = SPREAD.map((_, i) => SPREAD.map((_, j) => (i === j ? lam : 0))), sides = [new Array(N).fill(0), new Array(N).fill(0)];
  samples.forEach(({ a, target }, s) => {
    const b = a.map((v, i) => v * SPREAD[i] * weight[s]);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) M[i][j] += b[i] * b[j];
    for (let k = 0; k < 2; k++) {
      const rest = (target[k] - dot(a, PRIOR[k])) * weight[s];
      for (let i = 0; i < N; i++) sides[k][i] += b[i] * rest;
    }
  });
  return solve(M, sides).map((x, k) => x.map((v, i) => PRIOR[k][i] + SPREAD[i] * v));
}

export class Calibration {
  constructor(samples) {
    samples = samples.map((s) => ({ ...s, a: basis(s.o) }));
    const groups = [...new Set(samples.map((s) => s.group))];
    const size = new Map(groups.map((g) => [g, samples.filter((s) => s.group === g).length]));
    const weight = samples.map((s) => 1 / Math.sqrt(size.get(s.group)));
    const predict = (W, a) => [dot(a, W[0]), dot(a, W[1])];
    this.error = Infinity; // cm, predicting each dot from the others
    for (const lam of [.01, .1, 1, 10, 100]) {
      const missed = mean(groups.map((g) => {
        const keep = samples.map((s) => s.group !== g);
        const W = fit(samples.filter((_, i) => keep[i]), weight.filter((_, i) => keep[i]), lam);
        const off = samples.filter((s) => s.group === g).map((s) => predict(W, s.a).map((v, k) => v - s.target[k]));
        return Math.hypot(mean(off.map((p) => p[0])), mean(off.map((p) => p[1])));
      }));
      if (missed < this.error) [this.error, this.lam] = [missed, lam];
    }
    this.W = fit(samples, weight, this.lam);
    this.ear = median(samples.map((s) => s.o.ear)); // how open this person's eyes normally are
    this.offset = [0, 0]; // set by a touch-up
    this.noise = median(groups.map((g) => {
      const at = samples.filter((s) => s.group === g).map((s) => predict(this.W, s.a)), m = median2(at);
      return median(at.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1])));
    }));
  }

  point(o) {
    const a = basis(o);
    return [dot(a, this.W[0]) + this.offset[0], dot(a, this.W[1]) + this.offset[1]];
  }

  /** How far (cm, x and y) these samples land from the target they were looking at. */
  miss(obs, target) {
    const m = median2(obs.map((o) => this.point(o)));
    return [target[0] - m[0], target[1] - m[1]];
  }
}

/** Drop glances away: keep samples near this dot's median iris offset. */
export function clean(obs) {
  const m = median2(obs.map((o) => [o.ox, o.oy])), far = obs.map((o) => Math.hypot(o.ox - m[0], o.oy - m[1]));
  const limit = Math.max(3 * median(far), .02);
  return obs.filter((_, i) => far[i] <= limit);
}

/** Angle at the eye between two points on the screen. eye = [x, y, distance], all cm. */
export function degrees(a, b, eye) {
  const u = [a[0] - eye[0], a[1] - eye[1], eye[2]], v = [b[0] - eye[0], b[1] - eye[1], eye[2]];
  const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return Math.atan2(Math.hypot(...cross), dot(u, v)) * 180 / Math.PI;
}

/** How good is a miss of `missed` cm, when always guessing the middle of this screen would miss by `guess` cm?
 *  A small screen makes every miss small, so centimeters alone would praise a useless calibration.
 *  On real photos of 15 people the ratio was about a half (4.5 and 9.1 cm). */
export const grade = (missed, guess) =>
  (missed > .8 * guess ? "useless" : missed > 5 || missed > .6 * guess ? "rough" : missed < 2.5 && missed < .3 * guess ? "good" : "normal");
