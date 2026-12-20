# Eye Tracking Cursor Control

Move and click the Mac cursor with your eyes, using only the built-in webcam.

![Close-up mode: the area around the gaze is magnified and the aimed-at button is outlined](demo/simulated-closeup.png)

*Simulated: this picture and the [14-second clip](demo/simulated.mp4) come from the test simulator, not from a real
person. A real recording will replace them.*

A webcam can only tell roughly where you are looking, usually to within a few centimetres on the screen. That is too
coarse to click a link. This project makes it usable in two ways:

- **Click in two steps.** Shut your eyes for half a second and the area you were looking at opens as a 4x close-up.
  Aim again, blink again, and it clicks. One accidental blink never clicks anything.
- **Snap to buttons.** In the close-up, the aim is pulled onto the nearest button or link.

The story of how it was built, including what went wrong, is in the [build log](BUILD_LOG.md).

## Run it

You need a Mac with Python 3.13 (the version it was built and tested on) and a webcam at the top centre of the main
screen. In Terminal, from this folder:

```bash
./run.sh --distance 60
```

Replace 60 with the distance from your eyes to the screen in cm. The first run installs everything and downloads the
face model. If the wrong camera opens, add its number: `./run.sh 1 --distance 60`.

| Key | What it does |
|---|---|
| 1 | Calibrate: follow nine dots, then keep looking at one while turning your head a little |
| 2 | Touch up the last calibration with a single dot |
| 3 | Practise: hit buttons of three sizes with your eyes; nothing outside the window is touched |
| 4 | Eye cursor: control the whole Mac |
| 5 | Accuracy test, in pixels and degrees |
| 6 | Heatmap of where you look on a picture (`--image page.png`) |

Start with 1, then 3, then 4. Your calibration is saved, so next time press 2 instead of 1.

### Using the eye cursor

These keys work whichever app is in front:

| Keys | |
|---|---|
| Control+Option+G | On / off |
| **Esc** | **Stop at once** |
| Control+Option+B | Click by long blink, by dwelling (resting your gaze for a second), or not at all |
| Control+Option+M | Back to the menu |

- A deliberate blink lasts 0.3 to 1 second. Ordinary blinks are shorter and are ignored.
- To leave the close-up without clicking, shut your eyes for more than a second, or wait 8 seconds.
- It starts switched off. It also stops if you touch the mouse or your face leaves the picture, and it never switches
  itself back on.

### Permissions

macOS asks for these on behalf of Terminal. They are in System Settings > Privacy & Security; restart Terminal after
changing them.

| Permission | Why |
|---|---|
| Camera | To see your eyes |
| Accessibility | To move the cursor, click, and find buttons to snap to |
| Screen Recording | To show the close-up. Without it, clicks happen in one step |
| Input Monitoring | Only if Control+Option+G does nothing |

### Privacy

Camera pictures and close-ups stay in memory and are never saved or sent. The calibration file holds numbers only.
MediaPipe, the face-finding library, normally sends usage statistics to Google. Here it runs in a separate process
that macOS blocks from using the network, and the self-check confirms the block works.

## How well does it work?

**Accuracy with a real person has not been measured yet.** The numbers below come from simulated people, for whom the
true gaze is known. "Tidy" people have small measurement errors. "Rough" ones have errors about as large as I expect
from a webcam. Those error sizes are my assumptions, so use the numbers to compare methods, not to predict your results.

**Clicking** (96 clicks per row, on buttons 1 to 3 cm wide)

| Method | Tidy: hits | Rough: hits | Seconds per button, rough |
|---|---|---|---|
| Straight click | 27% | 6% | 1.5 |
| Straight click, snapping | 85% | 32% | 1.5 |
| 3x close-up, snapping | 100% | 75% | 3.0 |
| **4x close-up, snapping (used)** | **100%** | **90%** | **3.3** |
| 5x close-up, snapping | 100% | 97% | 4.5 |

**Calibration** (average error; 1 cm on the screen is about 1 degree)

