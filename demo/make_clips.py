"""Make the line drawings and answers for the demo on the website, from real webcam photos (see get_photos.py):

  .venv/bin/python -m demo.make_clips [--numbers]      (needs ffmpeg)

Eight people each looked at 21 dots on their own screen, from five head positions. The answers come from the page's
own gaze.js. For every dot, the calibration is made without any photo of that dot, so no answer was ever learned.
The people in the photos only agreed to research use, so no photo leaves this computer: the site gets a drawing of
the points found on each face.
--numbers prints the results for all eight people and leaves the site's files alone.

The photos come without the size of the screen or the exact place of the dots. SCREEN is a typical laptop; the
answers are given as a share of the screen's width, which changes little when that guess does.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

from mediapipe.tasks.python.vision import FaceLandmarksConnections as Lines

from benchmarks import real_faces
from benchmarks.web_faces import POINTS, ask, look
from demo.get_photos import DOTS, HEADS, HOME

WEB = Path(__file__).parent.parent / "web"
SCREEN = 32, 18  # cm, 16 to 9
GAP = 1  # cm from the camera to the top of the screen
FPS = 25  # and one photo a second
SIZE = 480, 600
GRAY, BLUE, INK = (134, 126, 120), (174, 95, 31), (26, 25, 23)  # as OpenCV has them, blue first
# name of the clip, person, and the head position for each dot in turn
CLIPS = {"smiling": (1, [0]), "glasses": (4, [0]), "daylight": (6, [0]), "moving": (2, [0, 1, 2, 3, 4])}
FEATURES = [(line.start, line.end) for part in (Lines.FACE_LANDMARKS_FACE_OVAL, Lines.FACE_LANDMARKS_LEFT_EYEBROW, Lines.FACE_LANDMARKS_RIGHT_EYEBROW,
                                                Lines.FACE_LANDMARKS_LEFT_EYE, Lines.FACE_LANDMARKS_RIGHT_EYE, Lines.FACE_LANDMARKS_LIPS) for line in part]
NOSE = [168, 6, 197, 195, 5, 4], [98, 97, 2, 326, 327]  # down the bridge, and along the bottom
FEATURES += [pair for line in NOSE for pair in zip(line, line[1:])]
EYE_LINES = [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
             [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]]
IRISES = [[469, 470, 471, 472], [474, 475, 476, 477]]


def place(dot):
    """Where a dot is on the screen, as shares of its width and height: three rows of seven, from the top left."""
    return np.array([(dot % 7 + .5) / 7, (dot // 7 + .5) / 3])


def to_cm(share):
    """Screen shares -> cm from the camera, x to the person's left and y up, as gaze.js wants them."""
    return np.array([(.5 - share[0]) * SCREEN[0], -GAP - share[1] * SCREEN[1]])


def to_share(p):
    return np.array([.5 - p[0] / SCREEN[0], (-GAP - p[1]) / SCREEN[1]])


def read(person, head, dot):
    return cv2.imread(str(HOME / str(person) / f"{person}_{head}_{dot}.png"))


def answers(person):
    """{(head, dot): the landmarks in the photo, both eyes cut out, the guess before any calibration, the answer (both as
    shares of the screen, or None) and by how much it misses (as a share of the screen's width)}"""
    keys, seen = [], []
    for head in HEADS:
        for dot in DOTS:
            found = look(cv2.flip(read(person, head, dot), 1))  # the photos are mirror images: writing in them is backwards
            if found is None:
                print(f"no face: person {person}, head {head}, dot {dot}")
                continue
            keys.append((head, dot))
            seen.append(found)
    dots = np.array([dot for _, dot in keys])
    rows = np.zeros((len(keys), 7))
    rows[:, 2:4], rows[:, 6] = [to_cm(place(dot)) for dot in dots], 1
    data = dict(points=np.array([s[0][POINTS] for s in seen]), rows=rows,
                **{k: np.array([s[n] for s in seen]) for n, k in ((1, "pose"), (2, "size"), (3, "eyes"))})
    jobs = [dict(train=np.flatnonzero(dots != dot), test=np.flatnonzero(dots == dot)) for dot in DOTS]
    guesses, *points = ask(data, [dict(train=[], test=range(len(keys))), *jobs])
    out = {}
    for job, found in zip(jobs, points):
        for i, p in zip(job["test"], found):
            out[keys[i]] = dict(landmarks=seen[i][0] * [-1, 1] + [seen[i][2][0], 0],  # back to the mirror image
                                eyes=seen[i][3], guess=guesses[i] and to_share(guesses[i]), answer=p and to_share(p),
                                miss=np.linalg.norm(np.subtract(p, rows[i, 2:4])) / SCREEN[0] if p else np.inf)
    return out


