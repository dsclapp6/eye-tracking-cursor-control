// The site: an eye that becomes a calibration, then a game and a pretend desktop, steered by a mouse or by a webcam.
import { Calibration, clean, grade, mean, median } from "./gaze.js";
import { Eye, GREEN, NIGHT, PALE, drawIris, ease, place, sheet } from "./eye.js";
import { Moths, drawCollection } from "./moths.js";
import { Picker, Press, Tracker } from "./pointer.js";
import { PretendEyes, bell, pretend } from "./sim.js";

const $ = (selector) => document.querySelector(selector);
const stage = $("#stage"), desk = $("#desk"), ink = $("#ink"), c = ink.getContext("2d"), card = $("#card");
const top = $("#top").getContext("2d"); // the cursor, above the buttons
const now = () => performance.now() / 1000;
const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const mix = (a, b, p) => a + (b - a) * p;
const still = matchMedia("(prefers-reduced-motion: reduce)");

const LAMPS = [.08, .5, .92].flatMap((y) => [.06, .5, .94].map((x) => [x, y])), ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5];
const TEST = [[.25, .25], [.75, .3], [.5, .55], [.28, .75], [.72, .75]];
// Thorough: two rounds over 25 spots, edges and corners included. On real photos of 14 people, 9 dots missed by
// 5.0 cm, 25 by 3.5 and 50 by 3.2. Richer models than gaze.js's did no better there, so it stays.
const GRID = [.06, .28, .5, .72, .94].flatMap((y) => [.04, .27, .5, .73, .96].map((x) => [x, y]));
// then one spot in each part of the screen, between the grid's spots, to find where it still misses
const CHECK = [[.15, .16], [.5, .16], [.85, .16], [.15, .5], [.5, .39], [.85, .5], [.15, .84], [.5, .84], [.85, .84]];
const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
const SETTLE = .8, COLLECT = .7, HEAD = 5; // s, as in the Mac app
const TRAVEL = .3; // s, for the iris to reach the next spot
const MAX_RECENTER = 5; // cm
const ZOOM = 2.5; // the Mac app uses 6, but these buttons are much bigger

let mode = null;      // mouse or camera, or null on the front page
let view = "eye";     // eye, moths, shelf (what was caught) or desk
let clicks = "dwell"; // or blink
let W = 0, H = 0, cm = 1; // stage size in pixels, and pixels per centimeter
let tracker, picker, task = null, game = null; // a task (spots to look at) takes over from everything else
let cursor = null, raws = [], ring = null, lastSample = 0, lastFace = 0, lids = null, shelfAt = 0;
let calibration = null, home = null, movedSince = null, calibratedSize = null, missed = 2.5; // cm
let fitted = [], thorough = true; // calibration samples
let hold = null; // presses by looking
let aim = null, hinted = false, pointerAt = -9;

/** Match a canvas to its size on the page. */
function fit(canvas) {
  const { width, height } = canvas.getBoundingClientRect(), sharp = Math.min(devicePixelRatio || 1, 2);
  [canvas.width, canvas.height] = [Math.round(width * sharp), Math.round(height * sharp)];
  canvas.getContext("2d").setTransform(sharp, 0, 0, sharp, 0, 0);
  return [width, height];
}

// ---------------------------------------------------------------- places

function measureStage() {
  [W, H] = fit(ink);
  const touch = matchMedia("(pointer: coarse)").matches;
  // a browser does not know the size of the screen, so use what is typical for phones, tablets and laptops
  const real = touch ? (Math.min(screen.width, screen.height) < 500 ? 62 : 52) : 48;
  cm = mode === "camera" ? real : Math.max(W, H) / 30; // without a camera, every screen stands for a 30 cm wide one
  picker = new Picker(W, H, ZOOM, 2.6 * cm / ZOOM);
  hold = new Press(picker, cm);
  fit($("#top"));
  showCloseUp();
}
const toPx = (p) => [clip(W / 2 - p[0] * cm, 0, W - 1), clip(-p[1] * cm, 0, H - 1)];
const toCm = (p) => [(W / 2 - p[0]) / cm, -p[1] / cm];
const at = ([x, y]) => [x * W, y * H];

const showing = (el) => el.getClientRects().length > 0;

/** Every button the eyes can press, in stage pixels as if the close-up were shut. */
function targets() {
  const origin = stage.getBoundingClientRect(), k = picker.open ? picker.zoom : 1, [ox, oy] = picker.region ?? [0, 0];
  const where = `#menu button, #card button${view === "desk" && card.hidden ? ", #desk [data-click]" : ""}`;
  return [...stage.querySelectorAll(where)].filter(showing).map((el) => {
    const r = el.getBoundingClientRect();
    return { el, x: (r.left - origin.left) / k + ox, y: (r.top - origin.top) / k + oy, w: r.width / k, h: r.height / k };
  });
}
const zoomed = ([x, y]) => (picker.open ? [(x - picker.region[0]) * picker.zoom, (y - picker.region[1]) * picker.zoom] : [x, y]);

/** Enlarge everything that can be pressed, together, around the corner of the stage. */
function showCloseUp() {
  for (const el of [desk, card, $("#hud")]) {
    el.style.transformOrigin = `${-el.offsetLeft}px ${-el.offsetTop}px`;
    el.style.transform = picker.open
      ? `scale(${picker.zoom}) translate(${-picker.region[0]}px, ${-picker.region[1]}px)` : "";
  }
}

// -------------------------------------------------------------- messages

let sayUntil = 0, sayNext = null;
function say(text, seconds = 3, then = null) {
  if ($("#say").textContent !== text) $("#say").textContent = text;
  sayUntil = text ? now() + seconds : 0;
  sayNext = then;
}