| Method | Tidy: sitting still | Tidy: head moved 4 cm | Rough: sitting still | Rough: head moved 4 cm |
|---|---|---|---|---|
| **This project** | **0.9 cm** | **1.4 cm** | **2.5 cm** | **3.1 cm** |
| Standard ridge regression, same inputs | 1.8 cm | 3.4 cm | 3.5 cm | 6.5 cm |
| Standard polynomial fit | 2.1 cm | 3.4 cm | 2.8 cm | 4.1 cm |

**Steadying** (shake while looking at one spot, and time to cover most of a jump)

| Method | Tidy: shake | Rough: shake | Tidy: 3 cm jump | Tidy: 12 cm jump |
|---|---|---|---|---|
| **This project** | **0.34 cm** | **0.86 cm** | 0.59 s | 0.11 s |
| One Euro filter, best of two settings | 0.41 cm | 1.26 cm | 0.63 s | 0.16 s |
| Kalman filter, best of two settings | 0.64 cm | 1.64 cm | 0.35 s | 0.18 s |
| No smoothing | 0.84 cm | 2.13 cm | 0.11 s | 0.06 s |

"Best" means the steadier setting. The steadying here wins on shake, not on speed: a Kalman filter follows small
movements sooner.

Reproduce these with `.venv/bin/python -m benchmarks.compare`. Once you have calibrated, it also compares the
calibration methods on your own data.

**Known limits**

- Up and down is harder than left and right, because the eyelids cover the iris.
- Glare on glasses, dim light or a window behind you all make it worse.
- Snapping needs apps that describe their buttons to macOS. Some, including Chrome by default, may not for web pages;
  the close-up still works there.
- It has only been set up for the main display, and left clicks only: no scrolling, dragging or right click.
- Moving a cursor by eye is tiring. Take breaks.
- This is a personal project, not a medical or assistive device.

## How it works

```
webcam -> face points -> eye measurements -> calibration -> steadying -> close-up and snapping -> cursor
          (MediaPipe)    |------------------------- written for this project ------------------------|
```

1. **Eye measurements**: how far each iris sits from the middle of its eye corners, plus the head's position and
   direction and how open the eyes are.
2. **Calibration**: a formula is fitted from those measurements to points on the screen. It starts from the geometry
   of an eyeball and lets your data correct it, so a few dots are enough and small head movements are handled.
3. **Steadying**: eyes rest, then jump. While they rest the cursor averages and holds still; when several samples
   agree on a new place, it jumps there.
4. **Clicking**: the close-up, snapping, and the rules that decide when the cursor must stop.

| | |
|---|---|
| **Written here** | Gaze geometry, calibration, steadying, blink and dwell detection, close-up, snapping, safety rules, heatmap, the macOS windows and keys, the simulator |
| **Libraries** | [MediaPipe](https://github.com/google-ai-edge/mediapipe) runs the face model, [OpenCV](https://opencv.org) reads the camera and draws, [NumPy](https://numpy.org) does the arithmetic, [PyObjC](https://pyobjc.readthedocs.io) talks to macOS |
| **Pretrained model** | Google's Face Landmarker finds 478 points on the face, including the irises. I did not train it |

| Folder | |
|---|---|
| `eye_cursor/` | The app: `face.py`, `gaze.py`, `tracking.py`, `picker.py`, `modes.py`, `mac.py` |
| `tests/` | The simulated person and the self-check (`./run.sh --check`) |
| `benchmarks/` | Comparisons with standard methods |
| `demo/` | The [shot list](demo/SHOTLIST.md) and the tool that makes the web video |

## Licence and credits

The code is under the [MIT licence](LICENSE). Nothing below is stored in this repo; it is downloaded during setup.

- MediaPipe and its Face Landmarker model, and OpenCV: Apache 2.0
- NumPy: BSD 3-Clause. PyObjC: MIT
- Test photo: NASA's portrait of astronaut Eileen Collins, public domain, from the scikit-image project
