// The minigame: your gaze is a flashlight. Hold it on a moth to catch it, and don't stare at the owl.
const TIME = 45, HOLD = .8, STARE = 1.1, MOTHS = 4; // s, s, s, how many fly at once

const rand = (a, b) => a + Math.random() * (b - a);

export class Moths {
  /** beam: radius of the light in pixels, at least as wide as the visitor's measured error. */
  constructor(width, height, beam, cm) {
    Object.assign(this, { width, height, beam, cm, left: TIME, caught: 0, hoots: 0, flash: [], light: [width / 2, height / 2] });
    this.moths = Array.from({ length: MOTHS }, () => this.place({ kind: "moth" }));
    this.owl = this.place({ kind: "owl" });
  }

  get over() { return this.left <= 0; }

  place(thing) {
    const m = this.beam * .7, top = 70; // clear of the buttons along the top
    let spot = [this.width / 2, this.height / 2];
    for (let i = 0; i < 30; i++) {
      spot = [rand(m, this.width - m), rand(top + m, this.height - m)];
      const others = [...(this.moths ?? []), this.owl].filter((o) => o && o !== thing).map((o) => [o.x, o.y]);
      if ([this.light, ...others].every((p) => Math.hypot(p[0] - spot[0], p[1] - spot[1]) > this.beam * 1.6)) break;
    }
    return Object.assign(thing, { x: spot[0], y: spot[1], held: 0, turn: rand(0, 6), born: this.left });
  }

  /** p: gaze in pixels, or null while the eyes are shut or out of sight. Returns "catch", "hoot" or null. */
  step(dt, p) {
    this.left -= dt;
    if (p) this.light = p;
    let happened = null;
    for (const m of [...this.moths, this.owl]) {
      const lit = p && Math.hypot(m.x - p[0], m.y - p[1]) < this.beam;
      m.held = lit ? m.held + dt : Math.max(0, m.held - dt); // a short slip of the gaze is forgiven
      if (m.kind === "moth") {
        m.turn += rand(-3, 3) * dt;
        const speed = this.cm * (lit ? .3 : .9) * dt; // the light calms them
        m.x += Math.cos(m.turn) * speed;
        m.y += Math.sin(m.turn) * speed;
        if (m.x < 40 || m.x > this.width - 40 || m.y < 80 || m.y > this.height - 40) m.turn += 2.5 * dt + .3;
        m.x = Math.min(Math.max(m.x, 40), this.width - 40);
        m.y = Math.min(Math.max(m.y, 80), this.height - 40);
      }
      if (m.held < (m.kind === "moth" ? HOLD : STARE)) continue;
      this.flash.push({ x: m.x, y: m.y, text: m.kind === "moth" ? "+1" : "Hoo! The moths scatter", at: this.left });
      if (m.kind === "moth") {
        this.caught++;
        happened = "catch";
        this.place(m);
      } else {
        this.hoots++;
        happened = "hoot";
        [...this.moths, m].forEach((other) => this.place(other));
        break;
      }
    }
    this.flash = this.flash.filter((f) => f.at - this.left < 1.2);
    return happened;
  }

  draw(c, font) {
    const { width: w, height: h, beam, light } = this;
    c.fillStyle = "#0d0a1a";
    c.fillRect(0, 0, w, h);
    c.save();
    c.beginPath();
    c.arc(...light, beam, 0, 7);
    c.fillStyle = "#4b3d74";
    c.fill();
    c.clip();
    c.fillStyle = "#3a2e5e"; // tree trunks and leaves, seen only in the light
    for (let i = 0; i < 7; i++) c.fillRect((i + .3) * w / 7, 0, w / 34, h);
    c.fillStyle = "#2c5f5a";
    for (let i = 0; i < 40; i++) {
      c.beginPath();
      c.ellipse((i * 137.5) % w, (i * 91.7 + 40) % h, this.cm * .55, this.cm * .2, i, 0, 7);
      c.fill();
    }
    c.restore();
    for (const m of [...this.moths, this.owl]) {
      const lit = Math.hypot(m.x - light[0], m.y - light[1]) < beam;
      c.save();
      c.translate(m.x, m.y);
      (m.kind === "moth" ? this.moth : this.bird).call(this, c, m, lit);
      if (m.held > .05) {
        c.beginPath();
        c.arc(0, 0, this.cm * 1.05, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * m.held / (m.kind === "moth" ? HOLD : STARE));
        c.strokeStyle = m.kind === "moth" ? "#ffd66b" : "#ff8a66";
        c.lineWidth = 6;
        c.stroke();
      }
      c.restore();
    }
    c.textAlign = "center";
    c.fillStyle = "#fff";
    c.font = `700 22px ${font}`;
    for (const f of this.flash) c.fillText(f.text, Math.min(Math.max(f.x, 130), w - 130), f.y - 60 * (f.at - this.left));
  }

  moth(c, m, lit) {
    const s = this.cm * .62, flap = .55 + .45 * Math.abs(Math.sin(this.left * (lit ? 5 : 13) + m.turn));
    c.fillStyle = lit ? "#ffe9b0" : "#8f83ad";
    for (const side of [-1, 1]) {
      c.beginPath();
      c.ellipse(side * s * .55 * flap, -s * .25, s * .62 * flap, s * .5, side * .5, 0, 7);
      c.ellipse(side * s * .4 * flap, s * .4, s * .42 * flap, s * .36, -side * .4, 0, 7);
      c.fill();
    }
    c.fillStyle = lit ? "#4b3421" : "#3a3157";
    c.beginPath();
    c.ellipse(0, 0, s * .13, s * .55, 0, 0, 7);
    c.fill();
  }

  bird(c, m, lit) {
    const s = this.cm * .8;
    if (lit) {
      c.fillStyle = "#7a5638";
      c.beginPath();
      c.ellipse(0, s * .25, s * .8, s, 0, 0, 7);
      c.fill();
    }
    for (const side of [-1, 1]) { // in the dark only its eyes show
      c.fillStyle = "#ff8a66";
      c.beginPath();
      c.arc(side * s * .33, -s * .15, s * .28, 0, 7);
      c.fill();
      c.fillStyle = "#17122b";
      c.beginPath();
      c.arc(side * s * .33, -s * .15, s * .13, 0, 7);
      c.fill();
    }
  }
}
