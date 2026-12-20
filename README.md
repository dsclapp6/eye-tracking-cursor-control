# Eye Tracking Cursor Control

Move and click the Mac cursor with your eyes, using only the built-in webcam.

**Try it in your browser: [eyecursor.darioushclapp.com](https://eyecursor.darioushclapp.com).** It steers a pretend desktop and a small game, and the camera picture never leaves your device.

[![A looping preview: scattered purple dots show the raw gaze, the cursor holds still among them, and a long blink opens a close-up of the button being looked at](demo/demo.webp)](demo/demo.mp4)

Each purple dot is where the program thinks the eyes point in one video frame. They scatter, because a webcam can only tell roughly where you are looking. The cursor holds still among them. A long blink opens a 6x close-up, the aim is pulled onto the nearest button, and a second long blink clicks.

The app in this clip is real, but the person is **simulated**. A green ring means the click landed inside the button. All three do here; across six simulated people, 18 of 20 did.

**There is no accuracy number from a live person yet.** The gaze measurement was tested on real webcam photos of 15 people, but nobody has been measured using the whole app. Expect the raw gaze to be off by a few centimeters on the screen, and more up and down than sideways.

## How it works

![Three buttons fit inside the error circle on the page; in the 6x close-up it touches only one](docs/zoom.svg)

1. **Measure the eyes.** A pretrained model finds points on the face. From those the program works out how far each iris (the colored ring) sits from the middle of the eye, and where the head is and which way it faces.
2. **Calibrate.** You look at nine dots. The program starts from the geometry of an eyeball and lets your dots correct it, so a few are enough and small head movements are handled.
3. **Steady.** Eyes rest, then jump. While they rest, the cursor averages and holds still. When several frames agree on a new place, it jumps there.
4. **Click in two steps.** In the close-up the error stays the same size while the buttons grow. If the button you wanted is just outside, look at that edge and the view slides over. One stray blink only opens a close-up, which closes by itself.

## Try it

You need a Mac with Python 3.13 and a webcam at the top center of the main screen.

```bash
git clone https://github.com/dsclapp6/eye-tracking-cursor-control.git
cd eye-tracking-cursor-control
./run.sh
```

The first run installs everything. Press **1** to calibrate, **3** to practice, then **4** to control the Mac. Your calibration is saved, so next time **2** touches it up with a single dot. If the saved file is ever damaged, the app says so, keeps it under another name, and asks you to calibrate again.

While the eye cursor is running, these keys work whichever app is in front:

| Keys | |
|---|---|
| **Esc** | **Stop at once** |
| Control+Option+G | On or off. It starts off |
| Control+Option+B | Click by long blink, by resting your gaze for a second, or not at all |
| Control+Option+M | Back to the menu |

Close your eyes for 0.3 to 1 second to click; ordinary blinks are shorter and are ignored. Close them for longer to leave the close-up without clicking. Touching the mouse or leaving the picture also stops the cursor, and it never switches itself back on.

| Command | |
|---|---|
| `./run.sh 1` | Use camera number 1 |
| `./run.sh --distance 60` | Give your real distance from the screen in cm before you calibrate, so the accuracy test reports true degrees |
| `./run.sh --check` | Run the self-check, no camera needed |

macOS will ask for permissions on behalf of Terminal. They are in System Settings > Privacy & Security; restart Terminal after changing them.

| Permission | Why |
|---|---|
| Camera | To see your eyes |
| Accessibility | To move the cursor, click, and find buttons |
| Screen Recording | To show the close-up. Without it, one long blink clicks straight away |
| Input Monitoring | Only if Control+Option+G does nothing |

**Privacy:** camera pictures and close-ups stay in memory and are never saved or sent. MediaPipe, the library that finds the face, normally sends usage statistics to Google, so it runs in a separate process that macOS blocks from the network. The self-check confirms the block.

## Accuracy and limits

**Real webcam photos.** The calibration was tested on a public dataset, MPIIFaceGaze: 37,667 photos from laptop webcams, where the true gaze point is known. These are single photos taken across a whole day, with people moving in between, so I expect one sitting in the app to be easier. Nothing in the calibration was tuned on this data.

| Typical miss, average of 15 people | 9 calibration photos | 27 calibration photos |
|---|---|---|
| **This project** | **4.5 cm (4.3°)** | **3.3 cm (3.2°)** |
| Standard ridge regression, same inputs | 6.1 cm | 3.4 cm |
| Standard polynomial fit | 6.2 cm | 4.5 cm |
| This project with the irises hidden | 8.4 cm | 7.6 cm |
| Always guessing the same spot | 9.1 cm | 8.9 cm |

With nine photos, the best person averaged 3.2 cm and the worst 7.1 cm. Hiding the irises ruins the result, so the eyes do most of the work and head direction only helps.

**Simulated people.** Clicking needs someone who reacts to the screen, so this test uses simulated people. In the last column their errors are as large as in the real photos. They are still a stand-in: use the numbers to compare methods.

| 96 clicks per row, on buttons 1 to 3 cm wide | Hit, small errors | Hit, real-sized errors | Seconds each, real-sized |
|---|---|---|---|
| Click straight away | 27% | 0% | 1.5 |
| Click straight away, pulled onto buttons | 85% | 7% | 1.5 |
| 4x close-up, pulled onto buttons | 100% | 57% | 7.9 |
| **6x close-up that slides, pulled onto buttons (used)** | **100%** | **84%** | **5.1** |

**Holding still costs speed.** Shake is how much the cursor wobbles while the eyes rest. The times are how long it takes to cover most of a jump. "Rough" people have the larger, webcam-like jitter.

| Simulated people | Shake, tidy | 3 cm jump | 12 cm jump | Shake, rough | 3 cm jump | 12 cm jump |
|---|---|---|---|---|---|---|
| **This project** | **0.35 cm** | 0.25 s | 0.14 s | **0.96 cm** | **0.81 s** | **0.30 s** |
| One Euro filter | 0.41 cm | 0.35 s | 0.16 s | 1.33 cm | 0.66 s | 0.24 s |
| Kalman filter | 0.61 cm | 0.21 s | 0.18 s | 1.65 cm | 0.58 s | 0.20 s |
| Average of the last 10 | 0.49 cm | 0.35 s | 0.29 s | 1.31 cm | 0.65 s | 0.35 s |
| Nothing | 0.84 cm | 0.30 s | 0.07 s | 2.25 cm | 0.72 s | 0.22 s |

For rough people this project is the steadiest of these and also the slowest on small jumps. I also tried 50 settings of the two standard filters. With the best of them, One Euro gets as steady (0.90 cm) and equally quick on small jumps (0.80 s), but slower on big ones (0.49 s). None matched this project on all three at once.

| Not tested yet | |
|---|---|
| A live person using the app | Key 5 in the app measures their accuracy |
| Real clicks in real apps | Needs permissions only the Mac's owner can give |

- Glare on glasses, dim light, or a window behind you all make it worse.
- The pull onto buttons needs apps that describe their buttons to macOS. Some web browsers don't; the close-up still works there.
- Main display only, and left clicks only: no scrolling, dragging or right click.
- Moving a cursor by eye is tiring. Take breaks. This is a personal project, not a medical or assistive device.

`python -m benchmarks.compare` and `python -m benchmarks.real_faces` reproduce these numbers.

## The website

[`web/`](web/) holds the browser version: plain files, with no build step. It uses the same measuring, calibration, steadying and blink rules, rewritten in JavaScript. Its buttons are bigger, so its close-up enlarges 2.5 times instead of 6.

```bash
python3 -m http.server 8000 --directory web
.venv/bin/python -m tests.web_parity
```

The first command serves the site at `localhost:8000`. The second needs Node.js and checks that both versions give the same answers.

## The story

Looking one centimeter further along the screen turns your eye by about 0.2 millimeters. The [build log](BUILD_LOG.md) tells how a blurry webcam can still click a button, and which good ideas made it worse.

## Credits

**Built here:** the gaze geometry, calibration, steadying, blink detection, close-up, pull onto buttons, safety rules, heatmap, macOS windows and keys, and the simulated person.

**Built on:** [MediaPipe](https://github.com/google-ai-edge/mediapipe) and its pretrained Face Landmarker model (Apache 2.0), which I did not train; [OpenCV](https://opencv.org) (Apache 2.0); [NumPy](https://numpy.org) (BSD); [PyObjC](https://pyobjc.readthedocs.io) (MIT). The website also uses the font [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) (SIL Open Font License); all its licenses are in [web/licenses.txt](web/licenses.txt).

**Data:** accuracy was measured on [MPIIFaceGaze](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) by Zhang, Sugano, Fritz and Bulling (CVPRW 2017, CC BY-NC-SA 4.0). None of it is in this repo. The self-check downloads NASA's public-domain portrait of astronaut Eileen Collins. The demo page and figures were made here.

[MIT license](LICENSE)
