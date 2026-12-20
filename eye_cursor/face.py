"""Find the face: MediaPipe's pretrained Face Landmarker, in a child process that has no network access.

MediaPipe sends usage metrics to Google by default. A webcam program should not phone home, so macOS itself
blocks the network for the process that runs it.
"""
import ctypes
import multiprocessing
import signal
from pathlib import Path

import numpy as np

from .gaze import observe

MODEL = Path(__file__).parent.parent / "models" / "face_landmarker.task"


def deny_network():
    """Irreversibly block all network use by this process."""
    error = ctypes.c_char_p()
    profile = b"(version 1)(allow default)(deny network*)"
    if ctypes.CDLL("/usr/lib/libSystem.B.dylib").sandbox_init(profile, ctypes.c_uint64(0), ctypes.byref(error)):
        raise SystemExit(f"Could not block network access, so refusing to start: {error.value}")


def _worker(pipe):
    signal.signal(signal.SIGINT, signal.SIG_IGN)  # Ctrl+C is for the main process, which then closes the pipe
    deny_network()
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    net = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL)),
        running_mode=vision.RunningMode.VIDEO, output_facial_transformation_matrixes=True))
    while True:
        try:
            frame, ms = pipe.recv()
        except EOFError:
            return
        h, w = frame.shape[:2]
        found = net.detect_for_video(mp.Image(mp.ImageFormat.SRGB, frame[:, :, ::-1].copy()), ms)
        pipe.send((np.array([(p.x * w, p.y * h) for p in found.face_landmarks[0]]),
                   found.facial_transformation_matrixes[0]) if found.face_landmarks else None)


class Face:
    """Call with a BGR frame and its time in seconds -> Obs, or None when no face is visible."""

    def __init__(self):
        if not MODEL.exists():
            raise SystemExit("The face model is missing. Start the app with ./run.sh, which downloads it.")
        self.pipe, theirs = multiprocessing.Pipe()
        self.process = multiprocessing.Process(target=_worker, args=(theirs,), daemon=True)
        self.process.start()
        theirs.close()
        self.last_ms = -1

    def __call__(self, frame, t):
        self.last_ms = max(self.last_ms + 1, int(t * 1000))  # MediaPipe rejects repeated timestamps
        try:
            self.pipe.send((frame, self.last_ms))
            found = self.pipe.recv()
        except (EOFError, BrokenPipeError):
            raise SystemExit("The face detector stopped; its error is printed above.")
        return found and observe(*found, frame.shape[1], frame.shape[0])