/** The first time there are buttons to press, say how. */
function hint() {
  if (hinted) return;
  hinted = true;
  say(mode === "mouse" ? "Click a button, or rest on it for one second." : "Look at a button for one second to press it.", 4);
}

/** Show words and buttons over the picture. buttons: [label, action]; the first is the main one. */
function showCard(title, text, buttons) {
  card.innerHTML = '<div><h2 id="card-title"></h2><p></p></div><div class="buttons"></div>';
  setCard(title, text);
  buttons.forEach(([label, action], i) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.className = i ? "" : "main";
    b.onclick = action;
    card.querySelector(".buttons").append(b);
  });
  card.hidden = false;
  card.focus({ preventScroll: true });
  say("");
  showHud();
}
function setCard(title, text) {
  const set = (el, words) => { if (el.textContent !== words) el.textContent = words; };
  set(card.querySelector("h2"), title);
  set(card.querySelector("p"), text);
  card.querySelector("p").hidden = !text;
}
function hideCard() {
  card.hidden = true;
  card.innerHTML = "";
  ink.focus({ preventScroll: true });
}

function showHud() {
  if (picker?.open) { picker.close(); showCloseUp(); }
  const free = !task && card.hidden && view !== "eye", eyes = mode === "camera" && calibration && !task && view !== "eye";
  const set = (id, on) => { $(id).hidden = !on; };
  set("#menu", !task && view !== "eye");
  set("#clicks", free && view === "desk");
  set("#recenter", eyes && card.hidden);
  set("#again", eyes);
  $("#clicks").textContent = clicks === "blink" ? "Click by looking" : "Click by blinking";
  const here = view === "moths" ? "moths" : view !== "desk" ? "" : $("#piano").hidden ? ($("#scenes").hidden ? "desk" : "scenes") : "piano";
  for (const b of $("#menu").children) b.toggleAttribute("aria-current", b.dataset.mode === here);
  stage.className = `${mode} ${task || view !== "desk" ? "dark" : ""}`;
}

/** Change the scene during a blink of the big eye. */
function blinkTo(action) {
  if (still.matches) return action();
  lids = { t: now(), zoom: view === "eye" ? 1 : 2.6, action };
}

function drawLids(t) {
  const p = (t - lids.t) / .3;
  if (p < 1) return eye.draw(c, W, H, { ball: false, open: 1 - ease(p), zoom: mix(lids.zoom, 1, ease(p)) });
  lids.action?.();
  lids.action = null;
  const q = (p - 1.4) / 3;
  if (q > 1) lids = null;
  else eye.draw(c, W, H, { ball: false, open: ease(q * 1.6), zoom: 1 + 2.4 * ease(q) });
}

// --------------------------------------------------------- pretend desktop

let sound = null;
function note(i) {
  sound ??= new AudioContext();
  const osc = sound.createOscillator(), gain = sound.createGain(), t = sound.currentTime;
  osc.type = "triangle";
  osc.frequency.value = 261.63 * 2 ** ([0, 2, 4, 5, 7, 9, 11, 12][i] / 12);
  gain.gain.setValueAtTime(.25, t);
  gain.gain.exponentialRampToValueAtTime(.001, t + 1.2);
  osc.connect(gain).connect(sound.destination);
  osc.start(t);
  osc.stop(t + 1.2);
}

[..."CDEFGABC"].forEach((name, i) => {
  const key = document.createElement("button");
  key.dataset.click = "";
  key.dataset.key = i;
  key.textContent = name;
  $(".keys").append(key);
});

/** Show one window on the desktop, or none. */
function openWindow(name = null) {
  for (const w of desk.querySelectorAll(".window")) w.hidden = w.id !== name;
  showHud();
}

/** The menu: moths, piano, scenes or the bare desktop. */
function go(where) {
  if (task || lids || !mode) return;
  if (where === "moths") return blinkTo(playMoths);
  const show = () => { if (view !== "desk") say(""), toDesktop(); openWindow(where === "desk" ? null : where); };
  if (view === "desk") show();
  else blinkTo(show);
}

desk.addEventListener("click", ({ target }) => {
  const b = target.closest("button");
  if (!b) return;
  if (b.dataset.app === "moths") go("moths");
  else if (b.dataset.app) openWindow(b.dataset.app);
  else if ("close" in b.dataset) openWindow();
  else if (b.dataset.scene) stage.dataset.scene = b.dataset.scene;
  else if (b.dataset.key) {
    note(+b.dataset.key);
    b.classList.add("lit");
    setTimeout(() => b.classList.remove("lit"), 450);
  }
});

function playMoths() {
  openWindow();
  hideCard();
  view = "moths";
  // the light reaches twice as far as this visitor's own error, so the game is fair at webcam accuracy
  const beam = Math.min(Math.max(2 * missed, 2.5) * cm, .3 * Math.min(W, H));
  game = new Moths(W, H, beam, clip(cm, 26, 46));
  tracker.restart();
  say("Hold your light on a moth.", 4, ["Leave the owl alone.", 4]);
  showHud();
}

function toDesktop() {
  [game, view] = [null, "desk"];
  hideCard();
  showHud();
  if (clicks === "blink") how();
  else hint();
}

function how() {
  say(clicks === "blink" ? "Blink slowly to zoom in, then again to click." : "Look at a button for one second to press it.", 5);
}

