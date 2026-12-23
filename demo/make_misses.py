"""Every answer's distance from its dot, for the page's "Button size" view. Needs the photos (see get_photos.py):

  .venv/bin/python -m demo.make_misses

Writes web/clips/misses.json: right and down, in tenths of a percent of the screen's width. No person can be told from it."""
import json

import numpy as np

from benchmarks import real_faces
from demo.make_clips import SCREEN, WEB, answers, place

if __name__ == "__main__":
    real_faces.load_model()
    misses, none = [], 0
    for person in range(1, 9):
        for (_, dot), look in answers(person).items():
            if look["answer"] is None:
                none += 1
                continue
            misses.append(np.round((look["answer"] - place(dot)) * [1, SCREEN[1] / SCREEN[0]] * 1000).astype(int).tolist())
    (WEB / "clips/misses.json").write_text(json.dumps(dict(none=none, misses=sorted(misses)), separators=(",", ":")))
    m = np.abs(np.array(misses)) / 1000 * SCREEN[0]
    print(len(misses), "answers,", none, "without one; typical miss", np.median(np.hypot(*m.T)).round(2), "cm; inside a square button of",
          {s: f"{(m <= s / 2).all(1).sum() / (len(m) + none):.0%}" for s in (2, 3, 4, 6, 8, 9, 10, 12)})
