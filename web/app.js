// The page: a pretend desktop and a minigame, steered by simulated eyes, by the mouse, or by a webcam.
import { Calibration, clean, degrees, grade, mean, median } from "./gaze.js";
import { Moths } from "./moths.js";
import { Picker, Tracker } from "./pointer.js";
import { PretendEyes, Visitor, pretend } from "./sim.js";

const $ = (selector) => document.querySelector(selector);
const stage = $("#stage"), desk = $("#desk"), ink = $("#ink"), c = ink.getContext("2d"), card = $("#card");
const FONT = "Familjen, system-ui, sans-serif", ACCENT = "#bc8cff", LAMP = "#ffd66b";
const now = () => performance.now() / 1000;
const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// where to look, as fractions of the window. The test lamps are not calibration lamps, so it cannot replay answers.
const LAMPS = [.08, .5, .92].flatMap((y) => [.06, .5, .94].map((x) => [x, y])), ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5];
const TEST = [[.25, .25], [.75, .3], [.5, .55], [.28, .75], [.72, .75]];
const SETTLE = .8, COLLECT = .7, HEAD = 5; // s, as in the Mac app
const MAX_RECENTER = 5; // cm
const ZOOM = 2.5; // the Mac app uses 6, but these buttons are much bigger

let mode = "demo";    // demo (simulated eyes), mouse or camera
let clicks = "blink"; // or dwell
let W = 0, H = 0, cm = 1; // stage size in pixels, and pixels per centimeter
let tracker, picker, task = null, game = null; // a task (lamps to look at) takes over from the desktop or game
let cursor = null, raws = [], ring = null, lastSample = 0, lastFace = 0, paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let calibration = null, home = null, movedSince = null, calibratedSize = null, missed = 2.5; // cm

// ---------------------------------------------------------------- places

function measureStage() {
  const size = stage.getBoundingClientRect(), sharp = Math.min(devicePixelRatio || 1, 2);
  [W, H] = [size.width, size.height];
  [ink.width, ink.height] = [Math.round(W * sharp), Math.round(H * sharp)];
  c.setTransform(sharp, 0, 0, sharp, 0, 0);
  const touch = matchMedia("(pointer: coarse)").matches;
  // a browser does not know the size of the screen, so use what is typical for phones, tablets and laptops
  const real = touch ? (Math.min(screen.width, screen.height) < 500 ? 62 : 52) : 48;
  cm = mode === "camera" ? real : Math.max(W, H) / 30; // the small stage stands for a 30 cm wide screen
  picker = new Picker(W, H, ZOOM, 2.6 * cm / ZOOM);
  showCloseUp();
}
const toPx = (p) => [clip(W / 2 - p[0] * cm, 0, W - 1), clip(-p[1] * cm, 0, H - 1)];
const toCm = (p) => [(W / 2 - p[0]) / cm, -p[1] / cm];
const at = ([x, y]) => [x * W, y * H];

const showing = (el) => el.getClientRects().length > 0;

/** Everything clickable on the pretend desktop, in stage pixels as if the close-up were shut. */
function boxes() {
  const origin = stage.getBoundingClientRect(), k = picker.open ? picker.zoom : 1, [ox, oy] = picker.region ?? [0, 0];
  return [...desk.querySelectorAll("[data-click]")].filter(showing).map((el) => {
    const r = el.getBoundingClientRect();
    return { el, x: (r.left - origin.left) / k + ox, y: (r.top - origin.top) / k + oy, w: r.width / k, h: r.height / k };
  });
}
const zoomed = ([x, y]) => (picker.open ? [(x - picker.region[0]) * picker.zoom, (y - picker.region[1]) * picker.zoom] : [x, y]);

function showCloseUp() {
  desk.style.transform = picker.open
    ? `scale(${picker.zoom}) translate(${-picker.region[0]}px, ${-picker.region[1]}px)` : "";
}

// -------------------------------------------------------------- messages

let sayUntil = 0;
function say(text, seconds = 3) {
  if ($("#say").textContent !== text) $("#say").textContent = text;
  sayUntil = text ? now() + seconds : 0;
}

