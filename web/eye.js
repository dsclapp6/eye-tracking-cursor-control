// The big eye, drawn the way a banknote is engraved: only lines, thick where light falls and thin in shadow.
export const NIGHT = "#0c1110", GREEN = "#3fb68b", PALE = "#e6ece9", GREY = "#a3b0ab";

const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
export const ease = (v) => { const p = clip(v, 0, 1); return p * p * (3 - 2 * p); };
const bump = (v, at, wide) => Math.exp(-(((v - at) / wide) ** 2));

/** Repeatable random numbers, so that a drawing looks the same every time. */
export function dice(seed) {
  let s = seed * 7919 + 1;
  return (a = 0, b = 1) => { s = (s * 16807) % 2147483647; return a + s / 2147483647 * (b - a); };
}

/** A filled line through points [x, y, width]. */
export function ribbon(c, points) {
  c.moveTo(points[0][0], points[0][1]);
  for (const [x, y, w] of points) c.lineTo(x, y - w / 2);
  for (let i = points.length - 1; i >= 0; i--) c.lineTo(points[i][0], points[i][1] + points[i][2] / 2);
}

export function sheet(width, height) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
  return canvas;
}

// ------------------------------------------------------------------- iris

const TONES = { green: ["#0a2c22", "#15543f", "#25805f", "#3fb68b", "#7fdcb8", "#c4f3de"],
  grey: ["#171d1b", "#2b3431", "#4a5652", "#74817c", "#9faca7", "#cfd8d4"] };
const irises = new Map();