function gameOver() {
  const n = game.caught.length, again = ["Play again", () => blinkTo(playMoths)], other = ["Try a desktop", () => go("desk")];
  [view, shelfAt] = ["shelf", now()];
  showCard(n === 0 ? "They all got away." : n === 1 ? "1 moth" : `${n} moths`,
    mode === "camera" ? `Caught by eye, give or take ${missed.toFixed(1)} cm.` : "Now try it with your eyes.",
    mode === "camera" ? [again, other] : [["Use my eyes", useCamera], again, other]);
  hint();
}

// ------------------------------------------------- one measurement of the eyes

/** o: eye measurements, or null when there is no face. t: when the picture was taken. */
function sample(o, t) {
  const dt = Math.min(t - lastSample, .1);
  lastSample = t;
  if (o) lastFace = t;
  const lost = t - lastFace > .5;
  if (mode === "camera" && lost && (task || (calibration && card.hidden))) say("Come closer. I can't see your face.", .4);
  if (task) return task.sample(o, t);
  if (!tracker || lids) return;
  const g = tracker.next(o, t);
  let p = g && toPx(g.point);
  if (g) raws = [...raws, toPx(g.raw)].slice(-12);
  if (mode === "camera" && pointer && t - pointerAt < 1.5) p = pointer; // the mouse works too, whenever it moves
  if (p) cursor = p;
  if (mode === "camera" && o) noticeMoves(o, t);
  const blinks = view === "desk" && clicks === "blink" && card.hidden;
  if (!blinks) press(p, t);
  if (!card.hidden) return;
  if (view === "moths") {
    if (lost) return; // the clock waits for them to come back
    const happened = game.step(dt, p);
    if (happened === "catch") note(7);
    if (happened === "hoot") say("The owl scared them off.", 2);
    if (game.over) gameOver();
    return;
  }
  if (!blinks) return;
  const wasOpen = picker.open;
  const hit = picker.next(t, p, !!g && g[clicks], !!g && g.cancel, targets());
  showCloseUp();
  if (picker.open !== wasOpen) lookAgain();
  if (!hit) return;
  ring = { p: hit.point, t, hit: !!hit.box }; // where the blink clicked: green only when it landed on something
  cursor = hit.point;
  hit.box?.el.click();
}

/** The picture just changed under their eyes. */
function lookAgain() {
  tracker.restart();
  raws = [];
  say("");
}

/** Press what the gaze rests on. The cursor is pulled onto a button within reach, and keeps to the one it holds. */
function press(p, t) {
  const list = targets(), wasOpen = picker.open;
  const g = hold.look(t, p, list, mode === "camera" && p !== pointer); // a mouse is exact, so it needs no close-up
  if (picker.open || wasOpen) showCloseUp();
  if (picker.open !== wasOpen) lookAgain();
  if (!g) return;
  aim = g.box;
  if (g.box && view !== "moths") cursor = g.point;
  if (!g.pressed) return;
  ring = { box: list.find((b) => b.el === g.pressed), t };
  aim = null;
  g.pressed.click();
}

function refit() {
  calibration = new Calibration(fitted);
  if (tracker) tracker.calibration = calibration;
  else tracker = new Tracker(calibration);
}

function noticeMoves(o, t) {
  const far = home && Math.hypot(o.ex - home.ex, o.ey - home.ey, o.d - home.d) > 7;
  movedSince = far ? movedSince ?? t : null;
  if (movedSince && t - movedSince > 3) {
    say("You have moved. Press Recenter.", 4);
    movedSince = t + 12; // don't nag
  }
}

// --------------------------------------------------------- without a camera

const eyes = new PretendEyes();
let pointer = null, blinkAt = -9; // where the visitor points, and when they clicked

function simulate(t) {
  eyes.look = toCm(pointer ?? [W / 2, H / 2]);
  eyes.shut = t > blinkAt && t < blinkAt + .45;
  sample(eyes.next(), t);
}

function openStage(next) {
  mode = next;
  view = "eye";
  scrollTo(0, 0);
  document.documentElement.classList.add("busy");
  stage.hidden = false;
  ink.tabIndex = 0;
  measureStage();
  showHud();
}

function useMouse() {
  stopCamera();
  [tracker, calibration, missed, game, pointer, task] = [new Tracker(pretend), null, 1.8, null, null, null];
  openStage("mouse");
  hideCard();
  blinkTo(playMoths);
}

// The real mouse and finger work everywhere; the canvas lets them through to the buttons.
const pointAt = (e) => {
  const r = stage.getBoundingClientRect();
  [pointer, pointerAt] = [[e.clientX - r.left, e.clientY - r.top], now()];
};
stage.addEventListener("pointermove", (e) => {
  pointAt(e);
  if (mode === "camera" && e.pointerType === "mouse" && picker.open) { picker.close(); showCloseUp(); hold.rest(now()); } // nothing moves under a mouse
});
stage.addEventListener("pointerdown", (e) => {
  pointAt(e);
  if (mode === "mouse" && !e.target.closest("button")) blinkAt = now() + (e.pointerType === "touch" ? .5 : 0); // the eyes need time to get there
});
stage.addEventListener("click", (e) => { // a real click: don't press the same button again by resting on it
  const b = e.target.closest("button");
  if (!e.isTrusted) return;
  picker.close();
  showCloseUp();
  if (b) Object.assign(hold, { target: b, fired: true, seen: now(), lost: null });
});

// ----------------------------------------------------------------- camera

const camera = { stream: null, worker: null, video: document.createElement("video"), busy: false, ready: false, face: null, times: [], ears: [] };
camera.video.muted = camera.video.playsInline = true;

class Left extends Error {}