/** Show a dialog. buttons: [label, action]; the first is the main one. */
function showCard(title, body, buttons) {
  card.innerHTML = `<h2 id="card-title"></h2>${body}<div class="row"></div>`;
  card.querySelector("h2").textContent = title;
  buttons.forEach(([label, action], i) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.className = i ? "" : "main";
    b.onclick = action;
    card.querySelector(".row").append(b);
  });
  card.hidden = false;
  card.focus({ preventScroll: true });
  showHud();
}
function hideCard() {
  card.hidden = true;
  card.innerHTML = "";
  ink.focus({ preventScroll: true });
}

function showHud() {
  const eyes = mode === "camera" && calibration && !task && card.hidden, set = (id, on) => { $(id).hidden = !on; };
  set("#clicks", !game && card.hidden && (eyes || mode === "mouse"));
  set("#recenter", eyes);
  set("#again", eyes);
  set("#pause", mode === "demo");
  set("#desktop", !!game && card.hidden);
  set("#leave", mode !== "demo");
  $("#clicks").textContent = `Click by: ${clicks === "blink" ? "long blink" : "looking for 1 s"}`;
  $("#pause").textContent = paused ? "Play" : "Pause";
  $("#source").textContent = { demo: "Simulated eyes, not a person", mouse: "Simulated webcam error",
    camera: calibration ? "Your eyes" : "" }[mode];
  stage.className = `${mode} ${mode === "camera" ? "full" : ""} ${task || game ? "dark" : ""}`;
}

// --------------------------------------------------------- pretend desktop

