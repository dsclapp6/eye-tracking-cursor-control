// Over the whole window: allow the camera, calibrate, then catch moths or press the buttons of a talking board by looking.
import { AWAY, Calibration, clean, follow, FOLLOWED, grade, mean, median, median2 } from "./gaze.js";
import { makeBoard } from "./board.js";
import { Moths, drawCollection, drawMoth } from "./moths.js";
import { JOLT, Press, Tracker, snap } from "./pointer.js";

const $ = (selector) => document.querySelector(selector);
const stage = $("#live"), panel = $("#panel"), board = $("#board"), ink = $("#ink"), c = ink.getContext("2d");
const now = () => performance.now() / 1000;
const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const mix = (a, b, p) => a + (b - a) * p;
const ease = (p) => { const q = clip(p, 0, 1); return q * q * (3 - 2 * q); };
const css = (name) => getComputedStyle(stage).getPropertyValue(name).trim();

// Quick: nine dots, then five to test, as in the Mac app.
const NINE = [.08, .5, .92].flatMap((y) => [.06, .5, .94].map((x) => [x, y])), ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5];
const TEST = [[.25, .25], [.75, .3], [.5, .55], [.28, .75], [.72, .75]];
// Thorough: two rounds over 25 dots, edges and corners included. On real photos of 13 people, 9 dots missed by
// 4.1 cm and 50 by 2.3. After the head had moved, some leaning about during the dots cut the miss from 3.9 to 2.6.
const GRID = [.06, .28, .5, .72, .94].flatMap((y) => [.04, .27, .5, .73, .96].map((x) => [x, y]));
// then one dot in each part of the screen, between the grid's dots, to find where it still misses
const CHECK = [[.15, .16], [.5, .16], [.85, .16], [.15, .5], [.5, .39], [.85, .5], [.15, .84], [.5, .84], [.85, .84]];
const LEAN = { 25: "Lean in a little.", 31: "Lean back a little.", 38: "Tilt the screen a little.", 44: "Sit as you like." }; // before these dots
const ROUND = [[.5, .5], [.12, .15], [.88, .15], [.12, .85], [.88, .85], [.5, .15], [.5, .85]]; // for the Test
const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
const SETTLE = .8, COLLECT = .7, TRAVEL = .3; // s
const MAX_RECENTER = 8; // cm
const DOT = 46; // px, from the body of the calibration moth to a wing tip

let mode = null;       // "camera", "mouse", or null while closed
let blinking = false;  // press by a slow blink instead of by resting the gaze
let W = 0, H = 0, cm = 1; // size of the stage in pixels, and pixels per centimeter
let tracker = null, calibration = null, task = null; // a task (dots to look at) takes over from everything else
let home = null, calibratedSize = null, thorough = true, dots = []; // how they sit, and what was seen at each dot
let recent = [], hints = []; // the last measurements, and what the last seconds were like
let hold = null, cursor = null, aim = null, lit = [], lastFace = 0, quietUntil = 0;
let pointerAt = -9, pointer = null; // when and where the mouse or a finger last moved
let game = null, missed = 2.5, sampled = 0; // the moths, by how many cm the last calibration missed, and when the eyes were last measured
let changedAt = 0, misfitAt = null, calm = 0; // when the size last changed, since when it is wrong, and until when no look counts
let calibrating = false, kept = null; // kept: what was on the screen when the size became wrong
let reading = 0; // until when looking presses nothing, because a new screen of words has just come up

// ---------------------------------------------------------------- places

function measureStage() {
  const box = stage.getBoundingClientRect(), sharp = Math.min(devicePixelRatio || 1, 2);
  [W, H] = [box.width, box.height];
  [ink.width, ink.height] = [Math.round(W * sharp), Math.round(H * sharp)];
  c.setTransform(sharp, 0, 0, sharp, 0, 0);
  // A browser does not know the size of the screen, so use what is typical for phones, tablets and laptops.
  const touch = matchMedia("(pointer: coarse)").matches;
  cm = touch ? (Math.min(screen.width, screen.height) < 500 ? 62 : 52) : 48;
  hold = new Press(cm);
}
const toPx = (p) => [clip(W / 2 - p[0] * cm, 0, W - 1), clip(-p[1] * cm, 0, H - 1)];
const toCm = (p) => [(W / 2 - p[0]) / cm, -p[1] / cm];
const at = ([x, y]) => [x * W, y * H];

/** Is the window still the size of the calibration? A phone's address bar changes only the height, at the bottom, and
 *  that moves nothing. */
const fits = () => !calibratedSize || (Math.abs(W - calibratedSize[0]) <= 1 && Math.abs(H - calibratedSize[1]) <= 120);
const STILL = .5, BRIEF = 1; // s without a change that make a size final, and s that a wrong size may last