let attempt = 0;
async function useCamera() {
  if (camera.stream) return;
  const mine = ++attempt, stale = () => mode !== "camera" || mine !== attempt; // left, or left and asked again
  [tracker, calibration, game, raws, cursor, home, task, lids, pointer] = [null, null, null, [], null, null, null, null, null];
  openWindow();
  openStage("camera");
  showCard("Allow the camera.", "", [["Cancel", leave]]);
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    if (stale()) return stream.getTracks().forEach((track) => track.stop());
    camera.stream = camera.video.srcObject = stream;
    stream.getVideoTracks()[0].onended = () => { if (mode === "camera") trouble("The camera stopped.", "Close other apps that use it, then try again."); };
    await camera.video.play();
    if (stale()) return;
  } catch (e) {
    if (stale()) return;
    return trouble(...({ NotAllowedError: ["The camera is blocked.", "Allow it beside the web address, then try again."],
      NotFoundError: ["I can't find a camera.", "Connect one, then try again."],
      NotReadableError: ["The camera is busy.", "Close other apps that use it, then try again."] }[e.name]
      ?? ["No camera here.", "Try a recent version of Chrome, Safari or Firefox."]));
  }
  startFinder();
  setUp();
}

function trouble(title, why) {
  stopCamera();
  [task, view, lids] = [null, "eye", null];
  showCard(title, why, [["Try again", useCamera], ["Skip the camera", useMouse]]);
}

function startFinder() {
  const worker = camera.worker = new Worker("face-worker.js", { type: "module" });
  const broken = (why) => {
    if (camera.worker !== worker) return;
    console.error(why);
    trouble("The face finder did not start.", "Check your connection or update your browser.");
  };
  worker.onerror = (e) => broken(e.message || "it could not load");
  worker.onmessage = ({ data }) => {
    if (camera.worker !== worker) return;
    if (data.error) return broken(data.error);
    if (data.ready) return void (camera.ready = true);
    camera.busy = false;
    camera.face = data.o && data;
    camera.times = [...camera.times, data.t].slice(-20);
    if (data.o) camera.ears = [...camera.ears, data.o.ear].slice(-60);
    sample(data.o, data.t);
  };
  const { video } = camera, again = (f) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(f) : requestAnimationFrame(f));
  const pump = async () => {
    if (camera.worker !== worker) return;
    again(pump);
    if (camera.busy || !camera.ready || video.readyState < 2) return; // skip pictures rather than fall behind
    camera.busy = true;
    const t = now();
    try {
      const image = await createImageBitmap(video);
      if (camera.worker === worker) worker.postMessage({ image, t }, [image]);
    } catch { camera.busy = false; }
  };
  pump();
}

function stopCamera() {
  camera.stream?.getTracks().forEach((track) => track.stop());
  camera.worker?.terminate();
  Object.assign(camera, { stream: null, worker: null, busy: false, ready: false, face: null, times: [], ears: [] });
  camera.video.srcObject = null;
  task?.stop();
}

let closing = false; // full screen takes a moment to end; its event must not throw out a visitor who is back already
function leave() {
  mode = null;
  stopCamera();
  if (document.fullscreenElement) { closing = true; document.exitFullscreen(); }
  [tracker, calibration, game, raws, cursor, ring, task, lids, calibratedSize, pointer] = [null, null, null, [], null, null, null, null, null, null];
  openWindow();
  hideCard();
  say("");
  stage.hidden = true;
  document.documentElement.classList.remove("busy");
  $("#camera").focus({ preventScroll: true });
}

/** Before calibrating: is there a face, enough light, a sensible distance? Meanwhile the big eye copies the visitor's. */
function setUp() {
  showCard("Getting ready.", "", [["Start, 2 minutes", () => begin(true)], ["Quick, 30 seconds", () => begin(false)],
    ...(lastTime() ? [["Same as last time", () => begin(true, resume)]] : [])]);
  const buttons = [...card.querySelectorAll("button")], [start] = buttons, began = now();
  const small = sheet(32, 24).getContext("2d", { willReadFrequently: true });
  buttons.forEach((b) => { b.disabled = true; });
  const look = () => {
    if (!start.isConnected || mode !== "camera") return;
    requestAnimationFrame(look);
    const { video, face, ready, times } = camera;
    buttons.forEach((b) => { b.disabled = !face; });
    if (!ready) return setCard("Getting ready.", now() - began > 8 ? "The face finder is an 8 MB download." : "");
    if (!face) return setCard("Come closer.", "I can't see your face.");
    if (times.length === 20 && 19 / (times[19] - times[0]) < 10) clicks = "dwell"; // too slow to time a blink
    const { d } = face.o, light = lightOn(face, video, small);
    if (d >= 85) setCard("Come closer.", "I see your eyes best at arm's length.");
    else if (d <= 22) setCard("Move back a little.", "I see your eyes best at arm's length.");
    else if (light) setCard(light, "I need to see your eyes clearly.");
    else setCard("Watch the small eye.", matchMedia("(pointer: coarse)").matches ? "Prop up your phone, then follow it with your eyes only." : "Follow it with your eyes and keep your head still.");
  };
  look();
}

/** What to do about the light on this face, or nothing when it is fine. */
function lightOn(face, video, small) {
  small.drawImage(video, 0, 0, 32, 24);
  const [top, bottom] = [face.brow[1] * 24, face.chin[1] * 24], middle = (face.brow[0] + face.chin[0]) * 16, half = (bottom - top) * .4;
  const { data } = small.getImageData(0, 0, 32, 24), skin = [], rest = [];
  for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) {
    const i = 4 * (32 * y + x), bright = .3 * data[i] + .59 * data[i + 1] + .11 * data[i + 2];
    (y > top && y < bottom && Math.abs(x - middle) < half ? skin : rest).push(bright);
  }
  if (!skin.length || !rest.length) return "";
  return mean(skin) < 50 ? "Find more light." : mean(rest) - mean(skin) > 70 ? "Turn toward the light." : "";
}