let sound = null;
function note(i) {
  if (mode === "demo") return;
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

function openWindow(name) {
  for (const w of desk.querySelectorAll(".window")) w.hidden = w.id !== name;
}

desk.addEventListener("click", ({ target }) => {
  const b = target.closest("button");
  if (!b) return;
  if (b.dataset.app === "moths") playMoths();
  else if (b.dataset.app) openWindow(b.dataset.app);
  else if ("close" in b.dataset) openWindow(null);
  else if (b.dataset.scene) stage.dataset.scene = b.dataset.scene;
  else if (b.dataset.key) {
    note(+b.dataset.key);
    b.classList.add("lit");
    setTimeout(() => b.classList.remove("lit"), 450);
  }
});

function playMoths() {
  if (mode === "demo") return;
  openWindow(null);
  hideCard();
  // the light reaches twice as far as this visitor's own error, so the game is fair at webcam accuracy
  const beam = Math.min(Math.max(2 * missed, 2.5) * cm, .3 * Math.min(W, H));
  game = new Moths(W, H, beam, clip(cm, 26, 46));
  tracker.restart();
  say("Hold your light on a moth to catch it. Don't stare at the owl.", 4);
  showHud();
}

function toDesktop() {
  game = null;
  hideCard();
  showHud();
}

function gameOver() {
  const { caught, hoots } = game;
  showCard(caught === 1 ? "You caught 1 moth" : `You caught ${caught} moths`,
    `<p>${hoots ? `You stared at the owl ${hoots === 1 ? "once" : `${hoots} times`}.` : "You never stared at the owl."}
     ${mode === "camera" ? "The light was sized to your own measured error." : "That was with simulated webcam error. Your own eyes are the real test."}</p>`,
    [["Play again", playMoths], ["To the desktop", toDesktop]]);
}

// ------------------------------------------------- one measurement of the eyes

/** o: eye measurements, or null when there is no face. t: when the picture was taken. */
function sample(o, t) {
  const dt = Math.min(t - lastSample, .1);
  lastSample = t;
  if (o) lastFace = t;
  const lost = t - lastFace > .5;
  if (mode === "camera" && lost && (calibration || task)) say("I can't see your face", .4);
  if (task) return task.sample(o, t);
  if (!tracker || !card.hidden) return;
  const g = tracker.next(o, t), p = g && toPx(g.point);
  if (g) {
    raws = [...raws, toPx(g.raw)].slice(-12);
    cursor = p;
  }
  if (mode === "camera" && o) noticeMoves(o, t);
  if (game) {
    if (lost) return; // the clock waits for them to come back
    if (game.step(dt, p) === "catch") note(7);
    if (game.over) gameOver();
    return;
  }
  const wasOpen = picker.open;
  const hit = picker.next(t, p, !!g && g[clicks], !!g && g.cancel, boxes());
  showCloseUp();
  if (picker.open !== wasOpen) tracker.restart(); // the picture just changed under their eyes
  if (picker.open !== wasOpen) raws = [];
  if (!hit) return;
  ring = { p: hit.point, t, hit: !!hit.box }; // green only when the click landed on something
  cursor = hit.point;
  if (mode === "demo") visitor.clicked(hit.box?.el);
  hit.box?.el.click();
}

function noticeMoves(o, t) {
  const far = home && Math.hypot(o.ex - home.ex, o.ey - home.ey, o.d - home.d) > 7;
  movedSince = far ? movedSince ?? t : null;
  if (movedSince && t - movedSince > 3) {
    say("You have moved. Press Recenter (R) and look at one lamp.", 4);
    movedSince = t + 12; // don't nag
  }
}

// ---------------------------------------------------------- simulated eyes

const eyes = new PretendEyes();
let pointer = null, blinkAt = -9; // mouse mode: where the visitor points, and when they clicked

const visitor = new class extends Visitor {
  constructor() {
    const open = (app) => ({ app, find: `[data-app=${app}]` }), key = (i) => ({ app: "piano", find: `[data-key="${i}"]` });
    const close = (app) => ({ app, find: `#${app} [data-close]`, close: true }), pick = (s) => ({ app: "scenes", find: `.swatches [data-scene=${s}]` });
    super([open("piano"), key(2), key(4), close("piano"), open("scenes"), pick("dawn"), close("scenes"),
      open("piano"), key(5), key(7), close("piano"), open("scenes"), pick("dusk"), close("scenes")]);
  }

  target() {
    if (this.goal.close && !showing($(this.goal.find))) this.step++; // a stray click already closed it
    const el = $(this.goal.find);
    return showing(el) ? el : $(`[data-app=${this.goal.app}]`);
  }

  clicked(el) { if (el && el === $(this.goal.find)) this.step++; }
}();

function simulate(t) {
  if (mode === "demo") {
    const goal = visitor.target(), box = boxes().find((b) => b.el === goal);
    const [look, shut] = visitor.act(zoomed([box.x + box.w / 2, box.y + box.h / 2]), W, H, t);
    [eyes.look, eyes.shut] = [toCm(look), shut];
  } else {
    eyes.look = toCm(pointer ?? [W / 2, H / 2]);
    eyes.shut = t > blinkAt && t < blinkAt + .45;
  }
  sample(eyes.next(), t);
}

function useMouse() {
  if (mode === "camera") leave();
  mode = "mouse";
  [tracker, calibration, missed, game, pointer] = [new Tracker(pretend), null, 1.8, null, null];
  openWindow(null);
  ink.tabIndex = 0;
  hideCard();
  measureStage();
  showHud();
  say("Point with your mouse or finger: that is where you look. Click to blink.", 6);
  stage.scrollIntoView({ block: "nearest" });
}

ink.addEventListener("pointermove", (e) => { if (mode === "mouse") pointer = [e.offsetX, e.offsetY]; });
ink.addEventListener("pointerdown", (e) => {
  if (mode !== "mouse") return;
  pointer = [e.offsetX, e.offsetY];
  blinkAt = now() + (e.pointerType === "touch" ? .5 : 0); // after a tap, the eyes need time to get there
});

// ----------------------------------------------------------------- camera

const camera = { stream: null, worker: null, video: document.createElement("video"), busy: false, ready: false, face: null, times: [] };
camera.video.muted = camera.video.playsInline = true;

class Left extends Error {}

let attempt = 0;
async function useCamera() {
  if (mode === "camera") return;
  mode = "camera";
  const mine = ++attempt, stale = () => mode !== "camera" || mine !== attempt; // left, or left and asked again
  [tracker, calibration, game, raws, cursor, home] = [null, null, null, [], null, null];
  picker.close();
  openWindow(null);
  measureStage();
  showCard("Waiting for your camera", "<p>Your browser is asking for permission. Pictures are used in memory for a moment and never leave this device.</p>",
    [["Cancel", leave]]);
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    if (stale()) return stream.getTracks().forEach((track) => track.stop());
    camera.stream = camera.video.srcObject = stream;
    stream.getVideoTracks()[0].onended = () => { if (mode === "camera") trouble("The camera stopped", "Another app may have taken it, or it was unplugged."); };
    await camera.video.play();
    if (stale()) return;
  } catch (e) {
    if (stale()) return;
    const why = { NotAllowedError: "The camera is blocked for this page. You can allow it from the icon beside the address.",
      NotFoundError: "I could not find a camera on this device.",
      NotReadableError: "The camera is busy. Close other apps that use it and try again." }[e.name]
      ?? "This browser did not give the page a camera.";
    return trouble("No camera", why);
  }
  startFinder();
  setUp();
}

