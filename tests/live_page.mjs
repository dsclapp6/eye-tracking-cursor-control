// Runs the page from the first click to a caught moth and a button pressed with shut eyes, without opening any camera:
//
//   npm install --no-save playwright-core && npx playwright-core install chromium-headless-shell
//   node tests/live_page.mjs [folder for pictures]
//
// The browser is given a drawn picture and made-up measurements, so this checks the page's logic. It says nothing about
// how well the page follows real eyes.
import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const { chromium } = createRequire(process.env.PLAYWRIGHT ?? import.meta.url)("playwright-core");
const WEB = path.join(import.meta.dirname, "../web"), SITE = "http://localhost/", FPS = 25;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

/** Runs in the page before its own code: a clock that moves one video frame at a time, a drawn camera, made-up eyes. */
function simulate(fps) {
  let clock = 1000, queue = [], seed = 7, eye = null, drift = [0, 0];
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const bell = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  performance.now = () => clock;
  Math.random = random;
  window.requestAnimationFrame = HTMLVideoElement.prototype.requestVideoFrameCallback = (f) => queue.push(f);
  window.step = async () => {
    clock += 1000 / fps;
    const due = queue;
    queue = [];
    due.forEach((f) => f(clock, { mediaTime: 0 }));
    await new Promise((done) => setTimeout(done, 12)); // for the picture to reach the made-up face finder
  };
  speechSynthesis.getVoices = () => [{ localService: true, default: true, lang: "en" }];
  speechSynthesis.speak = () => {};
  window.SpeechSynthesisUtterance = class {};
  window.lookAt = null; // a button, or "moth"; while there is a dot, that
  window.shut = false;
  window.notes = 0;
  const { start } = OscillatorNode.prototype;
  OscillatorNode.prototype.start = function (t) { window.notes++; start.call(this, t); };
  window.Worker = class {
    constructor() { setTimeout(() => this.onmessage({ data: { ready: true } }), 100); }
    terminate() { this.gone = true; }
    postMessage({ image, t }) {
      image.close();
      const { task, dot, W, H, cm, game } = window.peek(), m = window.lookAt === "moth" && game && game.moths.reduce((a, b) => (b.held > a.held ? b : a)), r = window.lookAt?.getBoundingClientRect?.();
      const [x, y] = (task && dot) || (m && [m.x, m.y]) || (r && [r.x + r.width / 2, r.y + r.height / 2]) || [W / 2, H / 2];
      const goal = [(W / 2 - x) / cm, -y / cm], head = [1, -9, 55], turn = [.02 + .003 * bell(), .1];
      eye = eye ? eye.map((v, k) => v + .5 * (goal[k] - v)) : goal;
      drift = drift.map((v) => .95 * v + .1 * bell());
      const bend = [1.8 * Math.sin(eye[0] / 6 + eye[1] / 5), 1.8 * Math.sin(eye[0] / 7 - eye[1] / 5 + 1)];
      const [ox, oy] = [0, 1].map((k) => (eye[k] + bend[k] + drift[k] + .5 * bell() - head[k]) / head[2] / 1.15 - .9 * turn[k] + [.01, -.015][k]);
      const eyes = [-1, 1].map((side) => ({ ox: ox + .004 * side, oy, ear: window.shut ? .15 : .3, covered: 0, light: 90 }));
      const o = { ex: head[0], ey: head[1], d: head[2], ox, oy, fx: turn[0], fy: turn[1], ear: window.shut ? .15 : .3, lids: window.shut ? .6 : .2, eyes };
      queueMicrotask(() => this.gone || this.onmessage({ data: { t, o, eyes: [], brow: [.5, .25], chin: [.5, .75] } }));
    }
  };
  navigator.mediaDevices.getUserMedia = async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 }), pen = canvas.getContext("2d");
    const oval = (x, y, w, h, color) => { pen.fillStyle = color; pen.beginPath(); pen.ellipse(x, y, w, h, 0, 0, 7); pen.fill(); };
    setInterval(() => {
      pen.fillStyle = "#dfe3e4";
      pen.fillRect(0, 0, 640, 480);
      oval(320, 480, 200, 110, "#8d979b");
      oval(320, 235, 110, 145, "#b4bcbf");
      for (const x of [275, 365]) { oval(x, 215, 24, 13, "#fff"); oval(x, 215, 11, 11, "#17191a"); }
    }, 30);
    return canvas.captureStream(30);
  };
}