def frame(landmarks, size, room=1.2):
    """What moves the landmarks into a picture of this size, with the faces in the middle: scale, corner."""
    points = np.concatenate(landmarks)
    low, high = points.min(0), points.max(0)
    scale = min(size / (high - low)) / room
    return scale, (low + high) / 2 - np.array(size) / 2 / scale


def draw(image, points, thick=2):
    """The face as thin gray lines, with blue irises."""
    at = lambda p: np.int32(p * 16).tolist()
    for a, b in FEATURES:
        cv2.line(image, at(points[a]), at(points[b]), GRAY, thick, cv2.LINE_AA, 4)
    irises, lids = image.copy(), np.zeros(image.shape[:2], np.uint8)
    for ring, edge in zip(IRISES, EYE_LINES):
        r = np.linalg.norm(points[ring[0]] - points[ring[2]]) / 2
        cv2.circle(irises, at(points[ring].mean(0)), int(16 * r), BLUE, -1, cv2.LINE_AA, 4)
        cv2.fillPoly(lids, [np.int32(points[edge] * 16)], 255, cv2.LINE_AA, 4)
    image[:] = np.where(lids[:, :, None] > 127, np.minimum(irises, image), image)  # the lids cover the rest of the iris
    return image


def blank(size):
    return np.full((size[1], size[0], 3), 255, np.uint8)


def make(name, heads, found):
    order = [(heads[dot % len(heads)], dot) for dot in DOTS]
    scale, corner = frame([found[key]["landmarks"] for key in order], SIZE)
    looks = [dict(dot=key[1], answer=np.round(found[key]["answer"], 4).tolist(), miss=round(found[key]["miss"], 4)) for key in order]
    with tempfile.TemporaryDirectory() as tmp:
        for i, key in enumerate(order):
            cv2.imwrite(f"{tmp}/{i:02}.png", draw(blank(SIZE), (found[key]["landmarks"] - corner) * scale))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "1", "-i", f"{tmp}/%02d.png", "-r", str(FPS),
                        "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-g", "10", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                        "-map_metadata", "-1", str(WEB / f"clips/{name}.mp4")], check=True)
    (WEB / f"clips/{name}.json").write_text(json.dumps(dict(looks=looks), separators=(",", ":")))


def squares(points, e):
    """Eye e, shaded in from its outline and shrunk to the 12 by 7 squares gaze.js ranks from dark to light."""
    a, b = sorted((points[EYE_LINES[e][0]], points[EYE_LINES[e][8]]), key=lambda p: p[0])
    k, angle = 36 / np.linalg.norm(b - a), np.arctan2(*(b - a)[::-1])
    turn = k * np.array([[np.cos(angle), np.sin(angle)], [-np.sin(angle), np.cos(angle)]])
    level = (points - (a + b) / 2) @ turn.T + [24, 14]  # as cut() in gaze.js: 48 by 28, corners 36 apart
    eye, lids = np.full((28, 48), 150, np.uint8), np.zeros((28, 48), np.uint8)
    cv2.fillPoly(lids, [np.int32(level[EYE_LINES[e]].round())], 255)
    ball = np.full((28, 48), 225, np.uint8)
    ring = level[IRISES[e]]
    cv2.circle(ball, np.int32(ring.mean(0) * 16).tolist(), int(8 * np.linalg.norm(ring[0] - ring[2])), 50, -1, cv2.LINE_AA, 4)
    eye = cv2.GaussianBlur(np.where(lids, ball, eye), (0, 0), 1)
    coarse = cv2.resize(eye.astype(np.float32), (12, 7), interpolation=cv2.INTER_AREA)
    values, where, count = np.unique(coarse, return_inverse=True, return_counts=True)
    return ((count.cumsum() - (count + 1) / 2)[where]).reshape(7, 12) * 255 / 83  # equal squares share their middle rank