/** Resolves once the size has held still, which a full-screen animation can put off. */
const steady = () => new Promise((done) => (function wait() { now() - changedAt < STILL ? requestAnimationFrame(wait) : done(); })());

/** While the size is wrong, no look counts. If it stays wrong, calibrate again or, when that was finished, ask. */
function checkSize() {
  if (fits()) {
    misfitAt = null;
    if (kept) putBack();
    return;
  }
  const t = now();
  misfitAt ??= t;
  calm = t + SETTLE;
  if (kept || t - misfitAt < BRIEF || t - changedAt < STILL) return;
  task?.stop();
  if (calibrating) return void calibrate("The window changed size, so this starts again.");
  task = null;
  kept = { view: stage.dataset.view, words: [...panel.childNodes] };
  showPanel("The window changed size.", "The calibration only fits the size it was made for. Put the window back, or calibrate again.", [["Calibrate again", () => calibrate()]]);
}

/** The old size is back, and with it the calibration. */
function putBack() {
  const { view, words } = kept;
  kept = null;
  tracker.restart();
  if (view === "panel") panel.replaceChildren(...words);
  show(view);
  say("The size is right again.");
}

/** Leave any calibration behind. */
function forget() {
  run++; // and any that is still waiting to begin
  [tracker, calibration, task, calibratedSize, kept, calibrating, game] = [null, null, null, null, null, false, null];
}