async function begin(full, then = calibrate) {
  thorough = full;
  if (!document.fullscreenElement) await stage.requestFullscreen?.().catch(() => {}); // a bigger window is easier to hit
  await new Promise((done) => setTimeout(done, 500)); // until the new size has settled
  if (mode === "camera" && camera.stream) then();
}

/** The last calibration, kept in this browser as numbers, or null. */
function lastTime() {
  try { return JSON.parse(localStorage.getItem("calibration")); } catch { return null; }
}

function keep() {
  try { localStorage.setItem("calibration", JSON.stringify({ fitted, missed, size: [W, H] })); } catch { /* storage is full or off */ }
}

/** Bring back the last calibration, then one spot to fit how the visitor sits now, as in the Mac app. */
async function resume() {
  const last = lastTime(), again = [["Calibrate again", calibrate]];
  measureStage();
  if (last.size.some((v, i) => Math.abs(v - [W, H][i]) > 1)) return showCard("The window changed size.", "", again);
  [{ fitted, missed }, calibratedSize] = [last, last.size];
  refit();
  hideCard();
  const fits = await recenter();
  if (fits) blinkTo(playMoths);
  else if (fits === false) showCard("That no longer fits.", "", again);
}

// ------------------------------------------------------------- calibration

let lamp = null; // where the iris is now
const lampSize = () => clip(.052 * Math.min(W, H), 26, 42);

/** The lids open past the edges, and the iris shrinks and settles in the middle. */
function comeOut() {
  return new Promise((done, failed) => {
    const t0 = now(), from = place(W, H), p = () => (still.matches ? 1 : (now() - t0) / 1.3);
    task = {
      stop: () => failed(new Left()),
      sample() { if (p() >= 1) done(); },
      draw() {
        const q = ease(p()), r = mix(.385 * from.a, lampSize(), q);
        paint();
        eye.draw(c, W, H, { zoom: 1 + 2.4 * q, dim: Math.min(1, 1.6 * q), iris: [W / 2, mix(from.y, H / 2, q), r], pupil: mix(look.pupil, .36, q) });
      },
    };
    lamp = [W / 2, H / 2];
    showHud();
  });
}

/** Send the iris to a spot; after the eyes settle, call take(o, t) until `seconds` of face time have passed. */
function watch(spot, label, seconds, take, settle) {
  return new Promise((done, failed) => {
    let got = 0, start = null, last = null, seen = false;
    const from = lamp ?? at(spot), moving = Math.hypot(from[0] - spot[0] * W, from[1] - spot[1] * H) > 1 ? TRAVEL : 0;
    task = {
      stop: () => failed(new Left()),
      sample(o, t) {
        start ??= t;
        seen = !!o;
        if (o && t - start > settle + moving) {
          take(o, t);
          got += Math.min(t - last, .1); // time without a face does not count
        }
        last = t;
        if (got >= seconds) done();
      },
      draw() {
        const waited = start === null ? 0 : now() - start, p = ease(waited / TRAVEL), goal = at(spot);
        lamp = [0, 1].map((k) => mix(from[k], goal[k], p));
        paint();
        // it turns green as it learns, and its pupil narrows so there is one small place to look
        drawIris(c, ...lamp, lampSize() * (1 - .12 * Math.sin(Math.PI * p)), { filled: seen ? clip(got / seconds, 0, 1) : 0, pupil: mix(.42, .2, ease(waited / SETTLE)) });
        c.beginPath();
        c.arc(...lamp, 3, 0, 7);
        c.fillStyle = PALE;
        c.fill();
        if (this.progress) {
          c.fillStyle = "#35403c";
          c.fillRect(0, H - 3, W, 3);
          c.fillStyle = "#85938e";
          c.fillRect(0, H - 3, W * this.progress(moving ? p : 0), 3);
        }
        if (!label) return;
        c.fillStyle = PALE;
        c.textAlign = "center";
        const y = goal[1] > H * .65 ? goal[1] - lampSize() - 90 : goal[1] + lampSize() + 64;
        wrap(label, W / 2, y, Math.min(W * .86, 760), W < 600 ? 30 : 44);
      },
    };
    showHud();
  });
}

/** Quick: nine spots, then five to test, as in the Mac app. Thorough: 50 spots in two shuffled rounds, then a check
 *  of each part of the screen, with more spots wherever it still misses. */
