// The demo without a camera: people looked at known dots, and these are the answers demo/make_clips.py worked out.
import { HOME } from "./board.js";
import { makePlayer } from "./player.js";

const $ = (selector) => document.querySelector(selector);
const CLIPS = { smiling: "Smiling", glasses: "Glasses", daylight: "Daylight", moving: "Moving" };
const DOTS = Array.from({ length: 21 }, (_, i) => [(i % 7 + .5) / 7, (Math.floor(i / 7) + .5) / 3]);
const EDGE = (dot) => Math.floor(dot / 7) === 1; // the middle row, on the edge between the two rows of buttons
/** Which of the board's six buttons a point is on, when they fill the screen. */
const button = ([x, y]) => Math.min(Math.max(Math.floor(x * 3), 0), 2) + 3 * Math.min(Math.max(Math.floor(y * 2), 0), 1);
const wrong = ({ dot, answer }) => button(answer) !== button(DOTS[dot]);
const WIDE = 32, HIGH = 18; // cm, the screen the answers assume
const css = getComputedStyle(document.documentElement), SEEN = css.getPropertyValue("--seen"), TRUE = css.getPropertyValue("--true");
const map = $("#map"), pen = map.getContext("2d");

/** Match the canvas to its size on the page. */
new ResizeObserver(() => {
  const sharp = Math.min(devicePixelRatio || 1, 2);
  [map.width, map.height] = [Math.round(map.clientWidth * sharp), Math.round(map.clientHeight * sharp)];
  pen.setTransform(sharp, 0, 0, sharp, 0, 0);
  drawn = "";
}).observe(map);

let looks = [], drawn = "", board = true; // board: show the buttons
let sizing = false, misses = null;           // sizing: every answer around one button, to see how big it has to be
const shown = () => (board ? looks.filter(({ dot }) => !EDGE(dot)) : looks);
const off = (miss) => `${(miss * WIDE).toFixed(1)} cm`;
const words = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

function disc(x, y, r, color) {
  pen.beginPath();
  pen.arc(x, y, r, 0, 7);
  pen.fillStyle = color;
  pen.fill();
}

/** One look a second. The pointer glides from the last answer to this one, as eyes do, and then rests on it. */
function draw(t) {
  if (sizing) return target();
  if (!looks.length) return;
  const i = Math.min(Math.floor(t), looks.length - 1), { dot, answer, miss } = looks[i];
  const p = Math.min((t - i) / .2, 1), from = looks[Math.max(i - 1, 0)].answer, all = $("#all").checked;
  const { paused } = player.video, state = `${i} ${p} ${all} ${board} ${paused}`;
  if (state === drawn) return;
  drawn = state;

  const [w, h] = [map.clientWidth, map.clientHeight];
  const unit = Math.max(w / 640, .85), at = ([x, y]) => [x * w, y * h], goal = at(DOTS[dot]);
  const now = at([0, 1].map((k) => from[k] + (answer[k] - from[k]) * p * (2 - p)));
  pen.clearRect(0, 0, w, h);
  if (board) keys(looks[i], w, h);
  else DOTS.forEach((q) => disc(...at(q), 5 * unit, "#aeb4b6"));
  if (all) {
    pen.lineWidth = 1.5;
    pen.strokeStyle = "#9dbce0";
    for (const look of shown()) {
      pen.beginPath();
      pen.moveTo(...at(DOTS[look.dot]));
      pen.lineTo(...at(look.answer));
      pen.stroke();
      disc(...at(look.answer), 4 * unit, "#9dbce0");
    }
  }
  pen.lineWidth = 2;
  pen.strokeStyle = SEEN;
  pen.beginPath();
  pen.moveTo(...goal);
  pen.lineTo(...now);
  pen.stroke();
  pen.beginPath();
  pen.arc(...goal, 13 * unit, 0, 7);
  pen.lineWidth = 3.5;
  pen.strokeStyle = TRUE;
  pen.stroke();
  disc(...now, 9 * unit, SEEN);
  words("#miss", !board ? off(miss) : EDGE(dot) ? "Not counted" : wrong(looks[i]) ? "Wrong button" : "Right button");
  words("#story", paused ? story(looks[i]) : board ? "The middle row of dots lies between two rows of buttons, so those 7 looks don't count." : "Each dot is a place this person looked at. Click one to see that look.");
}

