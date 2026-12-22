# Full results

Every test behind the numbers in the [README](../README.md). **Nobody has been measured using the app live yet**: these are real photos and simulated people.

## Finding the gaze point, on real photos

The calibration was tested on a public dataset, MPIIFaceGaze: 37,667 photos from laptop webcams, where the true gaze point is known. These are single photos taken across a whole day, with people moving in between, so I expect one sitting in the app to be easier. Nothing in the calibration was tuned on this data.

| Typical miss, average of 15 people | 9 calibration photos | 27 calibration photos |
|---|---|---|
| **This project** | **4.5 cm (4.3°)** | **3.3 cm (3.2°)** |
| Standard ridge regression, same inputs | 6.1 cm | 3.4 cm |
| Standard polynomial fit | 6.2 cm | 4.5 cm |
| This project with the irises hidden | 8.4 cm | 7.6 cm |
| Always guessing the same spot | 9.1 cm | 8.9 cm |

With nine photos, the best person averaged 3.2 cm and the worst 7.1 cm. Hiding the irises ruins the result, so the eyes do most of the work and head direction only helps.

## Clicking, with simulated people

Clicking needs someone who reacts to the screen, so this test uses simulated people. In the last two columns their errors are as large as in the real photos. They are still a stand-in: use the numbers to compare methods.

| 96 clicks per row, on buttons 1 to 3 cm wide | Hit, small errors | Hit, real-sized errors | Seconds each, real-sized |
|---|---|---|---|
| Click straight away | 27% | 0% | 1.5 |
| Click straight away, pulled onto buttons | 85% | 7% | 1.5 |
| 4x close-up, pulled onto buttons | 100% | 57% | 7.9 |
| **6x close-up that slides, pulled onto buttons (used)** | **100%** | **84%** | **5.1** |

## Holding still, with simulated people

Holding still costs speed. Shake is how much the cursor wobbles while the eyes rest. The times are how long it takes to cover most of a jump. "Rough" people have the larger, webcam-like jitter.

| Simulated people | Shake, tidy | 3 cm jump | 12 cm jump | Shake, rough | 3 cm jump | 12 cm jump |
|---|---|---|---|---|---|---|
| **This project** | **0.35 cm** | 0.25 s | 0.14 s | **0.96 cm** | **0.81 s** | **0.30 s** |
| One Euro filter | 0.41 cm | 0.35 s | 0.16 s | 1.33 cm | 0.66 s | 0.24 s |
| Kalman filter | 0.61 cm | 0.21 s | 0.18 s | 1.65 cm | 0.58 s | 0.20 s |
| Average of the last 10 | 0.49 cm | 0.35 s | 0.29 s | 1.31 cm | 0.65 s | 0.35 s |
| Nothing | 0.84 cm | 0.30 s | 0.07 s | 2.25 cm | 0.72 s | 0.22 s |

For rough people this project is the steadiest of these and also the slowest on small jumps. I also tried 50 settings of the two standard filters. With the best of them, One Euro gets as steady (0.90 cm) and equally quick on small jumps (0.80 s), but slower on big ones (0.49 s). None matched this project on all three at once.

## Run them yourself

Run `./run.sh` once first, so that everything is installed. The simulated people need nothing more:

```bash
.venv/bin/python -m benchmarks.compare
```

The real photos need SciPy and the [MPIIFaceGaze dataset](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) (940 MB, for non-commercial research):

```bash
.venv/bin/python -m pip install scipy
.venv/bin/python -m benchmarks.real_faces path/to/MPIIFaceGaze
```

## The website's calibration, on real photos

The website has its own calibration: one model per eye, which also sees a tiny picture of that eye. "Before" is the app's calibration, which the website used until December 2026. These are 13 of the same 15 people, those with enough photos from one day. Each number is the median miss for a person, averaged over the people.

| Typical miss | Before | Now | Glasses (4), before | Now | No glasses (9), before | Now |
|---|---|---|---|---|---|---|
| 9 dots | 4.8 cm | 4.2 cm | 4.7 cm | 4.4 cm | 4.8 cm | 4.1 cm |
| **50 dots** | **3.2 cm** | **2.4 cm** | **3.3 cm** | **2.6 cm** | **3.2 cm** | **2.3 cm** |
| Head moved over 4 cm since 60 dots | 5.4 cm | 4.0 cm | 5.1 cm | 4.2 cm | 5.5 cm | 3.9 cm |
| The same, 20 of the 60 while leaning about | 3.7 cm | 2.8 cm | 3.5 cm | 2.9 cm | 3.7 cm | 2.7 cm |
| One sitting, in time order | 5.4 cm | 4.5 cm | 4.8 cm | 4.2 cm | 5.7 cm | 4.7 cm |
| The same, learning from every third look | | 2.7 cm | | 2.9 cm | | 2.6 cm |
| Another day, 9 dots | 4.1 cm | 3.7 cm | 4.1 cm | 3.7 cm | 4.1 cm | 3.7 cm |
| The same, on top of last time's 50 | | 2.8 cm | | 2.8 cm | | 2.7 cm |