async function calibrate() {
  [game, calibration, tracker, lids, view, fitted] = [null, null, null, null, "eye", []];
  picker.close();
  openWindow();
  hideCard();
  say("");
  measureStage();
  calibratedSize = [W, H];
  const total = (thorough ? 2 * GRID.length + CHECK.length : ORDER.length + TEST.length) + 1;
  let finished = 0, shown = 0;
  // Both collect and measure start a watch task before their first await.
  const track = (pending) => {
    const from = shown, to = Math.min(finished++, total - 1) / total;
    task.progress = (p) => shown = mix(from, to, p);
    return pending;
  };
  let group = 0;
  const collect = async (spot, label, seconds, settle, head = false) => {
    const got = [], g = group++;
    await track(watch(spot, label, seconds, (o) => got.push(o), settle));
    const usual = median(got.map((o) => o.ear)), open = got.filter((o) => o.ear > .7 * usual); // without blinks
    for (const o of head ? open : clean(open)) fitted.push({ o, target: toCm(at(spot)), group: g });
  };
  try {
    await comeOut();
    const spots = thorough ? [...shuffle(GRID), ...shuffle(GRID)] : ORDER.map((i) => LAMPS[i]);
    for (const [i, spot] of spots.entries()) {
      await collect(spot, i ? "" : "Watch the small eye.", thorough ? .5 : COLLECT, i ? (thorough ? .7 : SETTLE) : 2);
    }
    await collect(LAMPS[4], "Look here and slowly turn your head.", HEAD, 2, true);
    refit();
    home = Object.fromEntries(["ex", "ey", "d"].map((k) => [k, median(fitted.map((s) => s.o[k]))]));
    const errors = new Map(), seen = [];
    let todo = thorough ? CHECK : TEST;
    for (let round = 0; todo.length; round++) {
      for (const [i, spot] of todo.entries()) {
        const miss = await track(measure(spot, round || i || !thorough ? "" : "Once more, to check.", seen));
        if (miss !== null) errors.set(spot, miss);
      }
      const usual = median([...errors.values()]);
      todo = thorough && round < 2 ? CHECK.filter((s) => errors.get(s) > Math.max(2, 1.4 * usual)) : [];
      for (const [i, spot] of todo.entries()) { // the two grid spots nearest each miss, again
        const near = [...GRID].sort((a, b) => Math.hypot(a[0] - spot[0], a[1] - spot[1]) - Math.hypot(b[0] - spot[0], b[1] - spot[1]));
        for (const [j, g] of near.slice(0, 2).entries()) await collect(g, i || j ? "" : "A few more where I missed.", .5, .7);
      }
      if (todo.length) refit();
    }
    task = null;
    if (thorough && seen.length) { // the checks were known spots too; the score above was measured before they were used
      for (const [spot, obs] of seen) for (const o of obs) fitted.push({ o, target: toCm(at(spot)), group });
      refit();
    }
    result(errors);
  } catch (e) {
    if (!(e instanceof Left)) throw e;
  }
}

/** One spot to test: how far off is it, really? Returns cm, or null without a reading. */
async function measure(spot, label, seen) {
  const points = [], obs = [], part = COLLECT / (SETTLE + COLLECT);
  await watch(spot, label, SETTLE + COLLECT, (o, t) => {
    const g = tracker.next(o, t);
    if (g) points.push(g.point);
    if (o.ear > .7 * calibration.ear) obs.push(o);
  }, 0);
  if (!points.length) return null;
  const used = points.slice(-Math.max(1, Math.floor(points.length * part)));
  if (obs.length) seen.push([spot, clean(obs.slice(-Math.ceil(obs.length * part)))]);
  const point = [0, 1].map((k) => mean(used.map((s) => s[k]))), goal = toCm(at(spot));
  return Math.hypot(point[0] - goal[0], point[1] - goal[1]);
}

/** One short sentence on how it went. */
function result(errors) {
  const again = ["Calibrate again", calibrate], play = (label) => [label, () => blinkTo(playMoths)];
  if (!errors.size) return showCard("I lost your eyes.", "More light on your face will help.", [again]);
  missed = mean([...errors.values()]);
  const middle = toCm([W / 2, H / 2]);
  const guess = mean([...errors.keys()].map((spot) => Math.hypot(...toCm(at(spot)).map((v, k) => v - middle[k]))));
  const verdict = grade(missed, guess), how = `I miss by about ${missed.toFixed(1)} cm.`;
  if (verdict === "useless") return showCard("I could not really follow your eyes.", "", [again, play("Play anyway")]);
  keep();
  if (verdict === "rough") return showCard("That went roughly.", how, [again, play("Catch moths")]);
  showCard(verdict === "good" ? "That went well." : "That went fine.", how, [play("Catch moths")]);
  const mine = calibration;
  setTimeout(() => { if (calibration === mine && view === "eye" && !task && !lids && !card.hidden) blinkTo(playMoths); }, 3500);
}

/** One spot: shift the calibration to fit how the visitor sits now. Returns whether it did, or nothing if they left. */
async function recenter() {
  if (!calibration || task || !card.hidden || lids) return;
  const got = [];
  lamp = null;
  try {
    await watch([.5, .5], "Look here.", COLLECT, (o) => got.push(o), 1.5);
  } catch { return; }
  task = null;
  picker.close();
  showCloseUp();
  const open = got.filter((o) => o.ear > .7 * calibration.ear);
  const shift = open.length > got.length / 2 ? calibration.miss(clean(open), toCm([W / 2, H / 2])) : null;
  if (!shift) say("Your eyes looked shut. Try again.");
  else if (Math.hypot(...shift) > MAX_RECENTER) say("That was too far off. Calibrate instead.", 4);
  else {
    calibration.offset = calibration.offset.map((v, i) => v + shift[i]);
    home = Object.fromEntries(["ex", "ey", "d"].map((k) => [k, median(open.map((o) => o[k]))]));
    say("Recentered.");
  }
  tracker.restart();
  hideCard();
  showHud();
  return !!shift && Math.hypot(...shift) <= MAX_RECENTER;
}

// ---------------------------------------------------------------- drawing

function paint() {
  c.fillStyle = NIGHT;
  c.fillRect(0, 0, W, H);
}

function disc(pen, [x, y], r, color) {
  pen.beginPath();
  pen.arc(x, y, r, 0, 7);
  pen.fillStyle = color;
  pen.fill();
}