/** All answers from all eight people, placed around the middle of one square button of the chosen size. */
function target() {
  const size = +$("#size").value, state = `size ${size} ${map.width}`;
  if (state === drawn || !misses) return;
  drawn = state;
  const [w, h] = [map.clientWidth, map.clientHeight], cm = w / WIDE, half = size / 2 / WIDE * 1000;
  const inside = ([x, y]) => Math.abs(x) <= half && Math.abs(y) <= half;
  pen.clearRect(0, 0, w, h);
  const across = Math.floor(WIDE / size), down = Math.floor(HIGH / size), side = size * cm;
  pen.lineWidth = 1; pen.strokeStyle = "#d3d8da"; // the other buttons of this size that would fit on the screen
  const [left, top] = [(w - side) / 2 - Math.floor((across - 1) / 2) * side, (h - side) / 2 - Math.floor((down - 1) / 2) * side];
  for (let i = 0; i < across; i++) for (let j = 0; j < down; j++) pen.strokeRect(left + i * side + 2, top + j * side + 2, side - 4, side - 4);
  pen.fillStyle = "#e3ecf7"; pen.fillRect((w - side) / 2, (h - side) / 2, side, side);
  for (const m of misses.misses) disc(w / 2 + m[0] / 1000 * w, h / 2 + m[1] / 1000 * w, Math.max(w / 300, 1.6), inside(m) ? SEEN : "#c2410c");
  pen.lineWidth = 3; pen.strokeStyle = TRUE; pen.strokeRect((w - side) / 2, (h - side) / 2, side, side);
  const far = misses.misses.map(([x, y]) => Math.hypot(x, y) / 1000).sort((a, b) => a - b), typical = far[far.length >> 1];
  const all = misses.misses.length + misses.none, hit = misses.misses.filter(inside).length;
  words("#size-of", `${size} cm`);
  words("#miss", off(typical));
  words("#usual", `${Math.round(hit / all * 100)}% (${hit} of ${all})`);
  words("#right", `${across * down}`);
}

/** What happened in one look, in words. */
function story({ dot, answer, miss }) {
  const [x, y] = DOTS[dot], right = (answer[0] - x) * WIDE, down = (answer[1] - y) * HIGH, near = Math.max(Math.abs(right), Math.abs(down)) / 2;
  const ways = [Math.abs(down) > near && (down > 0 ? "down" : "up"), Math.abs(right) > near && (right > 0 ? "right" : "left")].filter(Boolean).join(" and ");
  const landed = `The answer landed ${off(miss)} ${/^(left|right)/.test(ways) ? "to the " : ""}${ways}`;
  if (!board) return `They looked at the ringed dot. ${landed}.`;
  if (EDGE(dot)) return "This dot lies between two rows of buttons, so this look doesn't count.";
  const edge = Math.min(Math.abs(x - 1 / 3), Math.abs(x - 2 / 3)) * WIDE < 1.5;
  return `They looked ${edge ? "near the edge of" : "at"} “${HOME[button([x, y])]}”. ${landed}, ${wrong({ dot, answer }) ? "on" : "still on"} “${HOME[button(answer)]}”.`;
}

/** The board's buttons. The one the answer lands on is filled, and the one the person looked at has a dark edge. */
function keys({ dot, answer }, w, h) {
  pen.font = `600 ${Math.max(w / 32, 14)}px Mona, sans-serif`;
  [pen.textAlign, pen.textBaseline] = ["center", "middle"];
  HOME.forEach((label, k) => {
    const [x, y, wide, high] = [(k % 3) * w / 3 + 3, Math.floor(k / 3) * h / 2 + 3, w / 3 - 6, h / 2 - 6], counts = !EDGE(dot);
    pen.fillStyle = counts && k === button(answer) ? "#c3d5ec" : "#fff";
    pen.fillRect(x, y, wide, high);
    [pen.lineWidth, pen.strokeStyle] = counts && k === button(DOTS[dot]) ? [4, TRUE] : [1, "#aeb4b6"];
    pen.strokeRect(x, y, wide, high);
    pen.fillStyle = TRUE;
    pen.fillText(label, x + wide / 2, h * (k < 3 ? .36 : .64)); // clear of the dots
  });
}

// The recording and the camera version have keys of their own, which are not for this clip.
const tour = $("#tour");
addEventListener("keydown", (e) => {
  if (["ArrowLeft", "ArrowRight", " "].includes(e.key) && (e.target === tour || document.documentElement.classList.contains("busy"))) e.stopImmediatePropagation();
});
const player = makePlayer({ video: $("#video"), controls: $("#controls"), fps: 1, draw });
export const pause = () => [player.video, tour].forEach((video) => video.pause());

