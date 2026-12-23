// The minigame: your gaze is a light. Hold it on a moth to catch it, and leave the owl alone.
const NIGHT = "#0d1117", ACCENT = "#86b9f7", PALE = "#e6eaee", GREY = "#a3abb3"; // as the page's dark colors

const ease = (v) => { const p = Math.min(Math.max(v, 0), 1); return p * p * (3 - 2 * p); };

/** Repeatable random numbers, so that a drawing looks the same every time. */
function dice(seed) {
  let s = seed * 7919 + 1;
  return (a = 0, b = 1) => { s = (s * 16807) % 2147483647; return a + s / 2147483647 * (b - a); };
}

function sheet(width, height) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
  return canvas;
}

const TIME = 45, HOLD = .8, STARE = 1.1, MOTHS = 4; // s, s, s, how many fly at once

const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- drawings

const wings = new Map();
const spot = (c, x, y, r, fill) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); };

/** One right-hand pair of wings, 1 x 2 units, different for every kind (0 to 11). */
function wing(kind) {
  if (wings.has(kind)) return wings.get(kind);
  const canvas = sheet(300, 560), c = canvas.getContext("2d"), any = dice(kind + 3), long = kind % 3 === 0;
  c.scale(260, 260);
  c.translate(.02, 1.05);
  const tip = any(-.92, -.5), low = any(.5, .8), tone = kind % 4 === 1 ? "#6d7783" : kind % 4 === 3 ? "#98a2ae" : "#cbd3db";
  const back = new Path2D(`M0 .02C.3-.05 .62 .02 .74 .22C.84 .42 .7 ${low} ${long ? `.52 ${low}C.44 .8 .5 .95 .46 1.04C.38 1 .34 .86 .3 .7` : `.4 ${low}`}C.18 ${low - .04} .06 .4 0 .2Z`);
  const front = new Path2D(`M0-.2C.22-.55 .66 ${tip - .12} 1.02 ${tip}C1.1 ${tip + .22} .96-.3 .8-.02C.6 .12 .24 .1 0 .06Z`);
  const bands = [any(.3, .42), any(.56, .66), any(.84, .92)], wave = any(9, 17), bold = any(.02, .05);
  for (const [shape, from, span, mark] of [[back, [0, .05], [-.25, 1.75], [.46, .34, kind % 4 === 2 ? 0 : any(.1, .16)]], [front, [0, -.12], [-1.25, .35], [.68, tip * .52, kind % 5 === 1 ? 0 : any(.08, .155)]]]) {
    c.save();
    c.clip(shape);
    c.fillStyle = "#12171e";
    c.fillRect(-1, -2, 3, 4);
    c.fillStyle = tone;
    for (let i = 0; i < 46; i++) { // scales, as lines running out from the body
      const a = span[0] + (span[1] - span[0]) * i / 45, line = [];
      for (let r = .02; r < 1.45; r += .03) {
        const at = r + .018 * Math.sin(a * wave);
        let w = .5 + .45 * Math.min(1, r * 1.4);
        for (const b of bands) w -= .75 * Math.exp(-(((at - b) / bold) ** 2));
        line.push([from[0] + r * Math.cos(a), from[1] + r * Math.sin(a), Math.max(.07, w) * r * (span[1] - span[0]) / 45 * .9]);
      }
      c.beginPath();
      line.forEach(([x, y, w]) => c.lineTo(x + w / 2 * Math.sin(a), y - w / 2 * Math.cos(a)));
      line.reverse().forEach(([x, y, w]) => c.lineTo(x - w / 2 * Math.sin(a), y + w / 2 * Math.cos(a)));
      c.fill();
    }
    const [x, y, r] = mark;
    spot(c, x, y, r * 1.3, "#12171e");
    spot(c, x, y, r * 1.12, PALE);
    spot(c, x, y, r, ACCENT);
    spot(c, x, y, r * .52, "#070b10");
    spot(c, x - r * .22, y - r * .24, r * .16, PALE);
    c.restore();
    [c.strokeStyle, c.lineWidth] = ["#dfe5eb", .014];
    c.stroke(shape);
  }
  wings.set(kind, canvas);
  return canvas;
}