/** Every button the eyes can press, in stage pixels. The small ones in the top bar are for the mouse. */
function targets() {
  const origin = stage.getBoundingClientRect();
  return [...stage.querySelectorAll("#panel button, #board button")].filter((el) => el.getClientRects().length && !el.disabled).map((el) => {
    const r = el.getBoundingClientRect();
    return { el, x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
  });
}

// ---------------------------------------------------------------- words

let sayUntil = 0;
function say(text, seconds = 4) {
  if ($("#say").textContent !== text) $("#say").textContent = text;
  sayUntil = text ? now() + seconds : 0;
}

/** Show one screen of words and buttons. buttons: [label, action]; the first is the main one. steps: a list to check. */
function showPanel(title, text, buttons, { steps = [], picture = false } = {}) {
  const make = (tag, props, ...inside) => { const el = Object.assign(document.createElement(tag), props); el.append(...inside); return el; };
  const words = make("div", { className: "words" }, make("h2", { id: "panel-title", textContent: title }), make("p", { textContent: text, hidden: !text }));
  if (steps.length) words.append(make("ol", {}, ...steps.map((textContent) => make("li", { textContent }))));
  const row = make("div", { className: "row" }, ...buttons.map(([textContent, onclick], i) => make("button", { type: "button", className: i ? "btn" : "btn main", textContent, onclick })));
  panel.replaceChildren(words, row);
  if (picture) {
    const video = make("video", { className: "mirror", muted: true, playsInline: true, srcObject: camera.stream });
    panel.prepend(video);
    video.play().catch(() => {}); // the small picture in the bar shows the same
  }
  show("panel");
  reading = now() + 2;
  panel.focus({ preventScroll: true });
}
const setPanel = (title, text) => {
  for (const [el, words] of [[panel.querySelector("h2"), title], [panel.querySelector("p"), text]]) if (el.textContent !== words) el.textContent = words;
  panel.querySelector("p").hidden = !text;
};

/** which: "panel", "board", "game" or "dots". */
function show(which) {
  panel.hidden = which !== "panel";
  board.hidden = which !== "board";
  stage.dataset.view = which;
  stage.dataset.mode = mode;
  $("#tools").hidden = !(mode === "camera" && calibration && which !== "dots");
  $("#stop").textContent = mode === "mouse" || !camera.stream ? "Close" : which === "dots" ? "Stop" : "Stop the camera";
  $("#swap").textContent = which === "game" ? "Talking board" : "Catch moths";
  $("#blink").hidden = which === "game";
  $("#blink").textContent = blinking ? "Press by looking" : "Press by blinking";
  [cursor, aim] = [null, null];
  paintAim();
  hold?.reset();
}

const keys = makeBoard(board, { recenter: () => recenter(), camera: () => mode === "camera" });

function toBoard() {
  keys.home();
  show("board");
  if (mode === "camera") say(blinking ? "Look at a button, then close your eyes until you hear it." : "Look at a button for one second to press it.", 8);
}

function play(note = "") {
  // The light is as wide as this visitor's own error needs, so the game is fair at webcam accuracy.
  game = new Moths(W, H, Math.min(Math.max(2 * missed, 2.5) * cm, .3 * Math.min(W, H)), clip(cm, 26, 46));
  tracker.restart();
  show("game");
  say(`${note} Hold your light on a moth. Leave the owl alone.`.trim(), 6);
}

/** Let the clock run and the light follow the gaze. */
function hunt(dt, p) {
  const happened = game.step(dt, p);
  if (happened === "catch") {
    chime(520 + 40 * Math.min(game.caught.length, 12));
    const { x, y } = game.flying.at(-1);
    teach([x, y], .3); // they were looking at it, so every catch makes the next one easier
  } else if (happened) say("The owl scared them off.", 2);
  if (!game.over) return;
  const { caught } = game, n = caught.length, began = now();
  game = null;
  showPanel(n ? `${n} ${n === 1 ? "moth" : "moths"} caught with your eyes` : "They all got away", n ? "" : "Rest the light on one until its ring is full.",
    [["Play again", () => play()], ["Talking board", toBoard], ["Calibrate again", () => calibrate()]]);
  if (!n) return;
  const canvas = Object.assign(document.createElement("canvas"), { className: "caught" }), pen = canvas.getContext("2d");
  panel.prepend(canvas);
  [canvas.width, canvas.height] = [canvas.clientWidth * 2, canvas.clientHeight * 2];
  (function grow() {
    drawCollection(pen, canvas.width, canvas.height, caught, now() - began);
    if (canvas.isConnected && now() - began < 1.5) requestAnimationFrame(grow);
  })();
}

/** A short note. Someone whose eyes are shut can only hear that the button was pressed. */
let sound = null;
function chime(pitch) {
  sound ??= new AudioContext();
  const t = sound.currentTime, tone = new OscillatorNode(sound, { type: "triangle", frequency: pitch }), loud = new GainNode(sound, { gain: 0 });
  loud.gain.linearRampToValueAtTime(.12, t + .01);
  loud.gain.exponentialRampToValueAtTime(.001, t + .35);
  tone.connect(loud).connect(sound.destination);
  tone.start(t);
  tone.stop(t + .4);
}

// ------------------------------------------------- one measurement of the eyes

/** o: eye measurements, or null when there is no face. t: when the picture was taken. */
function sample(o, t) {
  const dt = Math.min(t - sampled, .1);
  sampled = t;
  if (o) lastFace = t;
  if (t - lastFace > .5 && (task || calibration)) say("The camera can't see your face. Come back into the picture.", .6);
  if (o) watchOut(o, t);
  if (kept || t < calm) return;
  if (task) return task.sample(o, t);
  if (!tracker) return;
  const g = tracker.next(o, t);
  if (g) recent = [...recent, o].slice(-15);
  // Whenever the mouse moves, it has the screen to itself for a moment.
  const p = g && t - pointerAt > 1.5 ? toPx(g.point) : null;
  if (t - pointerAt <= 1.5) [cursor, aim] = [null, null];
  if (stage.dataset.view === "game") return void (t - lastFace < .5 && hunt(dt, p ?? (t - pointerAt <= 1.5 ? pointer : null))); // no face: the clock waits
  if (blinking && !board.hidden) blinkPress(p, g);
  else if (board.hidden && t < reading) press(null, t);
  else press(p, t);
  paintAim();
}

/** Press what the gaze rests on. The cursor is pulled onto a button within reach, and keeps to the one it holds. */
function press(p, t) {
  const g = hold.look(t, p, targets());
  if (!g) return;
  [aim, cursor] = [g.box, g.point];
  if (g.pressed) pressed(g.box);
}

/** Light up the button under the gaze; closing both eyes for about half a second presses it. */
function blinkPress(p, g) {
  if (!p) return; // while the eyes are shut, the button stays lit
  [cursor, aim] = snap(p, targets(), 1.5 * cm);
  if (!g.blink || !aim) return;
  chime(660);
  pressed(aim);
}

function pressed(box) {
  teach([box.x + box.w / 2, box.y + box.h / 2], .3); // it may have been the wrong button
  box.el.click();
}

/** Mark the button under the gaze, and how far it is from being pressed. */
function paintAim() {
  lit.filter((el) => el !== aim?.el).forEach((el) => { el.classList.remove("aim"); el.style.removeProperty("--part"); });
  lit = aim ? [aim.el] : [];
  if (!aim) return;
  aim.el.classList.add("aim");
  aim.el.style.setProperty("--part", blinking ? 0 : hold.part);
}

/** They were looking at p, in stage pixels, just now: learn from it. */
function teach(p, weight) {
  if (mode !== "camera" || !calibration || recent.length < 5 || now() - lastFace > .5) return;
  calibration.learn(clean(recent), toCm(p), weight);
  recent = [];
}

function refit() {
  const last = lastTime();
  calibration = new Calibration();
  if (last) calibration.resume(last); // from the same person or not, it helped on real photos
  tracker = new Tracker(calibration.fit(dots));
}

/** Say what is spoiling the view, while it does, but not over and over. */
function watchOut(o, t) {
  const last = hints.at(-1), jolt = !!last && Math.hypot(o.ex - last.ex, o.ey - last.ey) / Math.max(t - last.t, .01) > JOLT;
  hints = [...hints.filter((h) => t - h.t < 8), { t, jolt, ex: o.ex, ey: o.ey, covered: o.eyes.some((eye) => eye.covered > AWAY),
    dark: mean(o.eyes.map((eye) => eye.light ?? 99)) < 20, far: o.d > 85, moved: !!home && !task && Math.hypot(o.ex - home.ex, o.ey - home.ey, o.d - home.d) > 6 }];
  if (t < quietUntil || t - hints[0].t < 3) return;
  const share = (k) => mean(hints.filter((h) => t - h.t < 3).map((h) => +h[k]));
  const words = share("covered") > .5 ? "A reflection hides one of your eyes. Tilt the screen a little." : share("dark") > .8 ? "Your eyes are too dark to see well. Find more light."
    : share("far") > .8 ? "Come a little closer." : mean(hints.map((h) => +h.jolt)) > .1 ? "The screen is shaking, which makes it miss more."
    : share("moved") > .95 ? "You have moved since the calibration. Press Recenter." : "";
  if (!words) return;
  say(words, 5);
  quietUntil = t + 15;
}

// ------------------------------------------------------- opening and closing

function open(next) {
  if (mode) return;
  history.pushState({ live: true }, ""); // so that the browser's Back button closes this and stays on the page
  mode = next;
  document.documentElement.classList.add("busy");
  for (const el of document.querySelectorAll("header.bar, main, footer")) el.inert = true;
  stage.hidden = false;
  measureStage();
  requestAnimationFrame(frame);
}

export function openBoard() {
  open("mouse");
  toBoard();
}

function shut() {
  if (!mode) return;
  mode = null;
  stopCamera();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  forget();
  keys.quiet();
  say("");
  stage.hidden = true;
  document.documentElement.classList.remove("busy");
  for (const el of document.querySelectorAll("header.bar, main, footer")) el.inert = false;
  $("#camera").focus({ preventScroll: true });
}
const close = () => { shut(); if (history.state?.live) history.back(); };
addEventListener("popstate", shut);

// The mouse and a finger work everywhere.
stage.addEventListener("pointermove", (e) => { [pointerAt, pointer] = [now(), [e.clientX, e.clientY]]; });
stage.addEventListener("click", (e) => {
  if (!e.isTrusted) return;
  pointerAt = now();
  if (e.detail) teach([e.clientX, e.clientY], 1); // people look where they click; a key press has no place
});

// ----------------------------------------------------------------- camera

const camera = { stream: null, worker: null, video: $("#me"), busy: false, ready: false, face: null, times: [], seen: 0, wait: 0 };
const HOLD = 1; // s that new advice must stay the same before it is shown
const PATIENCE = 3; // s without a face before the face finder is started again, in case it is the one at fault

class Left extends Error {}

let attempt = 0;
export async function useCamera() {
  open("camera");
  mode = "camera";
  const mine = ++attempt, stale = () => mode !== "camera" || mine !== attempt; // left, or left and asked again
  forget();
  [recent, hints, home] = [[], [], null];
  showPanel(mine > 1 ? "Looking for the camera again…" : "Your browser is asking to use the camera.",
    "Choose Allow. The picture is studied inside this browser and is never sent or saved.", [["Cancel", close]]);
  const patience = new Promise((done) => setTimeout(done, mine > 1 ? 900 : 0)); // long enough to see that it did try
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    if (stale()) return stream.getTracks().forEach((track) => track.stop());
    camera.stream = camera.video.srcObject = stream;
    stream.getVideoTracks()[0].onended = () => { if (mode === "camera") trouble("The camera stopped.", BUSY); };
    await camera.video.play();
    if (stale()) return;
  } catch (e) {
    await patience;
    if (stale()) return;
    return trouble(...({ NotAllowedError: ["The camera is blocked.", BLOCKED], NotFoundError: ["No camera was found.", MISSING],
      NotReadableError: ["The camera is there, but it would not start.", BUSY] }[e.name] ?? ["This browser can't use a camera here.", OLD]));
  }
  [camera.wait, lastFace] = [PATIENCE, -9];
  startFinder();
  setUp();
}