const worst = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Show the worst answer", onclick() {
  if (!looks.length) return;
  pause();
  const bad = (look) => look.miss + (board && wrong(look) ? 1 : 0); // a wrong button is worse than any miss
  player.seek(looks.indexOf(shown().reduce((a, b) => (bad(b) > bad(a) ? b : a))) + .5);
  $(".pair").scrollIntoView({ block: "nearest" }); // the button is below it, so part of it may be out of sight
} });
$("#controls").append(worst);

map.addEventListener("click", ({ offsetX: x, offsetY: y }) => {
  if (sizing) return;
  const near = looks.map(({ dot }) => Math.hypot(DOTS[dot][0] * map.clientWidth - x, DOTS[dot][1] * map.clientHeight - y));
  if (!near.length) return;
  pause();
  player.seek(near.indexOf(Math.min(...near)) + .5);
});

async function choose(name) {
  document.querySelectorAll("#clips button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.clip === name));
  try {
    const [got, ready] = await Promise.all([fetch(`clips/${name}.json`).then((r) => { if (!r.ok) throw Error(r.status); return r.json(); }), player.load(`clips/${name}.mp4`)]);
    if (!ready) return; // another clip was chosen meanwhile
    [looks, drawn] = [got.looks, ""];
  } catch (e) {
    console.error(e);
    return words("#usual", "This clip did not load. Choose it again.");
  }
  sum();
}

/** The words under the demo, for the clip and the view chosen. */
function sum() {
  const set = shown(), misses = looks.map((l) => l.miss).sort((a, b) => a - b), good = set.filter((l) => !wrong(l)).length;
  const nearest = looks.filter(({ dot, answer }) => {
    const far = DOTS.map(([x, y]) => Math.hypot((x - answer[0]) * 16, (y - answer[1]) * 9));
    return far.indexOf(Math.min(...far)) === dot;
  });
  if (sizing) {
    words("#miss-of", "Typical miss"); words("#usual-of", "Looks that land inside"); words("#right-of", "Buttons that fit on the screen");
    words("#story", "Every look by all eight people, moved so that the dot they looked at is the middle of the button.");
    words("#about", "Bigger buttons catch more looks, but fewer of them fit. The sizes are for a screen 32 cm wide. Each look here is a single photo. The live version waits for a steady look before it presses anything.");
    return;
  }
  words("#all-of", `All ${set.length} answers`);
  for (const [id, name, value] of board
    ? [["#miss", "This look"], ["#usual", "The right button in this clip", `${good} times out of ${set.length}`], ["#right", "The right button for all eight people", "91% of looks"]]
    : [["#miss", "This answer is off by"], ["#usual", "Typical for this clip", `${off(misses[10])} on a ${WIDE} cm wide screen`], ["#right", "The nearest dot was the right one", `${nearest.length} times out of ${looks.length}`]]) {
    words(`${id}-of`, name);
    if (value) words(id, value);
  }
  words("#about", board ? "The answers were worked out in advance, by the same code the camera version runs. The people were looking at dots, so nothing was really pressed. The 91% is 509 of 560 looks."
    : "The answers were worked out in advance, by the same code the camera version runs.");
}

for (const tab of document.querySelectorAll("#views button")) tab.onclick = () => {
  board = tab.dataset.show !== "dots";
  sizing = tab.dataset.show === "size";
  document.querySelector("#demo").classList.toggle("sizing", sizing);
  drawn = "";
  if (sizing) {
    pause();
    misses ??= fetch("clips/misses.json").then((r) => { if (!r.ok) throw Error(r.status); return r.json(); }).then((m) => { misses = m; drawn = ""; }).catch(() => { misses = null; words("#story", "The answers did not load. Choose the view again."); }) && null;
  }
  document.querySelectorAll("#views button").forEach((b) => b.setAttribute("aria-pressed", b === tab));
  if (looks.length) sum();
};
document.fonts.ready.then(() => { drawn = ""; }); // the labels were drawn in another font until now

for (const [name, label] of Object.entries(CLIPS)) {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: label, onclick: () => choose(name) });
  button.dataset.clip = name;
  $("#clips").append(button);
}
choose("smiling");

// The recording loads when it comes into view, whole, because the host does not serve parts of files and Safari asks for them.
new IntersectionObserver(async ([{ isIntersecting }], watching) => {
  if (!isIntersecting) return;
  watching.disconnect();
  const got = await fetch("clips/live.mp4");
  if (!got.ok) return;
  tour.src = URL.createObjectURL(await got.blob());
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) tour.play().catch(() => {});
}, { threshold: .5 }).observe(tour);