const pictures = process.argv[2], browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  for (const [name, viewport] of [["laptop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const file = new URL(route.request().url()).pathname.slice(1) || "index.html", full = path.join(WEB, file);
      if (!fs.existsSync(full)) return route.fulfill({ status: 404 });
      let body = fs.readFileSync(full);
      if (file === "live.js") body += "\nwindow.peek = () => ({ task, dot, W, H, cm, calibration, camera, game });";
      return route.fulfill({ body, contentType: TYPES[path.extname(file)] ?? "application/octet-stream" });
    });
    await page.addInitScript(simulate, FPS);
    await page.goto(SITE);
    const run = async (seconds, until = "false") => {
      for (let i = 0; i < seconds * FPS; i++) {
        if (await page.evaluate(until)) return true;
        await page.evaluate("step()");
      }
      return false;
    };
    const need = async (seconds, until) => assert(await run(seconds, until), `${name}: never happened: ${until}`);
    const shoot = (what) => pictures && page.screenshot({ path: path.join(pictures, `${name}-${what}.png`) });
    const view = (which) => `document.querySelector('#live').dataset.view === '${which}'`;
    const look = (label) => page.evaluate((words) => { window.lookAt = [...document.querySelectorAll("#live button")].find((b) => b.textContent === words && b.getClientRects().length); }, label);

    await run(1);
    await shoot("1-page");
    await page.evaluate("document.querySelector('#camera').click()");
    await need(20, "!!document.querySelector('#panel .btn.main:not(:disabled)') && !!peek().camera.face");
    await run(2);
    await shoot("2-ready");
    await page.evaluate("document.querySelector('#panel .btn.main').click()");
    await page.waitForTimeout(1000); // the page waits for the new window size by the real clock
    await need(5, "!!peek().task");
    const from = await page.evaluate("performance.now()");
    await run(4);
    await shoot("3-calibrating");
    await need(200, "!!peek().calibration && !peek().task");
    console.log(name, "calibrated in", Math.round((await page.evaluate("performance.now()") - from) / 1000), "s");
    if (!(await page.evaluate(view("game")))) {
      await look("Catch moths");
      await need(8, view("game"));
    }
    await page.evaluate("window.lookAt = 'moth'");
    await need(20, "peek().game.caught.length >= 3");
    await run(.5);
    await shoot("4-playing");
    await need(60, view("panel"));
    await run(1.6);
    await shoot("5-over");
    console.log(name, await page.textContent("#panel h2"));
    await look("Talking board");
    await need(8, view("board"));

    await page.evaluate("document.querySelector('#blink').click()"); // press by closing the eyes
    const out = () => page.textContent(".out"), press = async (label, seconds) => {
      await look(label);
      await run(1.5);
      await page.evaluate("window.shut = true");
      await run(seconds);
      await page.evaluate("window.shut = false");
      await run(.6);
    };
    await press("No", .2);
    assert.equal(await out(), "Your message appears here.", "an ordinary blink pressed something");
    for (const [label, seconds] of [["Yes", .9], ["No", 1.2], ["I need help", 2.5]]) {
      await press(label, seconds);
      assert.equal(await out(), label, `eyes shut for ${seconds} s on ${label}`);
    }
    await shoot("6-board");
    assert(await page.evaluate("notes > 5"), "no sounds");
    await page.evaluate("document.querySelector('#stop').click()");
    assert(await page.evaluate("document.querySelector('#live').hidden && !peek().camera.stream"), "the camera is still on");
    assert.equal(await page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, "too wide");
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("ok  calibration, moths, and pressing by closing the eyes, on both screen sizes");
} finally {
  await browser.close();
}