/** size: from the body to a wing tip. flap: 1 wings open, 0 folded. */
export function drawMoth(c, kind, size, flap = 1) {
  const s = size / 1.04, picture = wing(kind);
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side * s * flap, s);
    c.drawImage(picture, -.02, -1.05, 300 / 260, 560 / 260);
    c.restore();
  }
  c.save();
  c.scale(s, s);
  c.lineCap = "round";
  for (const side of [-1, 1]) { // feathered antennae
    c.beginPath();
    c.moveTo(side * .03, -.26);
    c.quadraticCurveTo(side * .1, -.5, side * .3, -.6);
    for (let i = 1; i < 9; i++) {
      const p = i / 9, x = side * ((1 - p) ** 2 * .03 + 2 * p * (1 - p) * .1 + p * p * .3), y = -((1 - p) ** 2 * .26 + 2 * p * (1 - p) * .5 + p * p * .6);
      c.moveTo(x - side * .05, y - .045);
      c.lineTo(x, y);
      c.lineTo(x + side * .045, y + .055);
    }
    [c.strokeStyle, c.lineWidth] = ["#dfe5eb", .014];
    c.stroke();
  }
  c.beginPath();
  c.ellipse(0, .2, .075, .34, 0, 0, 7);
  c.ellipse(0, -.1, .115, .19, 0, 0, 7);
  c.fillStyle = "#191f27";
  c.fill();
  c.beginPath();
  for (let i = 0; i < 9; i++) {
    const y = -.2 + i * .078, w = i < 4 ? .1 : .072 * (1 - ((i - 4) / 8) ** 2);
    c.moveTo(-w, y - .02);
    c.quadraticCurveTo(0, y + .05, w, y - .02);
  }
  [c.strokeStyle, c.lineWidth] = ["#c2cad2", .026];
  c.stroke();
  c.restore();
}

let feathers = null;
function drawOwl(c, size, lit, look, wide) {
  if (!feathers) {
    feathers = sheet(400, 520);
    const p = feathers.getContext("2d"), any = dice(9);
    p.scale(180, 180);
    p.translate(400 / 360, 1.15);
    const body = new Path2D("M0-.78C.2-.78 .42-.86 .66-1.08C.64-.86 .74-.7 .78-.45C.98 .2 .84 1.2 .42 1.62H-.42C-.84 1.2-.98 .2-.78-.45C-.74-.7-.64-.86-.66-1.08C-.42-.86-.2-.78 0-.78Z");
    p.clip(body);
    p.fillStyle = "#141a21";
    p.fillRect(-2, -2, 4, 4);
    [p.strokeStyle, p.lineCap] = [GREY, "round"];
    for (let row = 0; row < 15; row++) for (let i = -6; i <= 6; i++) { // breast feathers
      const x = (i + row % 2 / 2) * .17, y = .12 + row * .105;
      p.lineWidth = .018 + .022 * Math.max(0, 1 - Math.abs(x) * 1.2);
      p.beginPath();
      p.arc(x, y, .085, .1, Math.PI - .1);
      p.stroke();
      p.beginPath();
      p.moveTo(x, y + .01);
      p.lineTo(x, y + .06);
      p.stroke();
    }
    for (let i = 0; i < 60; i++) { // crown
      p.beginPath();
      const x = any(-.75, .75);
      p.moveTo(x * .55, any(-.75, -.5));
      p.lineTo(x, any(-1.15, -.8));
      p.lineWidth = any(.01, .022);
      p.stroke();
    }
    for (const side of [-1, 1]) { // the round face
      spot(p, side * .35, -.28, .44, "#0e1319");
      for (let i = 0; i < 70; i++) {
        const a = i * Math.PI / 35;
        p.beginPath();
        p.moveTo(side * .35 + .25 * Math.cos(a), -.28 + .25 * Math.sin(a));
        p.lineTo(side * .35 + .42 * Math.cos(a + .08), -.28 + .42 * Math.sin(a + .08));
        p.lineWidth = any(.008, .02);
        p.stroke();
      }
    }
    p.fillStyle = PALE;
    p.fill(new Path2D("M0-.22C.1-.16 .09 .04 0 .14C-.09 .04-.1-.16 0-.22Z"));
  }
  const s = size;
  c.save();
  c.scale(s, s);
  if (lit) c.drawImage(feathers, -400 / 360, -1.15, 400 / 180, 520 / 180);
  for (const side of [-1, 1]) { // in the dark only its eyes show
    const x = side * .35, r = .2 + .06 * wide;
    spot(c, x, -.28, r, lit ? PALE : "#8d97a1");
    spot(c, x + look[0] * (r - .12), -.28 + look[1] * (r - .12), .11 + .04 * (1 - wide), "#05070a");
    if (lit) spot(c, x + look[0] * (r - .12) - .035, -.32 + look[1] * (r - .12), .025, PALE);
  }
  c.restore();
}

