# Eye Tracking Cursor Control

Works out where on the screen you are looking, from an ordinary webcam. There are two versions: a website with big buttons that speak, and a Mac app that moves and clicks the real cursor.

**[Try it: eyecursor.darioushclapp.com](https://eyecursor.darioushclapp.com)**

![The website's demo. A board of six big buttons, with a ring where a person looked and a blue dot where Eye Cursor says they looked. Beside it, a line drawing of the person's face](docs/website.jpg)

The person was asked to look at dots, one at a time. The ring marks the dot, and the blue spot is this project's answer. The button it lands on is filled in. The face is drawn from webcam photos of a real person, who agreed only to research use, so the photos aren't shown.

It misses by a few centimeters, so it needs big buttons or a close-up. **Nobody has measured either version live yet.**

## How it works

1. **Measure the eyes.** A pretrained model finds points on the face. From those the program works out how far each iris (the colored ring) sits from the middle of the eye, and where the head is and which way it faces.
2. **Calibrate.** You look at nine dots. The program starts from the geometry of an eyeball and lets your dots correct it, so a few are enough and small head movements are handled.
3. **Hold still.** Eyes rest, then jump. While they rest, the cursor averages and holds still. When several frames agree on a new place, it jumps there.
4. **Click.** The website has big buttons: look at one for a second. The app works with buttons of any size, so it opens a close-up first.

| Find the face | Measure each eye | Learn from known dots |
|---|---|---|
| ![Points in the shape of a face](web/steps/face.jpg) | ![A drawn face with a box around each eye, and each eye as 84 squares](web/steps/eyes.jpg) | ![Gray first guesses joined to blue corrected answers near the dots](web/steps/learn.jpg) |

These pictures show the website's version of the first two steps. The points come from one of the demo's photos, and the squares from a shaded drawing. On the right, gray is the first guess and blue the answer after calibration.

## The Mac app

[![A looping preview: scattered purple dots show the raw gaze, the cursor holds still among them, and a long blink opens a close-up of the button being looked at](demo/demo.webp)](demo/demo.mp4)

Each purple dot is where the program thinks the eyes point in one video frame. The cursor holds still among them. A long blink opens a 6x close-up, and a second one clicks the button. Select the clip to see all of it.

The app in this clip is real, but the person is **simulated**. A green ring means the click landed inside the button. All three do here; across six simulated people, 18 of 20 did.

In the close-up the error stays the same size while the buttons grow, and the aim is pulled onto the nearest one. If your button is just outside, look at that edge and the view slides over. One stray blink only opens a close-up, which closes by itself.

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
| The app finding the gaze point, on real webcam photos of 15 people | Typical miss 4.5 cm (4.3°) |
| The best standard method on the same photos | Typical miss 6.1 cm |
| The website, on photos of 13 of those people, after 50 dots | Typical miss 2.4 cm |
| Clicking buttons 1 to 3 cm wide, simulated people with errors that large | 84% hit, 5.1 seconds each |
| The same people without the close-up | 7% hit |
| A live person using the app | Not measured yet. Key 5 in the app does it |
| Real clicks in real apps | Not tested yet. Needs permissions only the Mac's owner can give |

The first two results use nine calibration photos. Simulated people are a stand-in, so use their rows to compare methods, not to predict how well it will work for you. The [full results](docs/results.md) have every method, the steadying tests and how to run them yourself.

- Expect the raw gaze to be off by a few centimeters on the screen, and more up and down than sideways.
- Glare on glasses, dim light, or a window behind you all make it worse.
- The pull onto buttons needs apps that describe their buttons to macOS. Some web browsers don't; the close-up still works there.
- Main display only, and left clicks only: no scrolling, dragging or right click.
- Moving a cursor by eye is tiring. Take breaks. This is a personal project, not a medical or assistive device.

## The website

[`web/`](web/) holds the browser version: plain files, with no build step. It holds still and finds blinks by the same rules as the app, rewritten in JavaScript. The rest is different:

- **A board of big buttons** that say a phrase, or spell one letter by letter. Look at a button for a second and it fills with color and is pressed. Blinking to press is an option, and the mouse and touch always work. It can only press its own buttons.
- **Six buttons at a time,** and eight for choosing letters. In a test with simulated people, twelve buttons gave 2% to 20% wrong presses and six gave 0% to 7%.
- **Each eye is judged on its own,** from its shape and a tiny picture of it. When a reflection hides one, the other takes over.
- **It keeps learning.** Calibration takes two minutes, or 30 seconds. After that every press teaches it a little, and your browser keeps what it learned, as numbers only.
- **It says what is wrong,** such as a reflection, too little light or a shaking screen, but only when it is.
- **Test** shows, in one minute, how far it misses for you, whether that grows, and how each eye does. The numbers stay on your screen.

On real photos its typical miss after 50 looks is 2.4 cm, and 2.6 for the four people with glasses.

```bash
python3 -m http.server 8000 --directory web
.venv/bin/python -m tests.web_parity
```

The first command serves the site at `localhost:8000`, without the live site's security headers. MediaPipe's usage statistics are stopped either way. The second needs Node.js and checks the JavaScript against the Python.

### The demo clips

The clips come from a public collection of webcam photos, in which eight people looked at known dots. The people in them agreed to use in research, so the page shows none of the photos, only line drawings of the points found on each face, one a second. The answers were worked out in advance by the page's own `gaze.js`. For each dot, the calibration used that person's other photos and none of that dot.

I picked four people who show different things: a plain case, glasses, daylight, and a moving head. They are not the four best. Across all eight people the typical miss was 5.4% of the screen's width, from 4.3% to 7.5%, and the clips' people are at 5.3%, 4.7%, 4.7% and 6.5%. The collection doesn't give the size of the screens or the exact places of the dots. I assumed a screen 32 cm wide and evenly spaced dots, so the centimeters shown are approximate.

**Dots** shows each answer beside the dot. **Buttons** puts the same answers on the board's six buttons: over all eight people, 509 of 560 looks (91%) landed on the right one. **Button size** places all 840 looks around one square button and lets you change its size: 48% land inside 3 cm, 70% inside 4 cm, 88% inside 6 cm and 95% inside 8 cm, on a screen 32 cm wide. `python -m demo.make_misses` makes that data. In the clips it is 53 of 56.

To make them again (needs [FFmpeg](https://ffmpeg.org) and Node.js; the photos are 1.2 GB):

```bash
.venv/bin/python demo/get_photos.py
.venv/bin/python -m demo.make_clips
```

The fourth picture under "How it's built" is a screenshot of the board, so the script does not make it.

The short recording of the camera version is the real page with a simulated person in front of it, made by [`demo/record_live.mjs`](demo/record_live.mjs). Its made-up eyes are easier to follow than real ones: it missed by about 1 cm.

## The story

Looking one centimeter further along the screen moves your iris by about 0.2 millimeters. The [build log](BUILD_LOG.md) tells how a blurry webcam can still click a button, and which good ideas made it worse.

## Credits

**Built here:** the gaze geometry, calibration, steadying, blink detection, close-up, pull onto buttons, safety rules, heatmap, macOS windows and keys, and the simulated person.

**Built on:** [MediaPipe](https://github.com/google-ai-edge/mediapipe) and its pretrained Face Landmarker model (Apache 2.0), which I did not train; [OpenCV](https://opencv.org) (Apache 2.0); [NumPy](https://numpy.org) (BSD); [PyObjC](https://pyobjc.readthedocs.io) (MIT). The website also uses the font [Mona Sans](https://github.com/github/mona-sans) (SIL Open Font License); all its licenses are in [web/licenses.txt](web/licenses.txt).

**Photos on the website and above:** [Database of Webcam Photos Recorded in Videoconference-like Settings](https://doi.org/10.5281/zenodo.6045494) by Inka Schmitz, Lara Sloan and Wolfgang Einhäuser ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), turned into line drawings. The photos themselves are not in this repo.

**Data:** accuracy was measured on [MPIIFaceGaze](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) by Zhang, Sugano, Fritz and Bulling (CVPRW 2017, CC BY-NC-SA 4.0). None of it is in this repo. The self-check downloads NASA's public-domain portrait of astronaut Eileen Collins. The app's sample page and the chart in the build log were made here.

Released under the [MIT License](LICENSE).
