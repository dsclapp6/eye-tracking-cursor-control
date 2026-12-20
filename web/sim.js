// Pretend eyes, for visitors without a camera: the true gaze is known, and webcam-like error is added to it.
// Everything after this (steadying, blinks, close-up) is the same code that handles real eyes.

/** Stands in for a calibration: the measurements already are centimeters. */
export const pretend = { noise: .55, ear: .3, point: (o) => [o.ox, o.oy] };

const bell = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

export class PretendEyes {
  constructor() {
    [this.look, this.eye, this.drift, this.shut] = [[0, 0], null, [0, 0], false];
    this.phase = [Math.random() * 6, Math.random() * 6];
  }

  /** look is the true target in cm. Returns one measurement, as if from a camera picture. */
  next() {
    this.eye = this.eye ? this.eye.map((v, i) => v + .5 * (this.look[i] - v)) : [...this.look]; // there in about 0.2 s
    this.drift = this.drift.map((v) => .95 * v + .12 * bell());
    const [x, y] = this.eye; // the steady part of the error changes slowly over the screen, as real ones do
    const bent = [1.1 * Math.sin(x / 6 + y / 7 + this.phase[0]), 1.4 * Math.sin(x / 7 - y / 6 + this.phase[1])];
    return { d: 55, ear: this.shut ? .03 : .3, ox: x + bent[0] + this.drift[0] + .5 * bell(),
      oy: y + bent[1] + this.drift[1] + .5 * bell() - (this.shut ? 3 : 0) };
  }
}

/** Plays through a list of buttons the way a person would: look, blink, find it in the close-up, blink again. */
export class Visitor {
  constructor(steps) { [this.steps, this.step, this.since, this.spot] = [steps, 0, 0, [0, 0]]; }
  get goal() { return this.steps[this.step % this.steps.length]; }

  /** at: where the goal now appears on the stage, in pixels. Returns [where to look, eyes shut?]. */
  act(at, width, height, t) {
    if (Math.hypot(at[0] - this.spot[0], at[1] - this.spot[1]) > 60) this.since = t; // a new picture
    this.spot = at;
    const seen = at[0] >= 0 && at[0] < width && at[1] >= 0 && at[1] < height, waited = t - this.since;
    const start = seen ? 1.1 : 4; // when it stays out of sight, a longer blink gives up on this close-up
    return [[Math.min(Math.max(at[0], 0), width), Math.min(Math.max(at[1], 0), height)],
      waited > start && (waited - start) % 3.7 < (seen ? .45 : 1.4)];
  }
}