const SYSTEM = "Check that your computer lets this browser use the camera. On a Mac: System Settings, Privacy & Security, Camera. On Windows: Settings, Privacy & security, Camera.";
const BLOCKED = ["Press the camera or settings symbol beside the web address, and choose Allow.", SYSTEM, "Press Try again."];
const MISSING = ["If the camera is a separate one, unplug it and plug it in again.", "Some laptops have a switch or a key that turns the camera off. Check that it is on.", SYSTEM, "Press Try again."];
const BUSY = ["Close other apps that may be using the camera, such as a video call.", "If the camera is a separate one, unplug it and plug it in again.", "Press Try again."];
const OLD = ["Open this page in a recent version of Chrome, Safari, Edge or Firefox.", "Press Try again."];

const byHand = ["Play with the mouse", close];

function trouble(title, steps) {
  stopCamera();
  forget();
  const again = attempt > 1 ? `Tried again at ${new Date().toLocaleTimeString()}, with the same result.` : "";
  showPanel(title, again, [["Try again", useCamera], byHand], { steps });
}

function startFinder() {
  camera.worker?.terminate();
  Object.assign(camera, { busy: false, ready: false, face: null });
  const worker = camera.worker = new Worker("face-worker.js", { type: "module" });
  const broken = (why) => {
    if (camera.worker !== worker) return;
    console.error(why);
    trouble("The part that finds your face did not start.", ["Check your internet connection. It is an 8 MB download.", ...OLD]);
  };
  worker.onerror = (e) => broken(e.message || "it could not load");
  worker.onmessage = ({ data }) => {
    if (camera.worker !== worker) return;
    if (data.error) return broken(data.error);
    if (data.lost) return void setTimeout(() => { if (camera.worker === worker) startFinder(); }, 500);
    if (data.ready) return void ([camera.ready, camera.seen] = [true, now()]);
    camera.busy = false;
    if (data.o) [camera.seen, camera.wait] = [data.t, PATIENCE];
    camera.face = data.o && data;
    camera.times = [...camera.times, data.t].slice(-20);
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

/** No face for a while: perhaps nobody is there, or the face finder has died without saying so. Try a new one, less and
 *  less often. */
function revive() {
  if (!camera.ready || now() - camera.seen < camera.wait) return;
  camera.wait = Math.min(2 * camera.wait, 30);
  startFinder();
}

function stopCamera() {
  camera.stream?.getTracks().forEach((track) => track.stop());
  camera.worker?.terminate();
  Object.assign(camera, { stream: null, worker: null, busy: false, ready: false, face: null, times: [] });
  camera.video.srcObject = null;
  task?.stop();
}

/** Before calibrating: is there a face, enough light, a sensible distance? */
function setUp() {
  showPanel("Getting ready", "", [["Start", () => begin(false)], ["Longer calibration", () => begin(true)]], { picture: true });
  const phone = matchMedia("(pointer: coarse)").matches;
  panel.querySelector(".words").append(Object.assign(document.createElement("p"), { className: "note", textContent:
    `A moth flies from place to place for about 35 seconds. Watch it until it moves on, and the page learns where your eyes point. ${phone ? "Prop up the phone first, so that it stays still. A laptop works better, because its screen is bigger. " : ""}The longer calibration takes 2 minutes and is more exact.` }));
  const buttons = [...panel.querySelectorAll("button")], began = now();
  const small = new OffscreenCanvas(32, 24).getContext("2d", { willReadFrequently: true });
  buttons.forEach((b) => { b.disabled = true; });
  let next = "", since = 0;
  const look = () => {
    if (!buttons[0].isConnected || !camera.stream) return;
    requestAnimationFrame(look);
    const advice = advise(small, now() - began), t = now();
    buttons.forEach((b) => { b.disabled = t - lastFace > HOLD; });
    if (advice[0] !== next) [next, since] = [advice[0], t];
    if (t - since < HOLD) return;
    setPanel(...advice);
  };
  look();
}

/** What the visitor should do before starting: a title and a sentence. */
function advise(small, waited) {
  const { video, face, ready } = camera;
  if (!ready) return ["Getting ready", waited > 5 ? "Downloading the part that finds your face, 8 MB." : ""];
  if (!face) return ["Move into the picture", "The camera can't see your face yet."];
  const { d } = face.o, light = lightOn(face, video, small);
  if (d >= 85) return ["Come a little closer", "Arm's length from the screen works best."];
  if (d <= 22) return ["Move back a little", "Arm's length from the screen works best."];
  return light ? [light, "The camera needs to see your eyes clearly."] : ["Your face is in view", "Sit the way you'd like to stay."];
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
  const lit = mean(skin); // a well-lit face before a white wall is fine, so the face must be dark too
  return lit < 50 ? "Find more light" : lit < 90 && mean(rest) - lit > 70 ? "Turn toward the light" : "";
}

async function begin(full) {
  thorough = full;
  if (!document.fullscreenElement) await stage.requestFullscreen?.().catch(() => {}); // a bigger window is easier to hit
  changedAt = now(); // the new size may only show up a moment later
  calibrate();
}

/** The last calibration for a window of this size, kept in this browser as sums of numbers, or null. */
function lastTime() {
  try {
    const { sums, size } = JSON.parse(localStorage.getItem("eyes"));
    return Calibration.fits(sums) && size.every((v, i) => Math.abs(v - [W, H][i]) < 2) ? sums : null;
  } catch { return null; }
}

function keep() {
  try { localStorage.setItem("eyes", JSON.stringify({ sums: calibration.save(), size: [W, H] })); } catch { /* storage is full or off */ }
}

// ------------------------------------------------------------- calibration

let dot = null; // where the calibration dot is now
let run = 0; // counts calibrations, so that only the newest goes on

/** Send the dot to a spot; after the eyes settle, call take(o, t) until `seconds` of face time have passed. */
function watch(spot, label, seconds, take, settle) {
  return new Promise((done, failed) => {
    let got = 0, start = null, last = null;
    const from = dot ?? at(spot), moving = Math.hypot(from[0] - spot[0] * W, from[1] - spot[1] * H) > 1 ? TRAVEL : 0;
    task = {
      stop: () => failed(new Left()),
      sample(o, t) {
        start ??= t;
        if (o && t - start > settle + moving) {
          take(o, t);
          got += Math.min(t - last, .1); // time without a face does not count
        }
        last = t;
        if (got >= seconds) done();
      },
      draw() {
        const p = ease(start === null ? 0 : (now() - start) / TRAVEL), goal = at(spot);
        dot = [0, 1].map((k) => mix(from[k], goal[k], p));
        drawDot(dot, clip(got / seconds, 0, 1));
        if (label) write(label, goal[1] > H * .6 ? goal[1] - 110 : goal[1] + 110);
      },
    };
    if (stage.dataset.view !== "dots") show("dots");
  });
}

/** Nine dots, then five to test, as in the Mac app; or 50 in two shuffled rounds, then a check of each part of the
 *  screen, with more dots wherever it still misses. */
async function calibrate(note = "") {
  forget();
  const mine = run;
  [home, dots, dot] = [null, [], null];
  say("");
  await steady();
  if (mine !== run || mode !== "camera" || !camera.stream) return;
  calibrating = true;
  measureStage();
  calibratedSize = [W, H];
  let done = 0, total = (thorough ? 2 * GRID.length + CHECK.length : ORDER.length + TEST.length) + 1;
  const count = () => { $("#count").textContent = `${++done} of ${total}`; };
  const collect = async (spot, label, seconds, settle, head = false) => {
    const got = [];
    count();
    await watch(spot, label, seconds, (o) => got.push(o), settle);
    const usual = median(got.map((o) => o.ear)), open = got.filter((o) => o.ear > .7 * usual); // without blinks
    dots.push({ obs: head ? open : clean(open), target: toCm(at(spot)), weight: head ? 5 : 1 });
  };
  try {
    const spots = thorough ? [...shuffle(GRID), ...shuffle(GRID)] : ORDER.map((i) => NINE[i]);
    spots.unshift(...spots.splice(spots.findIndex(([x, y]) => x === .5 && y === .5), 1)); // begin in the middle
    for (const [i, spot] of spots.entries()) {
      const words = i ? thorough && LEAN[i] : `${note} Watch the moth until it moves on.`.trim();
      await collect(spot, words || "", thorough ? .5 : COLLECT, i ? (words ? 2.2 : thorough ? .7 : SETTLE) : 3.5);
    }
    await collect([.5, .5], "Keep watching the moth, and slowly turn your head from side to side.", thorough ? 5 : 3, 2.5, true);
    refit();
    settled(dots.at(-1).obs);
    const errors = new Map(), seen = [];
    let todo = thorough ? CHECK : TEST;
    for (let round = 0; todo.length; round++) {
      for (const [i, spot] of todo.entries()) {
        count();
        const miss = await measure(spot, i ? "" : "A few more, to check how well it went.", seen);
        if (miss !== null) errors.set(spot, miss);
      }
      const usual = median([...errors.values()]);
      todo = thorough && round < 2 ? CHECK.filter((s) => errors.get(s) > Math.max(2, 1.4 * usual)) : [];
      total += 3 * todo.length;
      for (const [i, spot] of todo.entries()) { // the two grid dots nearest each miss, again
        const near = [...GRID].sort((a, b) => Math.hypot(a[0] - spot[0], a[1] - spot[1]) - Math.hypot(b[0] - spot[0], b[1] - spot[1]));
        for (const [j, g] of near.slice(0, 2).entries()) await collect(g, i || j ? "" : "A few more where it missed.", .5, i || j ? .7 : 2.2);
      }
      if (todo.length) refit();
    }
    [task, calibrating] = [null, false];
    if (thorough && seen.length) { // the checks were known dots too; the score above was measured before they were used
      for (const [spot, obs] of seen) dots.push({ obs, target: toCm(at(spot)) });
      refit();
    }
    result(errors, follow([...dots.map(({ obs, target }) => [obs, target]), ...seen.map(([spot, obs]) => [obs, toCm(at(spot))])]));
  } catch (e) {
    if (!(e instanceof Left)) throw e;
  }
}

/** One dot to test: how far off is it, really? Returns cm, or null without a reading. */
async function measure(spot, label, seen) {
  const points = [], obs = [], settle = label ? 2.2 : SETTLE, part = COLLECT / (settle + COLLECT);
  await watch(spot, label, settle + COLLECT, (o, t) => {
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

/** How it went, in a sentence or two. followed: from follow(). */
function result(errors, followed) {
  const again = ["Calibrate again", () => calibrate()];
  if (!errors.size) return showPanel("The camera lost your eyes.", "More light on your face will help.", [again]);
  if (followed < FOLLOWED) {
    forget(); // looks that mean nothing must not press buttons
    showPanel("Your eyes didn't follow the moth.", "The camera saw your eyes, but they did not move along with it, so the page can't tell where you are looking.", [again, byHand],
      { steps: ["Look straight at the moth until it moves on.", "Put more light on your face, and keep reflections off glasses.", "Sit still, about an arm's length from the screen."] });
    return;
  }
  missed = mean([...errors.values()]);
  const middle = toCm([W / 2, H / 2]), guess = mean([...errors.keys()].map((spot) => Math.hypot(...toCm(at(spot)).map((v, k) => v - middle[k]))));
  const verdict = grade(missed, guess), how = `At the end it missed by about ${missed.toFixed(1)} cm.`;
  if (verdict === "useless") return showPanel("It could not follow your eyes well enough.", `${how} More light on your face and less movement will help.`, [again, ["Play anyway", () => play()]]);
  keep();
  if (verdict === "rough") return showPanel("Done, with some trouble", `${how} More light on your face may help.`, [["Catch moths", () => play()], again]);
  play(how);
}

/** Remember how they sit. */
function settled(obs) {
  home = Object.fromEntries(["ex", "ey", "d"].map((k) => [k, median(obs.map((o) => o[k]))]));
}

const goBack = () => (game ? show("game") : toBoard());

/** One dot: teach the calibration how the visitor sits now. */
async function recenter() {
  if (!calibration || task) return;
  const got = [], middle = toCm([W / 2, H / 2]);
  dot = null;
  say("");
  $("#count").textContent = "";
  try {
    await watch([.5, .5], "Look at the moth.", COLLECT, (o) => got.push(o), 1.5);
  } catch { return; }
  task = null;
  const open = clean(got.filter((o) => o.ear > .7 * calibration.ear)), points = open.map((o) => calibration.point(o)).filter(Boolean);
  const miss = points.length > got.length / 3 ? median2(points).map((v, i) => v - middle[i]) : null;
  tracker.restart();
  goBack();
  if (!miss) say("Your eyes looked shut. Try Recenter again.");
  else if (Math.hypot(...miss) > MAX_RECENTER) say("That was too far off to correct. Calibrate again instead.", 6);
  else {
    calibration.learn(open, middle, 3);
    settled(open);
    say("Recentered.");
  }
}

// ---------------------------------------------------------------- the Test

/** Follow the dot for a minute, then show how far off the page was, and why it may be. */
async function test() {
  if (!calibration || task) return;
  const spots = Array.from({ length: 5 }, () => shuffle(ROUND)).flat(), rows = [];
  dot = null;
  try {
    for (const [i, spot] of spots.entries()) {
      const got = [];
      $("#count").textContent = `${i + 1} of ${spots.length}`;
      await watch(spot, i ? "" : "Watch the moth until it moves on.", .7, (o) => { if (o.ear > .7 * calibration.ear) got.push(o); }, i ? .7 : 2);
      if (got.length < 5) continue;
      const goal = toCm(at(spot)), off = (list) => (list.length ? median2(list).map((v, k) => v - goal[k]) : null);
      rows.push({ obs: got, all: off(got.map((o) => calibration.point(o)).filter(Boolean)),
        eyes: [0, 1].map((e) => off(got.map((o) => calibration.each(o)[e]).filter(Boolean))) });
    }
  } catch { return; }
  task = null;
  tracker.restart();
  showReport(rows.filter((r) => r.all));
}

function showReport(rows) {
  const back = ["Back", goBack];
  if (rows.length < 10) return showPanel("The camera lost your eyes.", "More light on your face will help.", [back]);
  const long = (list) => { const v = list.filter(Boolean).map((p) => Math.hypot(...p)); return v.length ? `${median(v).toFixed(1)} cm` : "hidden"; };
  const all = rows.map((r) => r.all), third = Math.ceil(rows.length / 3), [x, y] = median2(all), obs = rows.flatMap((r) => r.obs), percent = (v) => `${Math.round(100 * v)}%`;
  const hidden = (e) => percent(mean(obs.map((o) => +(o.eyes[e].covered > AWAY))));
  const apart = rows.filter((r) => r.eyes[0] && r.eyes[1]).map((r) => [r.eyes[0][0] - r.eyes[1][0], r.eyes[0][1] - r.eyes[1][1]]);
  const spread = (k) => { const v = obs.map((o) => o[k]).sort((a, b) => a - b); return v[Math.floor(.95 * v.length)] - v[Math.floor(.05 * v.length)]; };
  const facts = [["First 20 seconds", long(all.slice(0, third))], ["Last 20 seconds", long(all.slice(-third))],
    ["Without the steady shift", long(all.map((p) => [p[0] - x, p[1] - y]))], // in camera terms, x grows to the visitor's left
    ["Steady shift", `${Math.abs(x).toFixed(1)} ${x > 0 ? "left" : "right"}, ${Math.abs(y).toFixed(1)} ${y > 0 ? "up" : "down"}`],
    ["Left eye", long(rows.map((r) => r.eyes[1]))], ["Right eye", long(rows.map((r) => r.eyes[0]))], ["Eyes disagree by", long(apart)],
    ["Reflections, left", hidden(1)], ["Reflections, right", hidden(0)], ["Light on the eyes", percent(mean(obs.flatMap((o) => o.eyes.map((eye) => eye.light ?? 0))) / 255)],
    ["Distance", `${Math.round(median(obs.map((o) => o.d)))} cm`], ["Head moved", `${Math.hypot(spread("ex"), spread("ey"), spread("d")).toFixed(1)} cm`],
    ["Shakes", percent(mean(hints.map((h) => +h.jolt)))], ["Pictures a second", String(Math.round(19 / (camera.times.at(-1) - camera.times[0])))]];
  const title = `It typically misses by ${long(all)}`, copy = () => navigator.clipboard?.writeText([title, ...facts.map((f) => f.join(": "))].join("\n"))
    .then(() => say("Copied."), () => say("Click Copy with the mouse."));
  showPanel(title, "", [back, ["Copy these numbers", copy]]);
  const list = Object.assign(document.createElement("dl"), { className: "facts" });
  for (const [name, value] of facts) {
    const row = document.createElement("div");
    for (const [tag, textContent] of [["dt", name], ["dd", value]]) row.append(Object.assign(document.createElement(tag), { textContent }));
    list.append(row);
  }
  panel.querySelector(".words").append(list);
}

// ---------------------------------------------------------------- drawing

/** The moth to look at. Its bright middle gives the eyes one exact place to rest; the ring shows how much is done. */
function drawDot([x, y], part) {
  c.save();
  c.translate(x, y);
  drawMoth(c, 2, DOT, .8 + .2 * Math.sin(now() * (part ? 5 : 22)));
  c.restore();
  c.beginPath();
  c.arc(x, y, 6, 0, 7);
  c.fillStyle = "#fff";
  c.fill();
  if (!part) return;
  c.beginPath();
  c.arc(x, y, DOT + 10, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * part);
  [c.lineWidth, c.strokeStyle] = [4, css("--accent")];
  c.stroke();
}

function write(text, y) {
  const size = W < 600 ? 22 : 30, lines = [""];
  c.font = `600 ${size}px Mona, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = css("--ink");
  for (const word of text.split(" ")) {
    if (c.measureText(`${lines.at(-1)} ${word}`).width > Math.min(W * .86, 760)) lines.push("");
    lines.push(`${lines.pop()} ${word}`.trim());
  }
  lines.forEach((line, i) => c.fillText(line, W / 2, y + (y < H / 2 ? i : i - lines.length + 1) * size * 1.25));
}

function frame() {
  if (!mode) return;
  requestAnimationFrame(frame);
  if (sayUntil && now() > sayUntil) say("");
  revive();
  checkSize();
  c.clearRect(0, 0, W, H);
  if (task) task.draw();
  else if (stage.dataset.view === "game") game.draw(c, !!tracker && tracker.lids.since !== null);
  else if (cursor) { // a small ring where the gaze is
    c.beginPath();
    c.arc(...cursor, 9, 0, 7);
    [c.lineWidth, c.strokeStyle] = [3, css("--accent")];
    c.stroke();
  }
}

// --------------------------------------------------------------- controls

$("#stop").onclick = close;
$("#test").onclick = test;
$("#swap").onclick = () => (stage.dataset.view === "game" ? (game = null, toBoard()) : play());
$("#again").onclick = () => calibrate();
$("#recenter").onclick = recenter;
$("#blink").onclick = () => {
  blinking = !blinking;
  toBoard();
};
addEventListener("keydown", (e) => {
  if (!mode || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "Escape") close();
  else if (e.key === "r") recenter();
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && mode === "camera") close();
});

new ResizeObserver(() => {
  const { width, height } = stage.getBoundingClientRect();
  if (!mode || (Math.abs(width - W) < 1 && Math.abs(height - H) < 1)) return;
  changedAt = now();
  measureStage();
}).observe(stage);
