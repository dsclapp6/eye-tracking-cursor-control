// Turn jittery gaze points into a steady pointer, deliberate blinks and presses.
// The steadying follows eye_cursor/tracking.py, and tests/web_parity.py compares them. The blinks are the website's own.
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

const SHUT = .45, OPEN = .3, CLOSING = .22; // how shut the lids are, from 0 (as usual) to about 1
const LONG = .6; // s; ordinary blinks are far shorter

/** How shut are the eyes? Two measures together, each against what is usual for this person: the gap between the lids,
 *  and how sure MediaPipe is of a blink. In real blinks the gap alone fell to a tenth for some and a half for others. */
export class Lids {
  constructor(ear, lids = 0) {
    this.usual = new Array(30).fill([ear, lids]); // kept when the face is lost, so narrow eyes are never locked out
    this.reset();
  }

  /** since: when the eyes shut. closing: when the lids began to come down. half: since when they are half lowered. */
  reset() { this.since = this.closing = this.half = null; }

  next({ ear, lids }, t) {
    const [gap, sure] = median2(this.usual), narrow = 1 - ear / gap;
    const shut = lids === undefined ? narrow : (narrow + (lids - sure) / Math.max(.75 - sure, .2)) / 2;
    this.closing = shut > CLOSING ? this.closing ?? t : null;
    if (shut > SHUT) this.half = null;
    else if (shut > OPEN) this.half ??= t;
    // Lids half lowered for 2 s, or shut for 5, are how the person looks now.
    if (this.since !== null && (t - this.since > 5 || (this.half !== null && t - this.half > 2))) this.usual = new Array(30).fill([ear, lids ?? 0]);
    else if (shut > SHUT || (this.since !== null && shut > OPEN)) return void (this.since ??= t);
    this.since = this.half = null;
    this.usual = [...this.usual, [ear, lids ?? 0]].slice(-150);
  }
}

export const JOLT = 8; // cm/s: faster than a head sways, so the laptop was bumped

/** Calibration, steadying and blinks, with one rule for shut eyes and for a lost face. */
export class Tracker {
  constructor(calibration) {
    this.calibration = calibration;
    this.steady = new Fixation(calibration.noise);
    this.lids = new Lids(calibration.ear, calibration.lids);
    [this.at, this.calm] = [null, 0];
    this.reset();
  }

  reset() { this.lids.reset(); this.restart(); }

  restart() {
    this.steady.reset();
    [this.history, this.anchor, this.pressed, this.reopened] = [[], null, false, -Infinity];
  }

  /** Eye measurements or null -> { raw, point, blink }, or null without a trustworthy gaze. blink: the eyes have just been
   *  shut for long enough to mean it, and point is where they looked before. It comes while they are still shut. */
  next(o, t) {
    if (!o) return this.reset(), null;
    const moved = this.at && far([o.ex, o.ey], this.at) / Math.max(t - this.at[2], .01), were = this.lids.since !== null;
    this.at = [o.ex, o.ey, t];
    if (moved > JOLT) this.calm = t + .2;
    this.lids.next(o, t);
    const { since, closing } = this.lids;
    if (since !== null) {
      if (!were) {
        const before = this.history.filter(([s]) => s <= (closing ?? t) - .05).slice(-10).map(([, p]) => p);
        [this.anchor, this.pressed] = [before.length ? median2(before) : null, false];
      }
      if (this.pressed || !this.anchor || t - since < LONG) return null;
      this.pressed = true;
      return { raw: this.anchor, point: this.anchor, blink: true };
    }
    if (were) {
      this.restart();
      this.reopened = t;
    }
    // Lids on their way down or up drag the iris along, so the cursor waits. Someone looking down keeps them low for longer.
    if (t < this.calm || t - this.reopened < .15 || (closing !== null && t - closing < .3)) return null;
    const raw = this.calibration.point(o);
    if (!raw) return null;
    const point = this.steady.next(raw, t);
    this.history = [...this.history, [t, point]].slice(-30);
    return { raw, point, blink: false };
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
