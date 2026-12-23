# Full results

Every test behind the numbers in the [README](../README.md). All of them use photos and videos of real people. Nobody has been measured at a live camera yet.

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

## Run them yourself

Run `./run.sh` once first, so that everything is installed. The real photos need SciPy and the [MPIIFaceGaze dataset](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/its-written-all-over-your-face-full-face-appearance-based-gaze-estimation) (940 MB, for non-commercial research):

```bash
.venv/bin/python -m pip install scipy
.venv/bin/python -m benchmarks.real_faces path/to/MPIIFaceGaze
```

## The website's calibration, on real photos

The website has its own calibration: one model per eye, which also sees a tiny picture of that eye. "Before" is the app's calibration, which the website used until December 2026. These are 13 of the same 15 people, those with enough photos from one day. Each number is the median miss for a person, averaged over the people.

| Typical miss | Before | Now | Glasses (4), before | Now | No glasses (9), before | Now |
|---|---|---|---|---|---|---|
| 9 dots | 4.8 cm | 4.1 cm | 4.7 cm | 4.3 cm | 4.8 cm | 4.1 cm |
| **50 dots** | **3.2 cm** | **2.3 cm** | **3.3 cm** | **2.5 cm** | **3.2 cm** | **2.2 cm** |
| Head moved over 4 cm since 60 dots | 5.4 cm | 3.9 cm | 5.1 cm | 4.0 cm | 5.5 cm | 3.8 cm |
| The same, 20 of the 60 while leaning about | 3.7 cm | 2.7 cm | 3.5 cm | 2.8 cm | 3.7 cm | 2.6 cm |
| One sitting, in time order | 5.4 cm | 4.4 cm | 4.8 cm | 4.2 cm | 5.7 cm | 4.5 cm |
| The same, learning from every third look | | 2.6 cm | | 2.8 cm | | 2.5 cm |
| Another day, 9 dots | 4.1 cm | 3.7 cm | 4.1 cm | 3.7 cm | 4.1 cm | 3.7 cm |
| The same, on top of last time's 50 | | 2.7 cm | | 2.8 cm | | 2.7 cm |

Read these with care:

- I chose the new model on these photos, so its numbers may be a little flattering. Every person is measured only on photos the model did not learn from.
- Four people with glasses are too few to speak for glasses in general, and their photos hold almost no strong reflections. The reflection check found 97% of bright patches I added to the numbers, and went off on fewer than 1 in 200 untouched photos. Whether it catches real glare is unknown.
- "Learning from every third look" knows exactly where the person looked. A press on the wrong button teaches the wrong place.

## Eight more people

A second public collection has eight people, each looking at 21 dots from five head positions. For each dot, the calibration used that person's other 100 photos. The screens' sizes are not given, so the miss is a share of the screen's width; on a 32 cm wide screen, 1% is 0.3 cm. The dots are assumed to be evenly spaced.

| Person | Typical miss | The nearest dot was the right one | The right button |
|---|---|---|---|---|
| 1 | 5.5% | 87% | 63 of 70 |
| 2 | 6.4% | 66% | 63 of 70 |
| 3 | 4.8% | 91% | 68 of 70 |
| 4, glasses | 4.2% | 90% | 63 of 70 |
| 5 | 4.2% | 91% | 66 of 70 |
| 6 | 4.7% | 82% | 59 of 70 |
| 7 | 6.7% | 69% | 64 of 70 |
| 8 | 4.2% | 89% | 69 of 70 |
| **Average** | **5.1% (1.6 cm)** | **83%** | **515 of 560 (92%)** |

This is easier than the photos above: they were all taken in one session, with more of them for the calibration.

"The right button" puts the talking board's six buttons over the whole screen, three by two, and asks whether the answer lands on the same one as the dot. The middle row of dots lies on the edge between buttons, so its 35 looks per person are left out. Each answer comes from one photo; the live version averages many, and the person can see the cursor and correct it.

The eye pictures are made of 3-pixel squares, 16 by 9 of them. Until December 23, 2026 they were 4-pixel squares, 12 by 7. The smaller ones brought the average here from 5.4% to 5.1%, and the 50-dot result above from 2.4 to 2.3 cm. Squares of 2 pixels gained almost nothing more.

One square button around each dot would have caught 52% of the 840 looks at 3 cm wide, 72% at 4 cm, 89% at 6 cm and 95% at 8 cm.

## Pressing by closing the eyes

The blinks are real, from the first 10 seconds of 40 interviews in which people talk to a camera. 28 of them were long and clear enough. A blink lasts a fraction of a second, so the frames with shut eyes were held for longer, as someone pressing a button would.

| Eyes shut for | Pressed exactly once |
|---|---|
| 0.8 s | 117 of 124 |
| 1.2 s | 117 of 124 |
| 2 s | 117 of 124 |

In 272 seconds of talking, when nobody meant to press anything, it pressed 11 times. That is why looking for a second is the default.

To repeat these (Node.js, and for the first one SciPy and the dataset as above):

```bash
.venv/bin/python -m benchmarks.web_faces path/to/MPIIFaceGaze
.venv/bin/python benchmarks/get_photos.py
.venv/bin/python -m benchmarks.webcam_photos
.venv/bin/python -m benchmarks.blinks path/to/videos
```