function wrap(text, x, y, width, size) {
  c.font = `400 ${size}px Gloock, Georgia, serif`;
  const lines = [""];
  for (const word of text.split(" ")) {
    if (c.measureText(`${lines.at(-1)} ${word}`).width > width) lines.push("");
    lines.push(`${lines.pop()} ${word}`.trim());
  }
  lines.forEach((line, i) => c.fillText(line, x, y + i * size * 1.15));
}

const eye = new Eye();
const look = { at: [0, 0], goal: [0, 0], next: 0, open: 0, pupil: .36, blink: 0, shut: -9, t: 0 };

/** Move the big eye towards `goal`, or let it glance around. open: how far the visitor's own eyes are open, if known. */
function moveEye(t, goal, open = null, pupil = .36) {
  const dt = Math.min(t - look.t, .1), near = (v, to, speed) => mix(v, to, 1 - Math.exp(-dt * speed));
  look.t = t;
  if (goal) [look.goal, look.next] = [goal, t + 2.5];
  else if (t > look.next && !still.matches) {
    look.goal = [(Math.random() * 1.5 - .75), (Math.random() * .9 - .4)];
    look.next = t + .7 + 2 * Math.random();
  }
  if (t > look.blink && !still.matches) [look.shut, look.blink] = [t, t + (Math.random() < .2 ? .35 : 2.5 + 3.5 * Math.random())];
  const size = Math.max(1, Math.hypot(...look.goal));
  look.at = look.at.map((v, k) => near(v, look.goal[k] / size, 13));
  const own = Math.abs(clip((t - look.shut) / .3, 0, 1) * 2 - 1) ** 1.4;
  look.open = open === null ? Math.min(own, near(look.open, 1, 7)) : near(look.open, open, 25);
  look.pupil = near(look.pupil, pupil, 4);
}

function drawEye(t) {
  const { face, video, ears } = camera;
  let goal = null, open = null;
  if (mode === "mouse" && pointer) goal = [pointer[0] / W * 2 - 1, pointer[1] / H * 2 - 1];
  if (face) { // before calibration, the geometry of an eyeball gives a rough direction
    const { o } = face, p = toPx(calibration ? calibration.point(o) : [o.ex + o.d * (o.ox + .9 * o.fx), o.ey + o.d * (o.oy + .9 * o.fy)]);
    goal = [p[0] / W * 2 - 1, p[1] / H * 2 - 1];
    open = clip(1.15 * o.ear / median(ears), 0, 1);
  } else if (!camera.stream && mode === "camera" && !card.hidden) open = card.querySelector("p").hidden ? 1 : .42; // drowsy when the camera failed
  moveEye(t, goal, open, camera.stream ? .52 : .36);
  eye.draw(c, W, H, { look: look.at, open: look.open, pupil: look.pupil, picture: video });
}

/** Above everything: the gaze dots and cursor on the desktop, and a line that fills under a button while it is held. */
function drawCursor(t) {
  top.clearRect(0, 0, W, H);
  if (!tracker || task || lids) return;
  const onDesk = view === "desk" && card.hidden, line = (x, y, w, color, width) => {
    top.fillStyle = color;
    top.fillRect(x, y - width, w, width);
  };
  if (onDesk) raws.forEach((p) => { disc(top, p, 5, NIGHT); disc(top, p, 3.5, "#cfd8d4"); });
  if (onDesk && picker.open) {
    top.strokeStyle = GREEN;
    top.lineWidth = 8;
    top.strokeRect(0, 0, W, H);
    if (picker.box) {
      const { x, y, w, h } = picker.box;
      top.lineWidth = 6;
      top.strokeRect(...zoomed([x, y]), w * picker.zoom, h * picker.zoom);
    }
  }
  if (ring?.p && t - ring.t < .6) { // a blink click: a square that grows from where it landed
    const r = 14 + 60 * (t - ring.t);
    top.lineWidth = 5;
    top.strokeStyle = ring.hit ? GREEN : "#cfd8d4";
    top.strokeRect(ring.p[0] - r, ring.p[1] - r, 2 * r, 2 * r);
  }
  if (ring?.box && t - ring.t < .4) { const { x, y, w, h } = ring.box; line(x, y + h, w, GREEN, 8); } // pressed
  else if (aim) {
    const { x, y, w, h } = aim;
    line(x, y + h, w, NIGHT, 8);
    line(x, y + h - 2, w, "#cfd8d4", 2);
    line(x, y + h, w * hold.part, GREEN, 8);
  }
  const p = onDesk && picker.open && picker.aim ? zoomed(picker.aim) : onDesk ? cursor : null;
  if (!p) return;
  disc(top, p, tracker.blink.closed ? 16 : 10, NIGHT);
  disc(top, p, tracker.blink.closed ? 13 : 7, GREEN);
}

function drawDesk() { c.clearRect(0, 0, W, H); }

function drawStage(t) {
  if (mode === "mouse") simulate(t);
  if (sayUntil && t > sayUntil) say(...(sayNext ?? [""]));
  if (task) return task.draw(), top.clearRect(0, 0, W, H);
  if (view === "eye") drawEye(t);
  else if (view === "moths") game.draw(c, tracker.blink.closed);
  else if (view === "shelf") drawCollection(c, W, H, game.caught, still.matches ? 9 : (t - shelfAt) / 1.4);
  else drawDesk();
  if (lids) drawLids(t);
  drawCursor(t);
}

// ------------------------------------------------------------- front page