/** A wood at night, drawn in lines, like the moths. */
function wood(w, h) {
  const canvas = sheet(w, h), c = canvas.getContext("2d"), any = dice(21), many = Math.max(3, Math.round(w / 210));
  c.fillStyle = "#838e9a";
  for (const [depth, count] of [[.45, many + 2], [1, many]]) for (let i = 0; i < count; i++) {
    const middle = w * (i + any(.2, .8)) / count, half = depth * any(34, 62), lean = any(-.05, .05), phase = any(0, 6), knot = any(.2, .8) * h;
    const x = (u, y) => { // u: -1 to 1 across the trunk
      const near = Math.exp(-(((y - knot) / (half * 1.1)) ** 2)), flare = 1 + .55 * Math.exp((y - h) / 70);
      return middle + lean * (y - h / 2) + 5 * Math.sin(y / 90 + phase) + half * flare * (u + .2 * near * Math.sign(u || 1) * (1 - u * u));
    };
    c.save();
    c.beginPath();
    for (let y = -10; y <= h + 10; y += 20) c.lineTo(x(-1, y), y);
    for (let y = h + 10; y >= -10; y -= 20) c.lineTo(x(1, y), y);
    c.globalCompositeOperation = "destination-out";
    c.fill();
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = .35 + .65 * depth;
    const lines = Math.round(half / 2.6);
    for (let k = 0; k <= lines; k++) {
      const u = Math.sin((k / lines - .5) * Math.PI), light = .12 + .8 * Math.max(0, Math.cos((u + .45) * 1.35));
      c.beginPath();
      for (const side of [-1, 1]) for (let j = 0; j <= h / 14 + 1; j++) {
        const y = (side < 0 ? j : Math.ceil(h / 14) + 1 - j) * 14, t = light * half / lines * (1.5 + .5 * Math.sin(y / 23 + k * 1.7 + phase)) * Math.sqrt(1 - u * u * .85);
        c.lineTo(x(u, y) + side * t / 2, y);
      }
      c.fill();
    }
    c.restore();
  }
  return canvas;
}

// -------------------------------------------------------------------- game

export class Moths {
  /** beam: radius of the light in pixels, at least as wide as the visitor's measured error. free: no clock. */
  constructor(width, height, beam, cm, free = false) {
    Object.assign(this, { width, height, beam, cm, free, left: free ? 1e6 : TIME, caught: [], hoots: 0, flying: [], light: [width / 2, height / 2] });
    this.top = free ? 60 : width < 760 ? 210 : 150; // clear of the buttons along the top
    this.wood = wood(width, height);
    this.moths = Array.from({ length: MOTHS }, () => this.place({ kind: "moth" }));
    this.owl = this.place({ kind: "owl" });
  }

  get over() { return this.left <= 0; }

