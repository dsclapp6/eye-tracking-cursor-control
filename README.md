# Eye Tracking Cursor Control

Works out where on the screen you are looking, from an ordinary webcam. There are two versions: a website where you catch moths with your eyes, and a Mac app that moves and clicks the real cursor.

**[Try it: eyecursor.darioushclapp.com](https://eyecursor.darioushclapp.com)**

![The game on the website: a dark wood with moths, and a circle of light](docs/website.jpg)

The light follows your eyes. Hold it on a moth to catch it, and leave the owl alone. The same page has a talking board, which says a phrase when you look at its button.

It misses by a few centimeters, so the light is wide and the buttons are big. The app opens a close-up instead. The accuracy below was measured on photos of real people, not yet at a live camera.

## How it works

1. **Measure the eyes.** A pretrained model finds points on the face. From those the program works out how far each iris (the colored ring) sits from the middle of the eye, and where the head is and which way it faces.
2. **Calibrate.** You look at nine dots. The program starts from the geometry of an eyeball and lets your dots correct it, so a few are enough and small head movements are handled.
3. **Hold still.** Eyes rest, then jump. While they rest, the cursor averages and holds still. When several frames agree on a new place, it jumps there.
4. **Click.** The website has big buttons: look at one for a second, or close your eyes on it. The app works with buttons of any size, so it opens a close-up first.

| Find the face | Measure each eye | Learn from known dots |
|---|---|---|
| ![A portrait with small points all over the face](web/steps/face.jpg) | ![Both eyes close up, and each eye as 336 squares](web/steps/eyes.jpg) | ![Gray first guesses joined to blue corrected answers near the dots](web/steps/learn.jpg) |

These pictures show the website's version of the first two steps, on a NASA portrait. On the right, from one person's webcam photos, gray is the first guess and blue the answer after calibration.

## The Mac app

A long blink opens a 6x close-up, and a second one clicks the button.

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
| The website, on photos of 13 of those people, after 50 dots | Typical miss 2.3 cm |
| Pressing on the website by closing your eyes, on 124 real blinks held for 0.8 to 2 seconds | 117 pressed exactly once |
| A live person using the app | Not measured yet. Key 5 in the app does it |
| Real clicks in real apps | Not tested yet. Needs permissions only the Mac's owner can give |

The first two results use nine calibration photos. The [full results](docs/results.md) have every method and how to run them yourself.

- Expect the raw gaze to be off by a few centimeters on the screen, and more up and down than sideways.
- Glare on glasses, dim light, or a window behind you all make it worse.
- The pull onto buttons needs apps that describe their buttons to macOS. Some web browsers don't; the close-up still works there.
- Main display only, and left clicks only: no scrolling, dragging or right click.
- Moving a cursor by eye is tiring. Take breaks. This is a personal project, not a medical or assistive device.

## The website

[`web/`](web/) holds the browser version: plain files, with no build step. It holds still by the same rules as the app, rewritten in JavaScript. The rest is different:

- **The moths.** The light is as wide as your own error needs, so the game is fair at webcam accuracy. Holding it on a moth for 0.8 seconds catches the moth.
- **A talking board** of big buttons that say a phrase, or spell one letter by letter. Look at a button for a second and it fills with color and is pressed. Closing your eyes until you hear it also works, if you switch that on, and the mouse and touch always work. It can only press its own buttons.
- **Six buttons at a time,** and eight for choosing letters.
- **Each eye is judged on its own,** from its shape and a tiny picture of it. When a reflection hides one, the other takes over.
- **It keeps learning.** Calibration takes about 35 seconds, or two minutes for a better one. After that every catch and every press teaches it a little, and your browser keeps what it learned, as numbers only.
- **It says what is wrong,** such as a reflection, too little light or a shaking screen, but only when it is.
- **Test** shows, in one minute, how far it misses for you, whether that grows, and how each eye does. The numbers stay on your screen.

On real photos its typical miss after 50 looks is 2.3 cm, and 2.5 for the four people with glasses.

```bash
python3 -m http.server 8000 --directory web
.venv/bin/python -m tests.web_parity
```

The first command serves the site at `localhost:8000`, without the live site's security headers. MediaPipe's usage statistics are stopped either way. The second needs Node.js and checks the JavaScript against the Python.

`node tests/live_page.mjs` clicks through the whole page in a browser without opening a camera.

## The story

Looking one centimeter further along the screen moves your iris by about 0.2 millimeters. The [build log](BUILD_LOG.md) tells how a blurry webcam can still click a button, and which good ideas made it worse.

## Credits

**Built here:** the gaze geometry, calibration, steadying, blink detection, close-up, pull onto buttons, safety rules, heatmap, macOS windows and keys, and the moths.

**Built on:** [MediaPipe](https://github.com/google-ai-edge/mediapipe) and its pretrained Face Landmarker model (Apache 2.0), which I did not train; [OpenCV](https://opencv.org) (Apache 2.0); [NumPy](https://numpy.org) (BSD); [PyObjC](https://pyobjc.readthedocs.io) (MIT). The website also uses the font [Mona Sans](https://github.com/github/mona-sans) (SIL Open Font License); all its licenses are in [web/licenses.txt](web/licenses.txt).

**Pictures above:** the portrait of Eileen Collins is by NASA, in the public domain. The points beside it come from the [Database of Webcam Photos Recorded in Videoconference-like Settings](https://doi.org/10.5281/zenodo.6045494) by Inka Schmitz, Lara Sloan and Wolfgang Einhäuser ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Its photos are not in this repo.

**Data:** accuracy was measured on [MPIIFaceGaze](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) by Zhang, Sugano, Fritz and Bulling (CVPRW 2017, CC BY-NC-SA 4.0). None of it is in this repo. The self-check downloads NASA's public-domain portrait of astronaut Eileen Collins. The blinks come from [Wikitongues](https://wikitongues.org) interviews.

Released under the [MIT License](LICENSE).
