# Eye Tracking Cursor Control

Move and click the Mac cursor with your eyes, using only the built-in webcam.

[![A looping preview: scattered purple dots show the raw gaze, the cursor holds still among them, and a long blink opens a close-up of the button being looked at](demo/demo.webp)](demo/demo.mp4)

Each purple dot is where the program thinks the eyes point in one video frame. They scatter, because a webcam can only tell roughly where you are looking. The cursor holds still among them. A long blink opens a 6x close-up, and a second one clicks the button. Select the clip to see all of it.

The app in this clip is real, but the person is **simulated**. A green ring means the click landed inside the button. All three do here; across six simulated people, 18 of 20 did. **Nobody has been measured using the app live yet.** One person has tried the website, wearing glasses, with the laptop on their lap. It did not work well enough for them, and it has been reworked since.

**Try it in your browser: [eyecursor.darioushclapp.com](https://eyecursor.darioushclapp.com).** Look at a button for one second to press it, catch moths, or play a piano with your eyes.

## How it works

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.svg">
  <img alt="Four steps. 1: a drawn eye, with the iris shifted from the middle. 2: a screen with nine dots to look at. 3: purple gaze dots scattered around two spots, with a steady orange cursor at each. 4: a small button and the same button six times bigger; the circle of likely error swamps the first and mostly fits the second." src="docs/steps-light.svg" width="100%">
</picture>

1. **Measure the eyes.** A pretrained model finds points on the face. From those the program works out how far each iris (the colored ring) sits from the middle of the eye, and where the head is and which way it faces.
2. **Calibrate.** You look at nine dots. The program starts from the geometry of an eyeball and lets your dots correct it, so a few are enough and small head movements are handled.
3. **Hold still.** Eyes rest, then jump. While they rest, the cursor averages and holds still. When several frames agree on a new place, it jumps there.
4. **Zoom, then click.** In the close-up the error (dashed) stays the same size while the buttons grow, and the aim is pulled onto the nearest one. If your button is just outside, look at that edge and the view slides over. One stray blink only opens a close-up, which closes by itself.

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

<details>
<summary><b>Permissions macOS will ask for</b></summary>

macOS will ask for permissions on behalf of Terminal. They are in System Settings > Privacy & Security; restart Terminal after changing them.

| Permission | Why |
|---|---|
| Camera | To see your eyes |
| Accessibility | To move the cursor, click, and find buttons |
| Screen Recording | To show the close-up. Without it, one long blink clicks straight away |
| Input Monitoring | Only if Control+Option+G does nothing |

</details>

<details>
<summary><b>Options and the self-check</b></summary>

| Command | |
|---|---|
| `./run.sh 1` | Use camera number 1 |
| `./run.sh --distance 60` | Give your real distance from the screen in cm before you calibrate, so the accuracy test reports true degrees |
| `./run.sh --check` | Run the self-check, no camera needed |

</details>

**Privacy:** camera pictures and close-ups stay in memory and are never saved or sent. MediaPipe, the library that finds the face, normally sends usage statistics to Google, so it runs in a separate process that macOS blocks from the network. The self-check confirms the block.

## Accuracy and limits

| Test | Result |
|---|---|
| Finding the gaze point, on real webcam photos of 15 people | Typical miss 4.5 cm (4.3°) |
| The best standard method on the same photos | Typical miss 6.1 cm |
| Clicking buttons 1 to 3 cm wide, simulated people with errors that large | 84% hit, 5.1 seconds each |
| The same people without the close-up | 7% hit |
| A live person using the app | Not measured yet. Key 5 in the app does it |
| One person using the website, with glasses and a laptop on their lap | Not good enough. Reworked since, not tried again yet |
| Real clicks in real apps | Not tested yet. Needs permissions only the Mac's owner can give |

Both photo results use nine calibration photos. Simulated people are a stand-in, so use those two rows to compare methods, not to predict how well it will work for you. The [full results](docs/results.md) have every method, the steadying tests and how to run them yourself.

- Expect the raw gaze to be off by a few centimeters on the screen, and more up and down than sideways.
- Glare on glasses, dim light, or a window behind you all make it worse.
- The pull onto buttons needs apps that describe their buttons to macOS. Some web browsers don't; the close-up still works there.
- Main display only, and left clicks only: no scrolling, dragging or right click.
- Moving a cursor by eye is tiring. Take breaks. This is a personal project, not a medical or assistive device.

## The website

[`web/`](web/) holds the browser version: plain files, with no build step. It measures the eyes, holds still and finds blinks by the same rules as the app, rewritten in JavaScript. The rest is different:

- **No close-up.** Buttons are huge instead. Look at one for a second and a frame around it fills. Blinking to click is an option, and the mouse and touch always work.
- **Each eye is judged on its own,** from its shape and a tiny picture of it. When a reflection hides one, the other takes over.
- **It keeps learning.** Calibration takes two minutes, or 30 seconds. After that every press teaches it a little, and your browser keeps what it learned, as numbers only.
- **It says what is wrong,** such as a reflection, too little light or a shaking screen, but only when it is.
- **Test** shows, in one minute, how far it misses for you, whether that grows, and how each eye does. The numbers stay on your screen.

On real photos its typical miss after 50 looks fell from 3.2 to 2.4 cm, and from 3.3 to 2.6 for the four people with glasses.

```bash
python3 -m http.server 8000 --directory web
.venv/bin/python -m tests.web_parity
```

The first command serves the site at `localhost:8000`, without the live site's security headers. MediaPipe's usage statistics are stopped either way. The second needs Node.js and checks the JavaScript against the Python.

## The story

Looking one centimeter further along the screen moves your iris by about 0.2 millimeters. The [build log](BUILD_LOG.md) tells how a blurry webcam can still click a button, and which good ideas made it worse.

## Credits

**Built here:** the gaze geometry, calibration, steadying, blink detection, close-up, pull onto buttons, safety rules, heatmap, macOS windows and keys, and the simulated person.

**Built on:** [MediaPipe](https://github.com/google-ai-edge/mediapipe) and its pretrained Face Landmarker model (Apache 2.0), which I did not train; [OpenCV](https://opencv.org) (Apache 2.0); [NumPy](https://numpy.org) (BSD); [PyObjC](https://pyobjc.readthedocs.io) (MIT). The website also uses the fonts [Gloock](https://github.com/duartp/gloock) and [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) (SIL Open Font License); all its licenses are in [web/licenses.txt](web/licenses.txt).

**Data:** accuracy was measured on [MPIIFaceGaze](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) by Zhang, Sugano, Fritz and Bulling (CVPRW 2017, CC BY-NC-SA 4.0). None of it is in this repo. The self-check downloads NASA's public-domain portrait of astronaut Eileen Collins. The demo page and the figures were made here; [`docs/figures.py`](docs/figures.py) draws the figures.

Released under the [MIT License](LICENSE).
