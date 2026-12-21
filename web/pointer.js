// Turn jittery gaze points into a steady pointer, deliberate blinks, dwells and presses.
// The steadying and the blinks follow eye_cursor/tracking.py; tests/web_parity.py compares them.
import { median, median2 } from "./gaze.js";

const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Average while the eye rests; jump when several samples in a row agree on a new place. */
export class Fixation {
  constructor(noise) {
    this.far = Math.max(1.5, 4 * noise);
    this.near = Math.max(.6, 1.6 * noise);
    this.reset();
  }

  reset() { [this.center, this.age, this.t, this.recent] = [null, 0, null, []]; }

  next(x, t) {
    this.recent = [...this.recent, x].slice(-8);
    if (!this.center) {
      [this.center, this.t] = [x, t];
      return x;
    }
    const dt = t - this.t;
    this.t = t;
    for (const [count, limit] of [[3, this.far], [8, this.near]]) {
      if (this.recent.length >= count && far(median2(this.recent.slice(-count)), this.center) > limit) {
        this.recent = this.recent.slice(-3);
        [this.center, this.age] = [median2(this.recent), 3 * dt];
        return this.center;
      }
    }
    if (far(x, this.center) < this.far) {
      this.age = Math.min(this.age + dt, .8);
      const k = dt / (this.age + dt);
      this.center = this.center.map((c, i) => c + k * (x[i] - c));
    }
    return this.center;
  }
}

/** Tells a deliberate blink from an ordinary one by how long the eyes stay shut. */
export class Blink {
  constructor(usual) {
    this.open = new Array(30).fill(usual); // kept when the face is lost, so narrow eyes are never locked out
    this.reset();
  }

  reset() { this.since = this.half = null; }
  get closed() { return this.since !== null; }

  /** Seconds the eyes were shut, on the frame they reopen; otherwise 0. */
  next(ear, t) {
    const base = median(this.open), shut = ear < base * .5;
    if (shut || (this.closed && ear < base * .7)) {
      this.since ??= t;
      this.half = shut ? null : this.half ?? t;
      if (shut || t - this.half < 2) return 0; // lids half lowered for 2 s are how the person looks now
    }
    const held = this.closed ? t - this.since : 0;
    this.reset();
    this.open = [...this.open, ear].slice(-150);
    return held;
  }
}

/** True once when the gaze stays inside a circle for a second; leaving the circle re-arms it. */
export class Dwell {
  constructor(radius) { this.radius = radius; this.reset(); }
  reset() { [this.center, this.start, this.fired] = [null, 0, false]; }

  next(p, t) {
    if (!this.center || far(p, this.center) > this.radius) [this.center, this.start, this.fired] = [p, t, false];
    this.part = this.fired ? 0 : Math.min(t - this.start, 1); // for drawing the progress ring
    if (this.fired || t - this.start < 1) return false;
    return (this.fired = true);
  }
}

export const JOLT = 8; // cm/s: faster than a head sways, so the laptop was bumped

/** Calibration, steadying and click detection, with one rule for blinks and for a lost face. */
export class Tracker {
  constructor(calibration) {
    this.calibration = calibration;
    this.steady = new Fixation(calibration.noise);
    this.blink = new Blink(calibration.ear);
    this.dwell = new Dwell(Math.max(1.6, 3 * calibration.noise));
    [this.at, this.calm] = [null, 0];
    this.reset();
  }

  reset() { this.blink.reset(); this.restart(); }

  restart() {
    this.steady.reset();
    this.dwell.reset();
    [this.history, this.anchor, this.reopened] = [[], null, -Infinity];
  }

