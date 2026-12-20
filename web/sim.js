// Pretend eyes, for visitors without a camera: the true gaze is known, and webcam-like error is added to it.
// Everything after this (steadying, blinks, close-up) is the same code that handles real eyes.

/** Stands in for a calibration: the measurements already are centimeters. */
export const pretend = { noise: .55, ear: .3, point: (o) => [o.ox, o.oy] };

export const bell = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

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
