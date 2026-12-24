"""Test the website's calibration on webcam photos of eight more people (see get_photos.py):

  .venv/bin/python -m benchmarks.webcam_photos [portrait.jpg]

Each of them looked at 21 dots on their own screen, from five head positions. The answers come from the page's own
gaze.js. For every dot, the calibration is made without any photo of that dot, so no answer was ever learned.
With a portrait, it also draws the first three pictures under "How it's built". The page uses NASA's public-domain
portrait of Eileen Collins, because the people in the photos only agreed to research use.

The photos come without the size of the screen or the exact place of the dots. SCREEN is a typical laptop; the
answers are given as a share of the screen's width, which changes little when that guess does.
"""
import sys
from pathlib import Path

import cv2
import numpy as np

from benchmarks import real_faces
from benchmarks.get_photos import DOTS, HEADS, HOME
from benchmarks.web_faces import POINTS, ask, look

WEB = Path(__file__).parent.parent / "web"
SCREEN = 32, 18  # cm, 16 to 9
GAP = 1  # cm from the camera to the top of the screen
GRAY, BLUE, INK = (182, 180, 174), (174, 95, 31), (26, 25, 23)  # as OpenCV has them, blue first
EYE_LINES = [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
             [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]]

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
    """{(head, dot): the guess before any calibration, the answer (both as shares of the screen, or None) and by how much
    it misses (as a share of the screen's width)}"""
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
            out[keys[i]] = dict(guess=guesses[i] and to_share(guesses[i]), answer=p and to_share(p),
                                miss=np.linalg.norm(np.subtract(p, rows[i, 2:4])) / SCREEN[0] if p else np.inf)
    return out


def steps(portrait, found):
    """The first three pictures for "How it's built"."""
    save = lambda name, image: cv2.imwrite(str(WEB / f"steps/{name}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 88])
    photo = cv2.imread(portrait)
    points, _, _, cuts = look(photo)

    def crop(middle, width):
        """800 by 500 pixels around a point, and the landmarks in them."""
        k = 800 / width
        move = np.array([[k, 0, 400 - k * middle[0]], [0, k, 250 - k * middle[1]]])
        return cv2.warpAffine(photo, move, (800, 500), flags=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC), points @ move[:, :2].T + move[:, 2]

    low, high = points.min(0), points.max(0)
    image, at = crop((low + high) / 2, 1.75 * (high - low)[1])
    for i, p in enumerate(at):
        cv2.circle(image, np.int32(p * 16).tolist(), 40 if i < 468 else 56, (255, 255, 255) if i < 468 else (247, 185, 134), -1, cv2.LINE_AA, 4)
    save("face", image)

    corners = points[[33, 133, 362, 263]]
    image, at = crop(corners.mean(0) + [0, .19 * np.ptp(corners[:, 0])], 1.3 * np.ptp(corners[:, 0]))
    image[270:] = 255
    for e, ends in enumerate(((33, 133), (362, 263))):
        ring = at[EYE_LINES[e]]
        (x0, y0), (x1, y1) = np.int32([ring.min(0) - 12, ring.max(0) + 12]).tolist()
        cv2.rectangle(image, (x0, y0), (x1, y1), (255, 255, 255), 3, cv2.LINE_AA)
        coarse = cv2.resize(cuts[e].reshape(28, 48).astype(np.float32), (24, 14), interpolation=cv2.INTER_AREA)
        _, where, count = np.unique(coarse, return_inverse=True, return_counts=True)
        rank = ((count.cumsum() - (count + 1) / 2)[where]).reshape(14, 24) * 255 / 335  # as gaze.js ranks them, dark to light
        big, x = cv2.resize(rank.astype(np.float32), (312, 182), interpolation=cv2.INTER_NEAREST), int(at[list(ends)].mean(0)[0]) - 156
        x = min(max(x, 20), 468)
        image[294:476, x:x + 312] = big[:, :, None]
    save("eyes", image)

    image = np.full((500, 800, 3), 255, np.uint8)
    at = lambda share: np.int32((np.array([160, 212]) + np.array([480, 270]) * share) * 16).tolist()
    cv2.rectangle(image, (160, 212), (640, 482), GRAY, 2)
    middle = [(dot, one) for (head, dot), one in found.items() if head == 0]
    for _, one in middle:
        cv2.line(image, at(one["guess"]), at(one["answer"]), GRAY, 2, cv2.LINE_AA, 4)
    for dot, one in middle:
        cv2.circle(image, at(one["guess"]), 16 * 6, GRAY, -1, cv2.LINE_AA, 4)
        cv2.circle(image, at(place(dot)), 16 * 9, INK, 3, cv2.LINE_AA, 4)
        cv2.circle(image, at(one["answer"]), 16 * 6, BLUE, -1, cv2.LINE_AA, 4)
    save("learn", image)


def main():
    real_faces.load_model()
    found = {person: answers(person) for person in range(1, 9)}
    print("typical miss as a share of the screen's width, by head position (middle, left, right, near, far):")
    for person, all_looks in found.items():
        by = [np.median([look["miss"] for (head, _), look in all_looks.items() if head == h]) for h in HEADS]
        right = np.mean([look["answer"] is not None and min(DOTS, key=lambda d: np.linalg.norm((place(d) - look["answer"]) * SCREEN)) == dot
                         for (_, dot), look in all_looks.items()])
        button = lambda share: tuple(np.clip(np.floor(share * [3, 2]), 0, [2, 1]))  # six buttons fill the screen
        pressed = [look["answer"] is not None and button(place(dot)) == button(look["answer"])
                   for (_, dot), look in all_looks.items() if dot // 7 != 1]  # the middle row is on the edge between buttons
        print(f"  person {person}: {np.median([look["miss"] for look in all_looks.values()]):.1%}   " + "  ".join(f"{m:.1%}" for m in by)
              + f"   nearest dot is the right one: {right:.0%}   right button: {sum(pressed)} of {len(pressed)}")
    miss = np.array([(place(dot) - one["answer"]) * SCREEN for looks in found.values() for (_, dot), one in looks.items() if one["answer"] is not None])
    many = sum(map(len, found.values()))
    print("inside one square button: " + ", ".join(f"{w} cm {np.sum(np.abs(miss).max(1) < w / 2) / many:.0%}" for w in (3, 4, 6, 8)))
    if len(sys.argv) > 1:
        steps(sys.argv[1], found[1])


if __name__ == "__main__":
    main()