  /** Eye measurements or null -> { raw, point, blink, dwell, cancel }, or null without a trustworthy gaze. */
  next(o, t) {
    if (!o) return this.reset(), null;
    const moved = this.at && far([o.ex, o.ey], this.at) / Math.max(t - this.at[2], .01);
    this.at = [o.ex, o.ey, t];
    if (moved > JOLT) this.calm = t + .2;
    if (t < this.calm) return null;
    const wasClosed = this.blink.closed, shut = this.blink.next(o.ear, t);
    if (this.blink.closed) {
      if (!wasClosed) this.anchor = this.history.filter(([s]) => s <= t - .1).at(-1)?.[1] ?? null;
      return null;
    }
    if (wasClosed) {
      const anchor = this.anchor;
      this.restart();
      this.reopened = t;
      if (anchor && shut >= .3) { // click where they looked before blinking
        return { raw: anchor, point: anchor, blink: shut <= 1, dwell: false, cancel: shut > 1 };
      }
    }
    if (t - this.reopened < .15) return null; // half-shut lids drag the iris estimate down
    const raw = this.calibration.point(o);
    if (!raw) return null;
    const point = this.steady.next(raw, t);
    this.history = [...this.history, [t, point]].slice(-30);
    return { raw, point, blink: false, dwell: this.dwell.next(point, t), cancel: false };
  }
}

const gap = (p, { x, y, w, h }) => Math.hypot(Math.max(x - p[0], 0, p[0] - x - w), Math.max(y - p[1], 0, p[1] - y - h));

/** Pull a point onto the nearest { x, y, w, h } box within reach -> [point, box or null]. */
export function snap(p, boxes, reach) {
  let best = null, bestGap = reach, bestSize = Infinity;
  for (const box of boxes) {
    const off = gap(p, box), size = box.w * box.h;
    if (off < bestGap || (off === bestGap && size < bestSize)) [best, bestGap, bestSize] = [box, off, size];
  }
  if (!best) return [p, null];
  const { x, y, w, h } = best;
  return [[clip(p[0], x + w / 4, x + 3 * w / 4), clip(p[1], y + h / 4, y + 3 * h / 4)], best];
}

/** Press by looking: true once the gaze has rested on one target for `seconds`. Web only, for now.
 *  next(target, t): target is what the gaze is on (null for nothing), or undefined while there is no gaze.
 *  Glancing elsewhere for up to `grace` seconds, or losing the gaze (a blink) for up to `gap`, keeps the count. */
export class Hold {
  constructor(seconds = 1, grace = .15, gap = .6) {
    Object.assign(this, { seconds, grace, gap });
    this.reset();
  }

  reset() { [this.target, this.held, this.seen, this.t, this.fired, this.lost] = [null, 0, -Infinity, null, false, null]; }

  /** How far the ring has filled, 0 to 1. */
  get part() { return this.target && !this.fired ? Math.min(this.held / this.seconds, 1) : 0; }

  next(target, t) {
    const dt = this.t === null ? 0 : Math.min(t - this.t, .1);
    this.t = t;
    if (target === undefined) { // no gaze: wait, unless it lasts
      this.lost ??= t;
      if (t - this.lost > this.gap) this.reset();
      return null;
    }
    if (this.lost !== null) [this.seen, this.lost] = [this.seen + t - this.lost, null]; // the time without gaze is not a glance
    if (target === this.target) this.seen = t;
    else if (t - this.seen > this.grace) [this.target, this.held, this.fired, this.seen] = [target, 0, false, t];
    else return null; // a short glance elsewhere: keep the count, but don't add to it
    if (!this.target || this.fired) return null;
    this.held += dt;
    if (this.held < this.seconds) return null;
    this.fired = true; // looking away re-arms it
    return this.target;
  }
}

/** Which button the gaze is on: the nearest within reach, or the one already held unless the gaze is on another. */
export class Press extends Hold {
  /** cm: pixels in one. */
  constructor(cm) { super(); this.cm = cm; }

  /** p: gaze on the screen, or null. boxes: every button.
   *  Returns null without a gaze, or { box, point, pressed }: the button and cursor as drawn, and the element to press. */
  look(t, p, boxes) {
    if (!p) return this.next(undefined, t), null;
    const reach = 1.5 * this.cm, held = boxes.find((b) => b.el === this.target);
    let [point, box] = snap(p, boxes, reach);
    if (held && box !== held && !(box && gap(p, box) === 0)) {
      const keep = snap(p, [held], 1.6 * reach);
      if (keep[1]) [point, box] = keep;
    }
    return { box, point, pressed: this.next(box?.el ?? null, t) };
  }
}