/** A picture on the front page that follows the pointer. make(w, h) returns draw(pen, t, pointer or null). */
function panel(section, make) {
  const canvas = section.querySelector("canvas"), pen = canvas.getContext("2d"), p = { seen: false, pointer: null, when: -9 };
  let draw = null, size = "";
  new ResizeObserver(() => {
    if (size === `${canvas.clientWidth} ${canvas.clientHeight}`) return;
    size = `${canvas.clientWidth} ${canvas.clientHeight}`;
    draw = make(...fit(canvas));
  }).observe(canvas);
  // Two thresholds: a section that only touches the window's edge also counts as intersecting.
  new IntersectionObserver((list) => { p.seen = list.at(-1).intersectionRatio > 0; }, { threshold: [0, .001] }).observe(section);
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    [p.pointer, p.when] = [[e.clientX - r.left, e.clientY - r.top], now()];
  };
  section.addEventListener("pointermove", point);
  section.addEventListener("pointerdown", point);
  p.frame = (t) => { if (p.seen && draw) draw(pen, t, t - p.when < 4 ? p.pointer : null); };
  return p;
}

const panels = [
  panel($("#hero"), (w, h) => (pen, t, point) => {
    const spot = place(w, h);
    moveEye(t, point && [(point[0] - spot.x) / (w * .4), (point[1] - spot.y) / (h * .4)]);
    eye.draw(pen, w, h, { look: look.at, open: look.open, pupil: look.pupil });
  }),
  panel($("#night"), (w, h) => {
    const moths = new Moths(w, h, Math.min(.26 * Math.min(w, h), 190), 46);
    let before = 0;
    moths.left = 1e6; // no clock here
    return (pen, t, point) => {
      const dt = Math.min(t - before, .05), goal = point ?? [moths.moths[0].x, moths.moths[0].y];
      before = t;
      if (point || !still.matches) moths.step(dt, moths.light.map((v, k) => mix(v, goal[k], 1 - Math.exp(-dt * (point ? 14 : 2.2)))));
      moths.draw(pen);
    };
  }),
  panel($("#steady"), (w, h) => {
    const unit = Math.min(w, h) / 7, steady = new Tracker(pretend), dots = [];
    const px = (p) => [w / 2 - p[0] * unit, -p[1] * unit];
    let goal = [w * .6, h * .6], next = 0, middle = goal, drift = [0, 0];
    const step = (t) => {
      drift = drift.map((v) => .95 * v + .12 * bell());
      const g = steady.next({ ox: (w / 2 - goal[0]) / unit + drift[0] + .5 * bell(), oy: -goal[1] / unit + drift[1] + .5 * bell(), ear: .3 }, t);
      if (!g) return;
      dots.push(px(g.raw));
      if (dots.length > 45) dots.shift();
      middle = px(g.point);
    };
    let before = 0, clock = 0;
    for (; clock < 2; clock += 1 / 30) step(clock);
    return (pen, t, point) => {
      if (point) goal = point;
      else if (t > next) [goal, next] = [[w * (.2 + .6 * Math.random()), h * (.45 + .4 * Math.random())], t + 2.6];
      if (t - before > 1 / 32 && (point || !still.matches)) [before, clock] = [t, (step(clock), clock + 1 / 30)];
      pen.fillStyle = NIGHT;
      pen.fillRect(0, 0, w, h);
      drawIris(pen, ...middle, .13 * Math.min(w, h));
      dots.forEach((p, i) => disc(pen, p, (3 + 5 * i / dots.length) * Math.min(1, h / 800), i > dots.length - 9 ? PALE : "#8c9994"));
    };
  }),
];
$("#hero").addEventListener("pointerdown", () => { look.shut = now(); });

function frame() {
  requestAnimationFrame(frame);
  const t = now();
  if (mode) drawStage(t);
  else panels.forEach((p) => p.frame(t));
}

// --------------------------------------------------------------- controls

$("#camera").onclick = useCamera;
$("#mouse").onclick = useMouse;
$("#leave").onclick = leave;
for (const b of $("#menu").children) b.onclick = () => go(b.dataset.mode);
$("#again").onclick = calibrate;
$("#recenter").onclick = recenter;
$("#clicks").onclick = () => {
  clicks = clicks === "blink" ? "dwell" : "blink";
  picker.close();
  showCloseUp();
  showHud();
  how();
};

addEventListener("keydown", (e) => {
  if (!mode || e.metaKey || e.ctrlKey || e.altKey) return;
  const onButton = e.target.closest?.("button"), step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (e.key === "Escape") leave();
  else if (e.key === "c" && !$("#clicks").hidden) $("#clicks").click();
  else if (e.key === "r") recenter();
  else if (mode === "mouse" && card.hidden && step && !onButton) {
    const [x, y] = pointer ?? [W / 2, H / 2];
    pointer = [clip(x + step[0] * 24, 0, W), clip(y + step[1] * 24, 0, H)];
    e.preventDefault();
  } else if (mode === "mouse" && card.hidden && e.key === " " && !onButton) {
    if (!e.repeat) blinkAt = now();
    e.preventDefault();
  }
});

document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement) return;
  if (mode === "camera" && !closing) leave();
  closing = false;
});

new ResizeObserver(() => {
  const { width, height } = stage.getBoundingClientRect();
  if (!mode || (Math.abs(width - W) < 1 && Math.abs(height - H) < 1)) return;
  // a phone's address bar changes only the height, at the bottom, and that moves nothing
  const moved = Math.abs(width - W) > 1 || Math.abs(height - H) > 120;
  measureStage();
  if (mode === "camera" && calibratedSize && moved) {
    task?.stop();
    [task, view, game, lids, calibration, calibratedSize] = [null, "eye", null, null, null, null];
    showCard("The window changed size.", "", [["Calibrate again", calibrate]]);
  } else if (view === "moths" && moved) playMoths();
}).observe(stage);

frame();