/** A round picture of an iris. hole: the part left open in the middle. */
function iris(radius, hole, tone) {
  const size = Math.min(1024, 2 ** Math.ceil(Math.log2(radius * 2))), key = `${size} ${hole} ${tone}`;
  if (irises.has(key)) return irises.get(key);
  const canvas = sheet(size, size), c = canvas.getContext("2d"), any = dice(5), t = TONES[tone], k = 1 - hole;
  c.scale(size / 2, size / 2);
  c.translate(1, 1);
  c.beginPath();
  c.arc(0, 0, .985, 0, 7);
  c.fillStyle = t[0];
  c.fill();
  c.lineCap = "round";
  const fiber = (a, from, to, wander, width, color, alpha) => {
    c.beginPath();
    for (let i = 0, b = a; i <= 6; i++, b += k * any(-wander, wander)) {
      const r = hole + k * (from + (to - from) * i / 6);
      c.lineTo(r * Math.cos(b), r * Math.sin(b));
    }
    [c.lineWidth, c.strokeStyle, c.globalAlpha] = [width, color, alpha];
    c.stroke();
  };
  for (let i = 0; i < 620; i++) fiber(any(0, 6.3), any(0, .3), any(.6, .97), .012, any(.004, .012), t[1 + Math.floor(any(0, 3))], .75);
  for (let i = 0; i < 260; i++) fiber(any(0, 6.3), any(.18, .34), any(.5, .95), .02, any(.003, .008), t[3 + Math.floor(any(0, 2))], .8);
  for (let i = 0; i < 190; i++) fiber(any(0, 6.3), 0, any(.18, .34), .02, any(.005, .011), t[2 + Math.floor(any(0, 3))], .9);
  c.globalAlpha = 1;
  for (let i = 0; i < 34; i++) { // gaps between the fibers
    const a = any(0, 6.3), r = hole + k * any(.34, .72), long = k * any(.04, .11);
    c.beginPath();
    c.ellipse(r * Math.cos(a), r * Math.sin(a), long, long * any(.2, .36), a, 0, 7);
    c.fillStyle = t[0];
    c.fill();
    [c.lineWidth, c.strokeStyle] = [.005, t[4]];
    c.stroke();
  }
  c.beginPath(); // the frill around the middle
  for (let i = 0; i <= 240; i++) {
    const a = i * Math.PI / 120, r = hole + k * (.29 + .035 * Math.sin(a * 23) + .025 * Math.sin(a * 41 + 1));
    c.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  [c.lineWidth, c.strokeStyle] = [.012, t[4]];
  c.stroke();
  for (let i = 0; i < 80; i++) fiber(any(0, 6.3), .28, any(.34, .6), .02, .006, t[5], .55);
  c.globalAlpha = 1;
  const rim = c.createRadialGradient(0, 0, 1 - .32 * k, 0, 0, 1);
  rim.addColorStop(0, "#0000");
  rim.addColorStop(.75, "#0007");
  rim.addColorStop(1, "#000d");
  c.globalCompositeOperation = "source-atop";
  c.fillStyle = rim;
  c.fillRect(-1, -1, 2, 2);
  c.globalCompositeOperation = "destination-out";
  c.beginPath();
  c.arc(0, 0, hole, 0, 7);
  c.fillStyle = "#000";
  if (hole > .4) c.fill();
  irises.set(key, canvas);
  return canvas;
}

/** pupil: its part of the radius. filled: how much is green instead of grey. picture: what the pupil reflects. */
export function drawIris(c, x, y, radius, { pupil = .36, filled = 1, picture = null, turn = [0, 0] } = {}) {
  const tilt = Math.atan2(turn[1], turn[0]), thin = Math.sqrt(1 - Math.min(.6, Math.hypot(...turn) ** 2));
  const sharp = radius * Math.hypot(c.getTransform().a, c.getTransform().b);
  c.save();
  c.translate(x, y);
  c.rotate(tilt); // an iris turned away from you looks narrower
  c.scale(thin, 1);
  c.rotate(-tilt);
  if (filled < 1) c.drawImage(iris(sharp, .22, "grey"), -radius, -radius, 2 * radius, 2 * radius);
  if (filled > 0) {
    c.save();
    c.beginPath();
    c.arc(0, 0, radius * (filled < 1 ? pupil + (1 - pupil) * filled : 1), 0, 7);
    c.clip();
    c.drawImage(iris(sharp, .22, "green"), -radius, -radius, 2 * radius, 2 * radius);
    c.restore();
  }
  c.beginPath();
  c.arc(0, 0, radius * pupil, 0, 7);
  c.fillStyle = "#040706";
  c.fill();
  if (picture?.videoWidth) {
    const r = radius * pupil * .98, k = 2.5 * r / Math.min(picture.videoWidth, picture.videoHeight);
    c.save();
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.clip();
    c.scale(-1, 1); // like a mirror
    c.globalAlpha = .8;
    c.drawImage(picture, -picture.videoWidth * k / 2, -picture.videoHeight * k / 2, picture.videoWidth * k, picture.videoHeight * k);
    c.globalAlpha = 1;
    c.globalCompositeOperation = "color";
    c.fillStyle = "#808080";
    c.fillRect(-r, -r, 2 * r, 2 * r);
    c.globalCompositeOperation = "source-over";
    const edge = c.createRadialGradient(0, 0, r * .55, 0, 0, r);
    edge.addColorStop(0, "#04070600");
    edge.addColorStop(1, "#040706");
    c.fillStyle = edge;
    c.fillRect(-r, -r, 2 * r, 2 * r);
    c.restore();
  }
  c.restore();
}

/** A ring of iris around an open middle. shut: 0 open to 1 closed. */
export function drawRing(c, [x, y], inner, shut = 0) {
  const r = inner / .78, sharp = r * Math.hypot(c.getTransform().a, c.getTransform().b);
  c.save();
  c.translate(x, y);
  c.scale(1, 1 - .9 * shut);
  c.drawImage(iris(sharp, .78, "green"), -r, -r, 2 * r, 2 * r);
  c.restore();
}

// -------------------------------------------------------------------- eye

// wide: lines further from the eye follow a wider, softer arch, so the corners melt away
const arch = (x, lean, round, wide = 1) => {
  const s = clip(x / wide, -1, 1), v = s + lean * (1 - s * s);
  return Math.max(0, 1 - v * v) ** (round + 2.2 * (wide - 1));
};
const slope = (x) => -.07 * x;
const shutLine = (x, wide) => .16 * arch(x, 0, .9, wide);
const upper = (x, open, wide) => slope(x) + shutLine(x, wide) * (1 - open) - .47 * arch(x, .12, .72, wide) * open;
const lower = (x, open, wide) => slope(x) + shutLine(x, wide) * (1 - open) + .27 * arch(x, -.1, .85, wide) * open;

/** How much light falls on the skin, d above the upper lid or below the lower one. */
function above(x, d, open) {
  const fold = .15 + .62 * (1 - open) * arch(x, .05, .8), deep = .97 - .5 * (1 - open);
  return (.5 + .34 * bump(d, fold * .5, fold * .34 + .02) + .22 * bump(d, fold + .3, .17) - .25 * bump(d, fold + .07, .06))
    * (1 - deep * bump(d, fold, .02)) * (1 - .5 * ease((-x - .75) / .8)) * Math.exp(-((x / 1.45) ** 4) - (d / 1) ** 4);
}
const below = (x, d) => (.95 * bump(d, 0, .035) + .55 - .34 * bump(d, .13 + .03 * x, .045) + .12 * bump(d, .24, .06))
  * (1 - .5 * ease((-x - .75) / .8)) * Math.exp(-((x / 1.35) ** 4) - (d / .36) ** 2.4);

/** Where the big eye sits in a window of this size. */
export const place = (W, H) => H < 480 ? { x: W / 2, y: H * .33, a: H * .6 } : ({ x: W / 2, y: H * (W < 760 ? .36 : .415), a: Math.max(Math.min(W * .43, H * .74), Math.min(W * .74, H * .5)) });

export class Eye {
  constructor() { this.layer = null; this.key = ""; }

  path(c, { x, y, a }, open) {
    const n = 60;
    for (let i = 0; i <= n; i++) c.lineTo(x + a * (2 * i / n - 1), y + a * upper(2 * i / n - 1, open));
    for (let i = n; i >= 0; i--) c.lineTo(x + a * (2 * i / n - 1), y + a * lower(2 * i / n - 1, open));
    c.closePath();
  }

  /** Everything around the eyeball, opaque, with the opening cut out. */
  skin(c, W, H, spot, open) {
    const { x: cx, y: cy, a } = spot, step = Math.max(W / 110, 5) / a, x0 = -cx / a - step, x1 = (W - cx) / a + step;
    c.fillStyle = NIGHT;
    c.beginPath();
    c.rect(-5, -5, W + 10, H + 10);
    c.moveTo(cx - a, cy + a * upper(-1, open));
    this.path(c, spot, open);
    c.fill("evenodd");
    const gap = Math.max(.0155, 5.2 / a);
    c.fillStyle = "#83908b";
    const xs = [];
    for (let x = x0; x <= x1; x += step) xs.push(x);
    const line = (edge, side, light, d, last) => { // returns its heights, so the next line knows how much room it has
      const hold = Math.exp(-1.1 * d), wide = 1 + .9 * d;
      const ys = xs.map((x) => slope(x) + (edge(x, open, wide) - slope(x)) * hold + side * d * (1 - .05 * x * x));
      if (last) {
        c.beginPath();
        ribbon(c, xs.map((x, i) => [cx + a * x, cy + a * ys[i], a * Math.abs(ys[i] - last[i]) * Math.max(0, light(x, d, open))
          * (1 + .1 * Math.sin(x * 31 + d * 150) * Math.sin(x * 13 + d * 60))]));
        c.fill();
      }
      return ys;
    };
    for (let d = 0, last; d < 1.3; d += gap) last = line(upper, -1, above, d, last);
    for (let d = 0, last; d < .62; d += gap) last = line(lower, 1, below, d, last);
    this.lashes(c, spot, open);
  }

  lashes(c, { x: cx, y: cy, a }, open) {
    const any = dice(11), at = (x, y) => [cx + a * x, cy + a * y];
    c.fillStyle = "#050807";
    const hair = (x, y, dx, dy, bend, width) => {
      const [px, py] = at(x, y), n = Math.hypot(dx, dy), [nx, ny] = [-dy / n * width * a, dx / n * width * a];
      const tip = at(x + dx, y + dy), mid = at(x + dx * .55 + bend[0], y + dy * .5 + bend[1]);
      c.beginPath();
      c.moveTo(px - nx, py - ny);
      c.quadraticCurveTo(mid[0] - nx * .8, mid[1] - ny * .8, ...tip);
      c.quadraticCurveTo(mid[0] + nx * .8, mid[1] + ny * .8, px + nx, py + ny);
      c.fill();
    };
    const rim = []; // the dark edge of the upper lid
    for (let x = -1; x <= 1.0001; x += .04) rim.push([cx + a * x, cy + a * (upper(x, open) - .008), a * .034 * (1 - .6 * Math.abs(x) ** 3)]);
    c.beginPath();
    ribbon(c, rim);
    c.fill();
    for (let i = 0; i < 92; i++) {
      const x = -.86 + 1.83 * i / 91 + any(-.01, .01), long = (.13 + .13 * ease((x + 1) / 1.7)) * any(.72, 1.12);
      const lift = -1 + 1.75 * (1 - open), fan = (x * .75 + any(-.12, .12)) * (1 + .2 * (1 - open));
      hair(x, upper(x, open) - .005, long * fan, long * lift, [-.16 * long * Math.sign(fan), long * .34 * (open * 2 - 1)], any(.0035, .0062));
    }
    for (let i = 0; i < 52; i++) {
      const x = -.62 + 1.5 * i / 51 + any(-.012, .012), long = any(.04, .085) * (.6 + .4 * open);
      hair(x, lower(x, open) + .02, long * (x * .8 + any(-.2, .2)), long, [0, -.01], any(.002, .0034));
    }
  }

  ball(c, spot, open, { look = [0, 0], pupil = .36, picture = null, iris = null, dim = 0 }) {
    const { x: cx, y: cy, a } = spot;
    c.save();
    c.beginPath();
    this.path(c, spot, open);
    c.clip();
    c.fillStyle = "#1a211f";
    c.fillRect(cx - a, cy - a, 2 * a, 2 * a);
    c.fillStyle = "#d3dcd8";
    const gap = Math.max(.0155, 5.2 / a);
    for (let d = -.6; d < .5; d += gap) { // the white, as rings around a ball
      const line = [];
      for (let x = -1; x <= 1.001; x += .05) {
        const lid = d - upper(x, open) + slope(x), light = .97 - .62 * Math.abs(x) ** 2.6 - .75 * Math.exp(-((lid / .17) ** 2)) - .35 * bump(d, .34, .14);
        line.push([cx + a * x, cy + a * (slope(x) + d * Math.sqrt(1 - .42 * x * x)), a * gap * Math.max(.1, light)]);
      }
      c.beginPath();
      ribbon(c, line);
      c.fill();
    }
    if (iris) { // on its way out of the eye, as [x, y, radius]
      c.globalAlpha = dim;
      c.fillStyle = NIGHT;
      c.fillRect(cx - a, cy - a, 2 * a, 2 * a);
      c.globalAlpha = 1;
      drawIris(c, ...iris, { pupil });
      return c.restore();
    }
    const r = .385 * a, turn = [look[0] * .46, look[1] * .3];
    const [x, y] = [cx + a * .47 * look[0], cy - .085 * a + a * .2 * look[1]];
    c.beginPath(); // the soft edge where the iris meets the white
    c.arc(x, y, r * 1.018, 0, 7);
    c.fillStyle = "#0c1110c8";
    c.fill();
    drawIris(c, x, y, r, { pupil, picture, turn });
    c.save(); // a window, mirrored in the wet surface
    c.translate(cx + (x - cx) * .86 - r * .36, cy + (y - cy) * .86 - r * .4);
    c.rotate(-.12);
    c.fillStyle = "#f2f7f5";
    for (const [u, v, w, h] of [[0, 0, .15, .2], [.175, .01, .12, .19], [0, .225, .15, .1], [.175, .225, .12, .09]]) c.fillRect(u * r, v * r, w * r, h * r);
    c.restore();
    c.beginPath(); // the upper lid throws a shadow
    for (let i = 0; i <= 60; i++) c.lineTo(cx + a * (i / 30 - 1), cy + a * upper(i / 30 - 1, open));
    c.strokeStyle = "#0507061c";
    for (let i = 1; i < 9; i++) { c.lineWidth = a * .032 * i; c.stroke(); }
    c.restore();
  }

  /** open: 0 shut to 1 wide. look: -1 to 1 each way. zoom: above 1 the lids leave the window. ball: false for the lids alone. */
  draw(c, W, H, { open = 1, zoom = 1, ball = true, ...rest } = {}) {
    const home = place(W, H), spot = { ...home, x: home.x, y: home.y + (H / 2 - home.y) * Math.min(1, (zoom - 1) / 2), a: home.a * zoom };
    if (ball) this.ball(c, spot, open, rest);
    if (zoom > 1) return this.skin(c, W, H, spot, open);
    const sharp = c.getTransform().a, key = [W, H, sharp, open.toFixed(2)].join();
    if (key !== this.key) { // the skin only changes while the lids move
      this.layer = this.layer?.width === Math.round(W * sharp) && this.layer.height === Math.round(H * sharp) ? this.layer : sheet(W * sharp, H * sharp);
      const pen = this.layer.getContext("2d");
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, this.layer.width, this.layer.height);
      pen.scale(sharp, sharp);
      this.skin(pen, W, H, spot, open);
      this.key = key;
    }
    c.drawImage(this.layer, 0, 0, W, H);
  }
}