  place(thing) {
    const m = this.beam * .7;
    let spot = [this.width / 2, this.height / 2];
    for (let i = 0; i < 30; i++) {
      spot = [rand(m, this.width - m), rand(this.top, this.height - 110)];
      const others = [...(this.moths ?? []), this.owl].filter((o) => o && o !== thing).map((o) => [o.x, o.y]);
      if ([this.light, ...others].every((p) => Math.hypot(p[0] - spot[0], p[1] - spot[1]) > this.beam * 1.6)) break;
    }
    return Object.assign(thing, { x: spot[0], y: spot[1], held: 0, turn: rand(0, 6), look: Math.floor(rand(0, 12)), born: this.left });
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
        if (m.x < 40 || m.x > this.width - 40 || m.y < this.top || m.y > this.height - 110) m.turn += 2.5 * dt + .3;
        m.x = Math.min(Math.max(m.x, 40), this.width - 40);
        m.y = Math.min(Math.max(m.y, this.top), this.height - 110);
      }
      if (m.held < (m.kind === "moth" ? HOLD : STARE)) continue;
      if (m.kind === "moth") {
        this.caught.push(m.look);
        this.flying.push({ ...m, from: this.left });
        happened = "catch";
        this.place(m);
      } else {
        this.hoots++;
        happened = "hoot";
        [...this.moths, m].forEach((other) => this.place(other));
        break;
      }
    }
    this.flying = this.flying.filter((f) => f.from - this.left < .8);
    return happened;
  }

  /** shut: the visitor's eyes are closed. */
  draw(c, shut = false) {
    const { width: w, height: h, beam, light } = this, size = Math.min(Math.max(beam * .62, 46), 96), eyes = this.owl;
    this.lid = (this.lid ?? 0) + ((shut ? 1 : 0) - (this.lid ?? 0)) * .4;
    c.fillStyle = NIGHT;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = .13;
    c.drawImage(this.wood, 0, 0, w, h);
    c.globalAlpha = 1;
    c.save();
    c.beginPath();
    c.ellipse(...light, beam, beam * (1 - .9 * this.lid), 0, 0, 7);
    c.clip();
    c.fillStyle = "#1a222c";
    c.fillRect(0, 0, w, h);
    c.drawImage(this.wood, 0, 0, w, h);
    c.restore();
    const gap = [light[0] - eyes.x, light[1] - eyes.y], far = Math.hypot(...gap) || 1;
    for (const m of [this.owl, ...this.moths]) {
      const near = beam + size * .3 - Math.hypot(m.x - light[0], m.y - light[1]), lit = near > 0 && !shut, whole = ease((m.born - this.left) / .5);
      c.save();
      c.translate(m.x, m.y);
      if (m.kind === "owl") drawOwl(c, size * .95 * whole, lit, gap.map((v) => v / far), Math.min(1, m.held / STARE));
      else {
        c.rotate(.5 * Math.sin(m.turn));
        c.globalAlpha = lit ? 1 : .4;
        drawMoth(c, m.look, size * whole, .68 + .32 * Math.sin(this.left * (lit ? 6 : 17) + m.look));
        c.globalAlpha = 1;
      }
      if (m.held > .05) {
        c.rotate(m.kind === "owl" ? 0 : -.5 * Math.sin(m.turn));
        c.beginPath();
        c.arc(0, 0, size * 1.2, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * m.held / (m.kind === "moth" ? HOLD : STARE));
        [c.strokeStyle, c.lineWidth] = [PALE, 5];
        c.stroke();
      }
      c.restore();
    }
    c.beginPath();
    c.ellipse(...light, beam, beam * (1 - .9 * this.lid), 0, 0, 7);
    [c.strokeStyle, c.lineWidth] = [ACCENT, 3];
    c.stroke();
    const base = h - 34, big = w < 600 ? 60 : 84;
    for (const f of this.flying) { // a caught moth flies to the count
      const p = ease((f.from - this.left) / .8);
      c.save();
      c.translate(f.x + (60 - f.x) * p, f.y + (base - 30 - f.y) * p - 90 * Math.sin(p * Math.PI));
      drawMoth(c, f.look, size * (1 - .75 * p), .6 + .4 * Math.sin(this.left * 25));
      c.restore();
    }
    c.fillStyle = PALE;
    c.font = `750 ${big}px Mona, sans-serif`;
    c.textAlign = "left";
    c.fillText(this.caught.length, 28, base);
    if (this.free) return;
    c.textAlign = "right";
    c.fillStyle = GREY;
    c.fillText(Math.max(0, Math.ceil(this.left)), w - 28, base);
  }
}

/** Everything caught, pinned in rows. grown: 0 to 1. */
export function drawCollection(c, w, h, caught, grown) {
  c.clearRect(0, 0, w, h);
  const n = caught.length;
  let size = 0, across = 1;
  for (let k = 1; k <= n; k++) { // the number of columns that lets them be largest
    const s = Math.min(w / k / 2.3, h / Math.ceil(n / k) / 2.2, 110);
    if (s > size) [size, across] = [s, k];
  }
  const rows = Math.ceil(n / across);
  caught.forEach((kind, i) => {
    const row = Math.floor(i / across), p = ease(grown * (1 + n * .12) * 1.6 - i * .12);
    c.save();
    c.translate(size * 1.15 + i % across * size * 2.3, h / 2 + (row - (rows - 1) / 2) * size * 2.2);
    drawMoth(c, kind, size * p, p);
    c.restore();
  });
}
