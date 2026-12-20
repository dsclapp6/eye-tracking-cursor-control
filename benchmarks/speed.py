"""Time the face detector, sandboxed process included, on one real photo.  python -m benchmarks.speed"""
import time

import cv2
import numpy as np

from eye_cursor.face import MODEL, Face

if __name__ == "__main__":
    photo = cv2.imread(str(MODEL.parent / "test_face.png"))  # downloaded by ./run.sh --check
    frame = cv2.copyMakeBorder(cv2.resize(photo, (720, 720)), 0, 0, 280, 280, cv2.BORDER_REPLICATE)
    face, ms = Face(), []
    for i in range(330):
        began = time.perf_counter()
        assert face(frame, i / 30), "no face found"
        ms.append(1000 * (time.perf_counter() - began))
    typical, slow = np.percentile(ms[30:], (50, 95))  # the first frames include loading
    print(f"1280 x 720: {typical:.0f} ms per frame, 95% under {slow:.0f} ms. A 30 fps camera allows 33.")