def steps(found):
    """The first three pictures for "How it's built", from the first clip. The fourth is a screenshot
    of the page's board with the answer to dot 9 drawn on it, as the live version would."""
    light, size = (182, 180, 174), (800, 500)
    save = lambda name, image: cv2.imwrite(str(WEB / f"steps/{name}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 90])
    points = found[0, 3]["landmarks"]
    scale, corner = frame([points], size, 1.1)
    points = (points - corner) * scale
    image = blank(size)
    for i, p in enumerate(points):
        cv2.circle(image, np.int32(p * 16).tolist(), 40, BLUE if i >= 468 else GRAY, -1, cv2.LINE_AA, 4)
    save("face", image)

    face = points - [200, 0]
    image = draw(blank(size), face)
    for e, y, name in ((1, 60, "A"), (0, 270, "B")):  # the photos are mirror images, so eye 1 is on the left
        big = cv2.resize(squares(points, e).astype(np.float32), (300, 175), interpolation=cv2.INTER_NEAREST).astype(np.uint8)
        image[y:y + 175, 460:760] = big[:, :, None]
        ring = face[EYE_LINES[e]]
        (x0, y0), (x1, y1) = ring.min(0) - 10, ring.max(0) + 10
        cv2.rectangle(image, (int(x0), int(y0)), (int(x1), int(y1)), INK, 2, cv2.LINE_AA)
        cv2.putText(image, name, (int(x0), int(y0) - 8), cv2.FONT_HERSHEY_SIMPLEX, .7, INK, 2, cv2.LINE_AA)
        cv2.putText(image, name, (430, y + 20), cv2.FONT_HERSHEY_SIMPLEX, .7, INK, 2, cv2.LINE_AA)
    save("eyes", image)

    image = blank(size)
    at = lambda share: np.int32((np.array([160, 212]) + np.array([480, 270]) * share) * 16).tolist()
    cv2.rectangle(image, (160, 212), (640, 482), light, 2)
    for (head, dot), look in found.items():
        if head == 0:
            cv2.line(image, at(look["guess"]), at(look["answer"]), light, 2, cv2.LINE_AA, 4)
    for (head, dot), look in found.items():
        if head == 0:
            cv2.circle(image, at(look["guess"]), 16 * 6, light, -1, cv2.LINE_AA, 4)
            cv2.circle(image, at(place(dot)), 16 * 9, INK, 3, cv2.LINE_AA, 4)
            cv2.circle(image, at(look["answer"]), 16 * 6, BLUE, -1, cv2.LINE_AA, 4)
    save("learn", image)


def main():
    real_faces.load_model()
    people = range(1, 9) if "--numbers" in sys.argv else sorted({person for person, _ in CLIPS.values()})
    found = {person: answers(person) for person in people}
    print("typical miss as a share of the screen's width, by head position (middle, left, right, near, far):")
    for person, all_looks in found.items():
        by = [np.median([look["miss"] for (head, _), look in all_looks.items() if head == h]) for h in HEADS]
        right = np.mean([look["answer"] is not None and min(DOTS, key=lambda d: np.linalg.norm((place(d) - look["answer"]) * SCREEN)) == dot
                         for (_, dot), look in all_looks.items()])
        button = lambda share: tuple(np.clip(np.floor(share * [3, 2]), 0, [2, 1]))  # as demo.js: six buttons fill the screen
        pressed = [look["answer"] is not None and button(place(dot)) == button(look["answer"])
                   for (_, dot), look in all_looks.items() if dot // 7 != 1]  # the middle row is on the edge between buttons
        print(f"  person {person}: {np.median([look["miss"] for look in all_looks.values()]):.1%}   " + "  ".join(f"{m:.1%}" for m in by)
              + f"   nearest dot is the right one: {right:.0%}   right button: {sum(pressed)} of {len(pressed)}")
    if "--numbers" in sys.argv:
        return
    (WEB / "clips").mkdir(exist_ok=True)
    for name, (person, heads) in CLIPS.items():
        make(name, heads, found[person])
    (WEB / "steps").mkdir(exist_ok=True)
    steps(found[CLIPS["smiling"][0]])


if __name__ == "__main__":
    main()
