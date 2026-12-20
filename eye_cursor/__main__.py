"""Start the app: open the camera, then show the menu."""
import argparse
import time

import cv2

from . import mac
from .face import Face
from .modes import ROOT, App


def camera(source):
    """Open a webcam (number) or video file -> sense() returning (time, Obs or None, frame)."""
    cap = cv2.VideoCapture(source)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    if not cap.isOpened() or not cap.read()[0]:
        raise SystemExit(f"Could not read camera {source}. Give your terminal Camera access in System Settings > "
                         "Privacy & Security and restart it, or try another camera number.")
    face = Face()

    def sense():
        ok, frame = cap.read()
        if not ok:
            raise SystemExit("The camera stopped sending pictures.")
        t = time.monotonic()
        return t, face(frame, t), frame

    return sense


def main():
    ap = argparse.ArgumentParser(prog="./run.sh", description="Move and click the macOS cursor with your eyes.")
    ap.add_argument("camera", nargs="?", type=int, default=0, help="camera number (default 0)")
    ap.add_argument("--distance", type=float, metavar="CM", help="measured eye-to-screen distance")
    ap.add_argument("--image", default=str(ROOT / "assets" / "sample_page.png"), help="picture for the heatmap")
    ap.add_argument("--show-eyes", action="store_true", help="show your eyes in the status panel, for a demo video")
    args = ap.parse_args()
    if args.distance is not None and not 20 <= args.distance <= 200:
        ap.error("--distance is in cm and should be between 20 and 200")
    image = cv2.imread(args.image)
    if image is None:
        ap.error(f"cannot read image {args.image}")
    sense = camera(args.camera)  # before any window opens, or it would cover the permission prompt
    try:
        App(sense, mac, args.distance, image, args.show_eyes).run()
    except KeyboardInterrupt:  # Ctrl+C in the terminal
        pass


if __name__ == "__main__":
    main()
