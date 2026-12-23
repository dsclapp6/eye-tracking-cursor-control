import { openBoard, useCamera } from "./live.js";
import { Moths } from "./moths.js";

document.querySelector("#camera").onclick = useCamera;
document.querySelector("#board-only").onclick = openBoard;

// The game on the page itself: the light follows the mouse or a finger, and there is no clock.
const canvas = document.querySelector("#night"), pen = canvas.getContext("2d"), still = matchMedia("(prefers-reduced-motion: reduce)");
let game = null, pointer = null, seen = false, before = 0;

new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = canvas, sharp = Math.min(devicePixelRatio || 1, 2);
  [canvas.width, canvas.height] = [w * sharp, h * sharp];
  pen.setTransform(sharp, 0, 0, sharp, 0, 0);
  game = new Moths(w, h, Math.min(.26 * Math.min(w, h), 190), 46, true);
  if (!seen) game.draw(pen);
}).observe(canvas);

const follow = (e) => { pointer = [e.offsetX, e.offsetY]; };
canvas.addEventListener("pointermove", follow);
canvas.addEventListener("pointerdown", follow);
canvas.addEventListener("pointerleave", () => { pointer = null; });

function frame(t) {
  if (!seen) return;
  requestAnimationFrame(frame);
  const dt = Math.min((t - before) / 1000, .05);
  before = t;
  if (document.documentElement.classList.contains("busy")) return; // the camera version is open
  const near = 1 - Math.exp(-14 * dt);
  if (pointer || !still.matches) game.step(dt, pointer && game.light.map((v, k) => v + (pointer[k] - v) * near));
  game.draw(pen);
}
new IntersectionObserver(([{ isIntersecting }]) => {
  const start = isIntersecting && !seen;
  seen = isIntersecting;
  if (start) requestAnimationFrame(frame);
}).observe(canvas);