Read these with care:

- I chose the new model on these photos, so its numbers may be a little flattering. Every person is measured only on photos the model did not learn from.
- Four people with glasses are too few to speak for glasses in general, and their photos hold almost no strong reflections. The reflection check found 97% of bright patches I added to the numbers, and went off on fewer than 1 in 200 untouched photos. Whether it catches real glare is unknown.
- "Learning from every third look" knows exactly where the person looked. A press on the wrong button teaches the wrong place.

## The demo's photos

The website's demo uses a second public collection: eight people, each looking at 21 dots from five head positions. For each dot, the calibration used that person's other 100 photos. The screens' sizes are not given, so the miss is a share of the screen's width; on a 32 cm wide screen, 1% is 0.3 cm. The dots are assumed to be evenly spaced.

| Person | Typical miss | The nearest dot was the right one | The right button | In the demo |
|---|---|---|---|---|
| 1 | 5.3% | 86% | 63 of 70 | Yes |
| 2 | 6.5% | 69% | 64 of 70 | Yes, with a moving head |
| 3 | 5.2% | 90% | 68 of 70 | |
| 4, glasses | 4.7% | 90% | 63 of 70 | Yes |
| 5 | 4.3% | 93% | 66 of 70 | |
| 6 | 4.7% | 81% | 58 of 70 | Yes |
| 7 | 7.5% | 66% | 62 of 70 | |
| 8 | 5.1% | 88% | 65 of 70 | |
| **Average** | **5.4% (1.7 cm)** | **83%** | **509 of 560 (91%)** | |

This is easier than the photos above: they were all taken in one session, with more of them for the calibration. In the demo the misses are for the 21 looks shown, so they differ a little from this table.

"The right button" puts the board's six buttons over the whole screen, three by two, and asks whether the answer lands on the same one as the dot. The middle row of dots lies on the edge between buttons, so its 35 looks per person are left out. In the four clips it is 53 of 56, which is better than these people do over all their photos. Each answer comes from one photo; the live version averages many, and the person can see the cursor and correct it.

## Pressing buttons on the website

**Simulated people only**: eight of each kind, 16 presses each. The rows up to "learning from presses" used the five wide piano keys the page had then. Their errors are as large as on the real photos. How much a lap sways and how badly glasses hurt are my guesses. Each row adds one change to the row above it, except "judge by all buttons", which replaces "nearest button" and was dropped.

| Wrong button pressed | At a desk | On a lap | Glasses | Lap and glasses |
|---|---|---|---|---|
| Before, with the close-up | 10% | 5% | 22% | 17% |
| Without the close-up | 27% | 33% | 48% | 46% |
| New calibration | 31% | 20% | 52% | 48% |
| Bigger buttons, nearest one counts | 1% | 1% | 14% | 5% |
| Judge by all buttons (dropped) | 0% | 0% | 0% | 0% |
| Learning from presses (used) | 1% | 1% | 10% | 8% |
| **Board of 6 buttons (used)** | **0%** | **0%** | **7%** | **3%** |
| Board of 8 buttons (used for letters) | 1% | 0% | 16% | 7% |
| Board of 12 buttons (dropped) | 8% | 2% | 20% | 15% |

| Right button within 8 s | At a desk | On a lap | Glasses | Lap and glasses |
|---|---|---|---|---|
| Before, with the close-up | 90% | 95% | 78% | 82% |
| Judge by all buttons (dropped) | 78% | 78% | 66% | 59% |
| Learning from presses | 99% | 99% | 89% | 92% |
| **Board of 6 buttons (used)** | **100%** | **100%** | **93%** | **97%** |
| Board of 8 buttons (used for letters) | 99% | 100% | 84% | 92% |
| Board of 12 buttons (dropped) | 91% | 98% | 79% | 84% |

The big buttons do nearly all the work. The new calibration and learning from presses make no clear difference here: the simulated people have no eye pictures worth learning from, and with 128 presses per cell a few points are noise. Both stay because of the real photos above. Judging by all buttons never pressed a wrong one, but refused to press up to 41% of the time. A right press on the board of six takes 1.7 to 2.1 seconds; before all this it took 2.6 to 3.0.

The page also ignores the eyes for a moment while the screen jolts. That made no clear difference either.

To repeat these (Node.js, and for the first one SciPy and the dataset as above):

```bash
.venv/bin/python -m benchmarks.web_faces path/to/MPIIFaceGaze
.venv/bin/python -m benchmarks.web_select 8 16
.venv/bin/python demo/get_photos.py
.venv/bin/python -m demo.make_clips --numbers
```
