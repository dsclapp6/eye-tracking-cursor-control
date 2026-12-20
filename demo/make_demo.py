"""Turn a screen recording into demo/demo.mp4 (under 10 MB, plays in any browser) and demo/still.jpg.

  .venv/bin/python demo/make_demo.py ~/Desktop/recording.mov --start 4 --length 25 --still 12
"""
import argparse
import subprocess
from pathlib import Path

import cv2

LIMIT = 10_000_000  # bytes


def convert(source, target, start=0, length=30):
    """Trim and re-encode with macOS's own converter, at the largest size that stays under the limit."""
    video = cv2.VideoCapture(str(source))
    if not video.isOpened():
        raise SystemExit(f"Cannot open {source}")
    seconds = video.get(cv2.CAP_PROP_FRAME_COUNT) / video.get(cv2.CAP_PROP_FPS)
    if start >= seconds:
        raise SystemExit(f"--start is past the end: the recording is {seconds:.1f} s long.")
    length = min(length, seconds - start)  # avconvert fails when asked for more than there is
    for preset in ("Preset1920x1080", "Preset1280x720", "Preset960x540", "Preset640x480"):
        subprocess.run(["avconvert", "--source", source, "--preset", preset, "--output", target, "--replace",
                        "--multiPass", "--start", str(start), "--duration", str(length)], check=True,
                       capture_output=True)
        if target.stat().st_size < LIMIT:
            return
    raise SystemExit("Still over 10 MB at the smallest size: use a shorter --length.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("recording", type=Path)
    ap.add_argument("--start", type=float, default=0, help="seconds to skip at the beginning")
    ap.add_argument("--length", type=float, default=25, help="seconds to keep")
    ap.add_argument("--still", type=float, default=0, help="second of the finished clip to use as the still")
    args = ap.parse_args()
    folder = Path(__file__).parent
    clip = folder / "demo.mp4"
    convert(args.recording, clip, args.start, args.length)
    video = cv2.VideoCapture(str(clip))
    video.set(cv2.CAP_PROP_POS_MSEC, args.still * 1000)
    ok, frame = video.read()
    if not ok:
        raise SystemExit("The clip is ready, but --still is past its end.")
    cv2.imwrite(str(folder / "still.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 88])
    print(f"{clip}: {clip.stat().st_size / 1e6:.1f} MB, {frame.shape[1]} x {frame.shape[0]}")


if __name__ == "__main__":
    main()
