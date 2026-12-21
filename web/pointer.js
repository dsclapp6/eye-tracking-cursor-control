// Turn jittery gaze points into a steady pointer, deliberate blinks, dwells, and two-step clicks.
// The same rules as eye_cursor/tracking.py and picker.py; tests/web_parity.py compares them.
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

/** Calibration, steadying and click detection, with one rule for blinks and for a lost face. */
export class Tracker {
  constructor(calibration) {
    this.calibration = calibration;
    this.steady = new Fixation(calibration.noise);
    this.blink = new Blink(calibration.ear);
    this.dwell = new Dwell(Math.max(1.6, 3 * calibration.noise));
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
    const raw = this.calibration.point(o), point = this.steady.next(raw, t);
    this.history = [...this.history, [t, point]].slice(-30);
    return { raw, point, blink: false, dwell: this.dwell.next(point, t), cancel: false };
  }
}

/** Pull a point onto the nearest { x, y, w, h } box within reach -> [point, box or null]. */
export function snap(p, boxes, reach) {
  let best = null, bestGap = reach, bestSize = Infinity;
  for (const box of boxes) {
    const { x, y, w, h } = box;
    const gap = Math.hypot(Math.max(x - p[0], 0, p[0] - x - w), Math.max(y - p[1], 0, p[1] - y - h));
    if (gap < bestGap || (gap === bestGap && w * h < bestSize)) [best, bestGap, bestSize] = [box, gap, w * h];
  }
  if (!best) return [p, null];
  const { x, y, w, h } = best;
  return [[clip(p[0], x + w / 4, x + 3 * w / 4), clip(p[1], y + h / 4, y + 3 * h / 4)], best];
}

/** Click in two steps: the first signal magnifies the area around the gaze, the second picks inside it. */
export class Picker {
  constructor(width, height, zoom, reach) {
    Object.assign(this, { width, height, zoom, reach, region: null, boxes: [] });
  }

  get open() { return this.region !== null; }
  close() { this.region = this.box = null; }

  /** p: gaze or null. boxes: everything clickable. Returns { point, box } to click, or null. */
  next(t, p, trigger, cancel, boxes) {
    const { width: W, height: H, zoom } = this, w = W / zoom, h = H / zoom;
    if (!this.open) {
      if (!trigger || !p) return null;
      this.region = [clip(p[0] - w / 2, 0, W - w), clip(p[1] - h / 2, 0, H - h)];
      [this.since, this.last, this.aim, this.box] = [t, t, p, null];
      return null;
    }
    if (cancel || t - this.since > 8) return this.close(), null;
    if (!p) return null;
    // looking near an edge slides the view that way
    const push = (v) => clip((v - .8) / .2, 0, 1) - clip((.2 - v) / .2, 0, 1), dt = Math.min(t - this.last, .1);
    this.last = t;
    const [ox, oy] = this.region;
    const x = clip(ox + push(p[0] / W) * .6 * dt * w, 0, W - w), y = clip(oy + push(p[1] / H) * .6 * dt * h, 0, H - h);
    if (x !== ox || y !== oy) [this.since, this.region] = [t, [x, y]];
    const seen = boxes.filter((b) => b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y);
    [this.aim, this.box] = snap([x + p[0] / zoom, y + p[1] / zoom], seen, this.reach);
    if (!trigger) return null;
    const hit = { point: this.aim, box: this.box };
    this.close();
    return hit;
  }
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

/** Press by looking, with a close-up when it is unclear which of two neighbours the gaze is on. */
export class Press extends Hold {
  /** picker: the close-up it opens. cm: pixels in one. */
  constructor(picker, cm) { super(); Object.assign(this, { picker, cm, rested: -Infinity }); }

  /** p: gaze on the screen, or null. boxes: every button. closeUp: whether one may open.
   *  Returns null without a gaze, or { box, point, pressed }: the button and cursor as drawn, and the element to press. */
  look(t, p, boxes, closeUp) {
    const { picker, cm } = this;
    if (!p) return this.next(undefined, t), null;
    if (picker.open) {
      picker.next(t, p, false, false, boxes);
      if (!picker.open) return this.rest(t), { box: null, point: p, pressed: null }; // nothing chosen in time
      const [x, y] = picker.region, z = picker.zoom, { box, aim } = picker;
      this.seconds = .7;
      const pressed = this.next(box?.el ?? null, t);
      if (pressed) { picker.close(); this.rest(t); }
      return { pressed, point: [(aim[0] - x) * z, (aim[1] - y) * z],
        box: box && { el: box.el, x: (box.x - x) * z, y: (box.y - y) * z, w: box.w * z, h: box.h * z } };
    }
    const reach = 1.5 * cm, held = boxes.find((b) => b.el === this.target);
    const gap = (b) => Math.hypot(Math.max(b.x - p[0], 0, p[0] - b.x - b.w), Math.max(b.y - p[1], 0, p[1] - b.y - b.h));
    let [point, box] = snap(p, boxes, reach);
    if (held && box !== held && !(box && gap(box) === 0)) { // keep to the held button, unless the gaze is on another
      const keep = snap(p, [held], 1.6 * reach);
      if (keep[1]) [point, box] = keep;
    }
    if (t < this.rested) return { box: null, point: p, pressed: null };
    if (box?.el !== this.target) this.unsure = false;
    if (box && this.held > .3) this.unsure ||= Math.min(...boxes.filter((b) => b !== box).map(gap)) - gap(box) < .6 * cm;
    this.seconds = 1;
    const pressed = this.next(box?.el ?? null, t);
    if (closeUp && this.unsure && !pressed && this.held >= .5 && box?.el === this.target && !this.fired) {
      picker.next(t, p, true, false, boxes);
      this.reset();
      return { box: null, point: p, pressed: null };
    }
    return { box, point, pressed };
  }

  /** The picture just changed back: give the eyes time to leave, so they don't press what is now under them. */
  rest(t) { this.reset(); this.rested = t + .5; }
}