function trouble(title, why) {
  stopCamera();
  showCard(title, "<p></p><p>You can still try everything with a mouse or finger.</p>", [["Go on without it", useMouse], ["Close", leave]]);
  card.querySelector("p").textContent = why;
}

function startFinder() {
  const worker = camera.worker = new Worker("face-worker.js", { type: "module" });
  const broken = (why) => { if (camera.worker === worker) trouble("The face finder did not start", `It needs a recent browser with WebGL switched on, and an 8 MB download. (${why})`); };
  worker.onerror = (e) => broken(e.message || "it could not load");
  worker.onmessage = ({ data }) => {
    if (camera.worker !== worker) return;
    if (data.error) return broken(data.error);
    if (data.ready) return void (camera.ready = true);
    camera.busy = false;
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

function stopCamera() {
  camera.stream?.getTracks().forEach((track) => track.stop());
  camera.worker?.terminate();
  Object.assign(camera, { stream: null, worker: null, busy: false, ready: false, face: null, times: [] });
  camera.video.srcObject = null;
  task?.stop();
}

function leave() {
  mode = "demo";
  stopCamera();
  if (document.fullscreenElement) document.exitFullscreen();
  [tracker, calibration, game, raws, cursor, ring, task] = [new Tracker(pretend), null, null, [], null, null, null];
  openWindow(null);
  ink.removeAttribute("tabindex");
  hideCard();
  say("");
  measureStage();
  showHud();
  $("#camera").focus({ preventScroll: true });
}

/** Before calibrating: is there a face, enough light, a sensible distance? */
function setUp() {
  showCard("Sit comfortably", `<div class="see"><canvas></canvas></div><progress aria-label="Loading the face finder"></progress>
    <ul><li id="has-face">Getting the face finder ready (about 8 MB, once)</li><li id="has-light">Light on your face</li><li id="has-distance">Distance</li>
    <li id="is-slow" hidden></li>
    <li class="ok">Glasses are fine unless the screen's reflection covers your eyes</li></ul>
    <p>Next: look at nine lamps until each one lights. It takes about 25 seconds.</p>`, [["Light the lamps", begin], ["Cancel", leave]]);
  const start = card.querySelector("button.main"), see = card.querySelector("canvas");
  const small = new OffscreenCanvas(32, 24).getContext("2d", { willReadFrequently: true });
  start.disabled = true;
  const look = () => {
    if (!see.isConnected || mode !== "camera") return;
    requestAnimationFrame(look);
    const { video, face, ready } = camera;
    if (!video.videoWidth) return;
    [see.width, see.height] = [video.videoWidth, video.videoHeight];
    const pen = see.getContext("2d");
    pen.drawImage(video, 0, 0);
    card.querySelector("progress").hidden = ready;
    const mark = (id, ok, text) => {
      const li = $(id);
      li.className = ok === null ? "" : ok ? "ok" : "bad";
      if (li.textContent !== text) li.textContent = text;
    };
    if (ready) mark("#has-face", !!face, face ? "I can see your eyes" : "I can't see a face yet");
    start.disabled = !face;
    if (!face) return;
    pen.fillStyle = pen.strokeStyle = ACCENT;
    pen.lineWidth = see.width / 400;
    face.eyes.forEach(([x, y], i) => { // the iris as a ring, the corners and lids as dots
      pen.beginPath();
      pen.arc(x * see.width, y * see.height, see.width / (i % 5 ? 320 : 90), 0, 7);
      if (i % 5) pen.fill(); else pen.stroke();
    });
    small.drawImage(video, 0, 0, 32, 24);
    const [top, bottom] = [face.brow[1] * 24, face.chin[1] * 24], middle = (face.brow[0] + face.chin[0]) * 16, half = (bottom - top) * .4;
    const { data } = small.getImageData(0, 0, 32, 24), skin = [], rest = [];
    for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) {
      const i = 4 * (32 * y + x), bright = .3 * data[i] + .59 * data[i + 1] + .11 * data[i + 2];
      (y > top && y < bottom && Math.abs(x - middle) < half ? skin : rest).push(bright);
    }
    if (skin.length && rest.length) {
      const [f, r] = [mean(skin), mean(rest)], dark = f < 50, behind = r - f > 70;
      mark("#has-light", !dark && !behind, dark ? "Your face is dark. Turn toward a light" : behind ? "It is brighter behind you. Face the light instead" : "Good light");
    }
    const { times } = camera, rate = (times.length - 1) / (times.at(-1) - times[0]);
    $("#is-slow").hidden = times.length < 20 || rate > 10; // a half-second blink needs several pictures
    mark("#is-slow", false, "This device is slow, so blinks may be missed. You can switch to clicking by looking");
    const { d } = face.o;
    mark("#has-distance", d > 22 && d < 85, d >= 85 ? "Come a bit closer" : d <= 22 ? "Move back a bit" : `About ${Math.round(d / 5) * 5} cm away`);
  };
  look();
}

async function begin() {
  if (!document.fullscreenElement) await stage.requestFullscreen?.().catch(() => {}); // a bigger window is easier to hit
  await new Promise((done) => setTimeout(done, 500)); // until the new size has settled
  if (mode === "camera") calibrate();
}

// ------------------------------------------------------------- calibration

/** Show a lamp; after the eyes settle, call take(o, t) until `seconds` of face time have passed. */
function watch(spot, label, seconds, take, settle, lit = [], words = "") {
  return new Promise((done, failed) => {
    let got = 0, start = null, last = null, seen = false;
    task = {
      stop: () => failed(new Left()),
      sample(o, t) {
        start ??= t;
        seen = !!o;
        if (o && t - start > settle) {
          take(o, t);
          got += Math.min(t - last, .1); // time without a face does not count
        }
        last = t;
        if (got >= seconds) done();
      },
      draw() {
        c.fillStyle = "#17122b";
        c.fillRect(0, 0, W, H);
        c.strokeStyle = "#4a3a78";
        c.lineWidth = 2;
        c.beginPath();
        lit.forEach((p) => c.lineTo(...at(p)));
        c.stroke();
        lit.forEach((p) => disc(at(p), 5, LAMP));
        const [x, y] = at(spot), left = start === null ? 1 : Math.max(0, 1 - (now() - start) / (settle || SETTLE));
        disc([x, y], 10 + 24 * left, seen ? LAMP : "#6f6390");
        disc([x, y], 3, "#17122b");
        if (got) circle([x, y], 24, LAMP, 4, got / seconds);
        c.fillStyle = "#f1ecfb";
        c.textAlign = "center";
        const below = y > H * .7 ? y - 70 : y + 76;
        wrap(label, clip(x, W * .3, W * .7), below, Math.min(W * .8, 620), W < 600 ? 19 : 24);
        if (words) wrap(words, W / 2, H - 28, W * .9, 17);
      },
    };
    showHud();
  });
}

async function calibrate() {
  [game, calibration, tracker] = [null, null, null];
  picker.close();
  openWindow(null);
  hideCard();
  measureStage();
  const samples = [], lit = [];
  try {
    for (const [group, i] of [...ORDER, 4].entries()) {
      const head = group === 9, got = [];
      const label = head ? "Keep looking at the lamp while you slowly turn your head a little: left, right, up, down"
        : group === 0 ? "Look at each lamp until it moves" : "";
      await watch(LAMPS[i], label, head ? HEAD : COLLECT, (o) => got.push(o), head || group === 0 ? 2 : SETTLE, lit);
      if (!head) lit.push(LAMPS[i]);
      const usual = median(got.map((o) => o.ear)), open = got.filter((o) => o.ear > .7 * usual); // without blinks
      for (const o of head ? open : clean(open)) samples.push({ o, target: toCm(at(LAMPS[i])), group });
    }
    calibration = new Calibration(samples);
    tracker = new Tracker(calibration);
    home = Object.fromEntries(["ex", "ey", "d"].map((k) => [k, median(samples.map((s) => s.o[k]))]));
    calibratedSize = [W, H];
    await test();
  } catch (e) {
    if (!(e instanceof Left)) throw e;
  }
}

/** Five new lamps: how far off is it, really? */
async function test() {
  const results = [];
  for (const spot of TEST) {
    const seen = [];
    await watch(spot, results.length ? "" : "Now five more, to measure your error", SETTLE + COLLECT, (o, t) => {
      const g = tracker.next(o, t);
      if (g) seen.push([...g.point, o.ex, o.ey, o.d]);
    }, 0);
    const used = seen.slice(-Math.max(1, Math.floor(seen.length * COLLECT / (SETTLE + COLLECT))));
    if (!seen.length) continue;
    const point = [0, 1].map((k) => mean(used.map((s) => s[k]))), goal = toCm(at(spot));
    results.push({ spot, point, cm: Math.hypot(point[0] - goal[0], point[1] - goal[1]),
      deg: degrees(point, goal, [2, 3, 4].map((k) => median(used.map((s) => s[k])))) });
  }
  task = { stop() {}, sample() {}, draw() { drawResults(results); } };
  if (!results.length) {
    return showCard("I lost your eyes", "<p>None of the five lamps gave a usable reading. Check the light on your face and try again.</p>",
      [["Calibrate again", calibrate], ["Leave", leave]]);
  }
  missed = mean(results.map((r) => r.cm));
  const middle = toCm([W / 2, H / 2]);
  const guess = mean(results.map(({ spot }) => Math.hypot(...toCm(at(spot)).map((v, k) => v - middle[k]))));
  const verdict = grade(missed, guess), poor = verdict === "useless" || verdict === "rough", go = (action) => () => { task = null; action(); };
  const buttons = [["Catch moths", go(playMoths)], ["Open the desktop", go(toDesktop)], ["Calibrate again", calibrate]];
  showCard("Your error", `<p class="big">${missed.toFixed(1)} cm</p>
    <p>On average I was off by about ${missed.toFixed(1)} cm on your screen, or ${mean(results.map((r) => r.deg)).toFixed(1)}° of eye movement.
    The browser can't tell how big your screen is, so this assumes a typical one.</p>
    <p>Always guessing the middle of this screen would miss by ${guess.toFixed(1)} cm. ${{
      useless: "So I could not really follow your eyes. More light on your face, less glare on glasses and coming closer can help. Then calibrate again.",
      rough: "So that is rough. More light on your face, less glare on glasses and a steady head all help.",
      normal: "So I can follow your eyes about as well as a webcam usually allows.",
      good: "So that is very good for a webcam." }[verdict]}</p>`,
    poor ? [buttons[2], buttons[0], buttons[1]] : buttons);
}

/** One lamp: shift the calibration to fit how the visitor sits now. */
async function recenter() {
  if (!calibration || task || !card.hidden) return;
  const got = [];
  try {
    await watch([.5, .5], "Look at the lamp", COLLECT, (o) => got.push(o), 1.5);
  } catch { return; }
  task = null;
  picker.close();
  const open = got.filter((o) => o.ear > .7 * calibration.ear);
  const shift = open.length > got.length / 2 ? calibration.miss(clean(open), toCm([W / 2, H / 2])) : null;
  if (!shift) say("Your eyes looked shut, so nothing changed. Try again.");
  else if (Math.hypot(...shift) > MAX_RECENTER) say("That was too far off, so nothing changed. Try again, or calibrate.", 4);
  else {
    calibration.offset = calibration.offset.map((v, i) => v + shift[i]);
    home = Object.fromEntries(["ex", "ey", "d"].map((k) => [k, median(open.map((o) => o[k]))]));
    say("Recentered");
  }
  tracker.restart();
  hideCard();
  showHud();
}

// ---------------------------------------------------------------- drawing

function disc([x, y], r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fillStyle = color;
  c.fill();
}

function circle([x, y], r, color, width, part = 1) {
  c.beginPath();
  c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(part, 1));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function wrap(text, x, y, width, size) {
  c.font = `600 ${size}px ${FONT}`;
  const lines = [""];
  for (const word of text.split(" ")) {
    if (c.measureText(`${lines.at(-1)} ${word}`).width > width) lines.push("");
    lines.push(`${lines.pop()} ${word}`.trim());
  }
  lines.forEach((line, i) => c.fillText(line, x, y + i * size * 1.3));
}

const ARROW = new Path2D("M0 0v31l8-7 5 12 6-3-5-11h11z");

function drawDesk(t) {
  raws.forEach((p) => { disc(p, 6, "#fff"); disc(p, 4.5, "#8250df"); });
  if (picker.open) {
    c.strokeStyle = LAMP;
    c.lineWidth = 8;
    c.strokeRect(0, 0, W, H);
    if (picker.box) {
      const { x, y, w, h } = picker.box;
      c.lineWidth = 6;
      c.strokeRect(...zoomed([x, y]), w * picker.zoom, h * picker.zoom);
    }
    const hint = clicks === "blink" ? "Close-up: one more long blink clicks" : "Close-up: look for 1 s more to click";
    c.font = `600 17px ${FONT}`;
    c.textAlign = "center";
    const wide = c.measureText(hint).width + 32;
    c.fillStyle = LAMP;
    c.fillRect((W - wide) / 2, H - 44, wide, 44);
    c.fillStyle = "#1d1533";
    c.fillText(hint, W / 2, H - 16);
  }
  if (ring && t - ring.t < 1) {
    circle(ring.p, 14 + 50 * (t - ring.t), "#fff", 8);
    circle(ring.p, 14 + 50 * (t - ring.t), ring.hit ? "#1a9c5b" : "#6f6390", 4);
  }
  const p = picker.open && picker.aim ? zoomed(picker.aim) : cursor;
  if (!p) return;
  if (clicks === "dwell" && tracker.dwell.part > .2) circle(p, 24, LAMP, 5, tracker.dwell.part);
  c.save();
  c.translate(...p);
  c.fillStyle = "#17122b";
  c.strokeStyle = "#fff";
  c.lineWidth = 4;
  c.lineJoin = "round";
  c.stroke(ARROW);
  c.fill(ARROW);
  c.translate(44, 14); // a small eye beside the cursor shows when the blink is seen
  c.lineWidth = 3;
  const shut = tracker.blink.closed;
  disc([0, 0], 15, shut ? LAMP : "#f5f2fa");
  c.strokeStyle = "#17122b";
  c.beginPath();
  if (shut) c.arc(0, -5, 9, .5, Math.PI - .5);
  else c.ellipse(0, 0, 10, 6, 0, 0, 7);
  c.stroke();
  if (!shut) disc([0, 0], 4, "#8250df");
  c.restore();
}

function drawResults(results) {
  c.fillStyle = "#17122b";
  c.fillRect(0, 0, W, H);
  for (const { spot, point } of results) {
    const a = at(spot), b = toPx(point);
    c.strokeStyle = "#6f6390";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(...a);
    c.lineTo(...b);
    c.stroke();
    circle(a, 13, LAMP, 3);
    disc(b, 7, ACCENT);
  }
}

let visible = true, lastDraw = 0;
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(stage);

function frame() {
  requestAnimationFrame(frame);
  const t = now();
  if (!visible && mode !== "camera") return;
  if (mode !== "camera" && !(mode === "demo" && paused) && t - lastDraw > .03) {
    lastDraw = t;
    simulate(t);
  }
  if (sayUntil && t > sayUntil) say("");
  c.clearRect(0, 0, W, H);
  if (task) task.draw();
  else if (game) {
    game.draw(c, FONT);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.font = `700 26px ${FONT}`;
    c.fillText(`${game.caught} caught    ${Math.max(0, Math.ceil(game.left))} s`, W / 2, H - 22);
  } else if (tracker) drawDesk(t);
}

// --------------------------------------------------------------- controls

$("#camera").onclick = useCamera;
$("#mouse").onclick = useMouse;
$("#leave").onclick = leave;
$("#desktop").onclick = toDesktop;
$("#again").onclick = calibrate;
$("#recenter").onclick = recenter;
$("#pause").onclick = () => { paused = !paused; showHud(); };
$("#clicks").onclick = () => { clicks = clicks === "blink" ? "dwell" : "blink"; showHud(); };

addEventListener("keydown", (e) => {
  if (mode === "demo" || e.metaKey || e.ctrlKey || e.altKey) return;
  const onButton = e.target.closest?.("button"), step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (e.key === "Escape") leave();
  else if (e.key === "c") $("#clicks").click();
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

document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && mode === "camera") leave(); });

new ResizeObserver(() => {
  const size = stage.getBoundingClientRect();
  if (Math.abs(size.width - W) < 1 && Math.abs(size.height - H) < 1) return;
  measureStage();
  if (game) toDesktop();
  // a phone's address bar changes only the height, at the bottom, and that moves nothing
  const changed = calibratedSize && (Math.abs(W - calibratedSize[0]) > 1 || Math.abs(H - calibratedSize[1]) > 120);
  if (mode === "camera" && changed && calibration && !task) {
    showCard("The window changed size", "<p>Your calibration fits the old size, so the cursor would be off.</p>",
      [["Calibrate again", calibrate], ["Leave", leave]]);
  }
}).observe(stage);

tracker = new Tracker(pretend);
measureStage();
showHud();
frame();
