// Records the clip beside "Try it with your camera": the real page, with a simulated person in front of it.
//
//   npm install --no-save playwright-core && npx playwright-core install chromium-headless-shell
//   node demo/record_live.mjs        (needs ffmpeg)
//
// The camera picture is a drawing, and the eye measurements are made up: where the person looks, plus a slow drift,
// jitter and an eyeball that is not quite as the formulas assume. Calibration, tracking and pressing are the page's own.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright-core");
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
  window.lookAt = null; // a button; while there is a dot, they look at that
  window.Worker = class {
    constructor() { setTimeout(() => this.onmessage({ data: { ready: true } }), 100); }
    terminate() { this.gone = true; }
    postMessage({ image, t }) {
      image.close();
      const { task, dot, W, H, cm } = window.peek(), r = window.lookAt?.getBoundingClientRect();
      const [x, y] = (task && dot) || (r && [r.x + r.width / 2, r.y + r.height / 2]) || [W / 2, H / 2];
      const goal = [(W / 2 - x) / cm, -y / cm], head = [1, -9, 55], turn = [.02 + .003 * bell(), .1];
      eye = eye ? eye.map((v, k) => v + .5 * (goal[k] - v)) : goal;
      drift = drift.map((v) => .95 * v + .1 * bell());
      const bend = [1.8 * Math.sin(eye[0] / 6 + eye[1] / 5), 1.8 * Math.sin(eye[0] / 7 - eye[1] / 5 + 1)];
      const [ox, oy] = [0, 1].map((k) => (eye[k] + bend[k] + drift[k] + .5 * bell() - head[k]) / head[2] / 1.15 - .9 * turn[k] + [.01, -.015][k]);
      const eyes = [-1, 1].map((side) => ({ ox: ox + .004 * side, oy, ear: .3, covered: 0, light: 90 }));
      const o = { ex: head[0], ey: head[1], d: head[2], ox, oy, fx: turn[0], fy: turn[1], ear: .3, eyes };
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

const frames = fs.mkdtempSync(path.join(os.tmpdir(), "live-")), browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
  page.on("pageerror", (e) => { throw e; });
  await page.route("**/*", (route) => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html", file = path.join(WEB, name);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
    let body = fs.readFileSync(file);
    if (name === "live.js") body += "\nwindow.peek = () => ({ task, dot, W, H, cm, calibration, camera });";
    return route.fulfill({ body, contentType: TYPES[path.extname(name)] ?? "application/octet-stream" });
  });
  await page.addInitScript(simulate, FPS);
  await page.goto(SITE);

  let shot = 0;
  /** Let time pass, up to `seconds` or until something is true, and keep the frames if asked. */
  const run = async (seconds, { until = "false", keep = true } = {}) => {
    for (let i = 0; i < seconds * FPS; i++) {
      if (await page.evaluate(until)) return true;
      await page.evaluate("step()");
      if (keep) await page.screenshot({ path: path.join(frames, `${String(shot++).padStart(4, "0")}.png`) });
    }
    return false;
  };
  const need = async (seconds, until, keep = true) => { if (!(await run(seconds, { until, keep }))) throw Error(`never happened: ${until}`); };
  const look = (label) => page.evaluate((words) => { window.lookAt = [...document.querySelectorAll("#live button")].find((b) => b.textContent === words && b.getClientRects().length); }, label);

  await page.evaluate("document.querySelector('#camera').click()");
  await need(20, "!!document.querySelector('#panel .btn.main:not(:disabled)') && !!peek().camera.face", false);
  await page.evaluate("document.querySelector('#panel .btn.main').click()");
  await page.waitForTimeout(1000); // the page waits for the new window size by the real clock
  await need(5, "!!peek().task", false);
  await run(1.5);
  await run(2, { keep: false }); // nothing moves here
  await run(5);
  await need(200, "!!peek().calibration && !peek().task", false);
  await run(1);
  await look("Go to the board");
  await need(8, "document.querySelector('#live').dataset.view === 'board'");
  await run(.6);
  await look("I need help");
  await need(8, "document.querySelector('.out').textContent !== 'Your message appears here.'");
  console.log("pressed:", await page.textContent(".out"));
  await page.evaluate("window.lookAt = document.querySelector('.out')");
  await run(1.6);

  const ffmpeg = (...args) => { const { status, error } = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" }); if (status) throw error ?? Error("ffmpeg failed"); };
  const last = path.join(frames, `${String(shot - 1).padStart(4, "0")}.png`);
  ffmpeg("-framerate", String(FPS), "-i", path.join(frames, "%04d.png"), "-c:v", "libx264", "-crf", "24", "-preset", "slow", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-map_metadata", "-1", path.join(WEB, "clips/live.mp4"));
  ffmpeg("-i", last, "-q:v", "4", path.join(WEB, "clips/live.jpg"));
  console.log(`${(shot / FPS).toFixed(1)} s`);
} finally {
  await browser.close();
  fs.rmSync(frames, { recursive: true });
}
