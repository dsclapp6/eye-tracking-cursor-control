"""Test pressing by closing the eyes on real blinks (needs Node.js and a folder of videos of people talking to a camera):

  .venv/bin/python -m benchmarks.blinks path/to/videos

It finds each person's blinks in the first 10 seconds of their video. People blink for a fraction of a second, so it
holds the frames with shut eyes for longer, as someone pressing a button would, and lets the page's own pointer.js decide.
The result in the README used 40 interviews from Wikitongues (https://commons.wikimedia.org/wiki/Category:Wikitongues).
"""
import json
import subprocess
import sys
import tempfile
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

from eye_cursor.face import MODEL, deny_network

LIDS = (33, 133, 159, 145), (263, 362, 386, 374)  # outer corner, inner corner, upper lid, lower lid
SCRIPT = """
import fs from "node:fs";
import { median } from "./gaze.js";
import { Tracker } from "./pointer.js";
const people = JSON.parse(fs.readFileSync(0)), held = { 0.8: [0, 0], 1.2: [0, 0], 2: [0, 0] };
let seconds = 0, unmeant = 0, counted = 0;
for (const rows of people) {
  const seen = rows.map(([t, ear, lids]) => ({ t, ear, lids, ex: 0, ey: 0 })), ear = median(seen.map((o) => o.ear)), lids = median(seen.map((o) => o.lids));
  if (seen.length < 150 || ear < .12) continue;
  counted++;
  const shut = seen.map((o) => (1 - o.ear / ear + (o.lids - lids) / Math.max(.75 - lids, .2)) / 2);
  const presses = (many, time) => {
    const tracker = new Tracker({ noise: .8, ear, lids, point: () => [0, -10] });
    return many.filter((o, i) => tracker.next(o, time(o, i))?.blink).length;
  };
  unmeant += presses(seen, (o) => o.t);
  seconds += seen.at(-1).t - seen[0].t;
  const calm = seen.filter((_, i) => shut[i] < .15), rest = (i, n) => Array.from({ length: n }, (_, j) => calm[(7 * i + j) % calm.length]);
  if (calm.length < 60) continue;
  for (let i = 20; i < seen.length - 20; i++) {
    if (shut[i] <= .4 || shut[i] < Math.max(...shut.slice(i - 8, i + 9))) continue;
    let [a, b] = [i, i];
    while (a > i - 10 && shut[a] > .12) a--;
    while (b < i + 10 && shut[b] > .12) b++;
    const down = [i - 1, i, i + 1].filter((j) => shut[j] > .75 * shut[i]).map((j) => seen[j]);
    for (const [s, count] of Object.entries(held)) {
      const hold = Array.from({ length: Math.round(30 * s) }, (_, j) => down[j % down.length]);
      count[0] += presses([...rest(i, 60), ...seen.slice(a, i), ...hold, ...seen.slice(i, b + 1), ...rest(i, 45)], (_, j) => j / 30) === 1;
      count[1]++;
    }
  }
}
console.log(`${counted} people. Presses in ${Math.round(seconds)} s of talking, when nobody meant to: ${unmeant}`);
for (const [s, [right, all]] of Object.entries(held)) console.log(`eyes shut for ${s} s: ${right} of ${all} pressed exactly once`);
"""


def read(path):
    """The first 10 s of a video -> [(seconds, gap between the lids, MediaPipe's blink score)]."""
    deny_network()
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    net = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL)), output_face_blendshapes=True, running_mode=vision.RunningMode.VIDEO))
    video = cv2.VideoCapture(str(path))
    fps = video.get(cv2.CAP_PROP_FPS)
    fps, out = fps if 0 < fps <= 61 else 30, []
    for i in range(int(10 * fps)):
        ok, frame = video.read()
        if not ok:
            break
        if i % max(1, round(fps / 30)):
            continue
        found = net.detect_for_video(mp.Image(mp.ImageFormat.SRGB, cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)), int(1000 * i / fps))
        if found.face_landmarks:
            p = np.array([(q.x * frame.shape[1], q.y * frame.shape[0]) for q in found.face_landmarks[0]])
            score = {c.category_name: c.score for c in found.face_blendshapes[0]}
            out.append((i / fps, float(np.mean([np.linalg.norm(p[u] - p[d]) / np.linalg.norm(p[a] - p[b]) for a, b, u, d in LIDS])),
                        (score["eyeBlinkLeft"] + score["eyeBlinkRight"]) / 2))
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with Pool(4) as pool:
        people = pool.map(read, sorted(p for p in Path(sys.argv[1]).iterdir() if p.suffix in (".mp4", ".webm", ".mov"))[:40])
    web = Path(__file__).parent.parent / "web"
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("gaze.js", "pointer.js"):
            (Path(tmp) / name).write_text((web / name).read_text())
        (Path(tmp) / "package.json").write_text('{"type": "module"}')
        (Path(tmp) / "run.js").write_text(SCRIPT)
        print(subprocess.run(["node", "run.js"], cwd=tmp, input=json.dumps(people), text=True, capture_output=True, check=True).stdout)


if __name__ == "__main__":
    main()
