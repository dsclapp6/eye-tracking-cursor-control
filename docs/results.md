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

The real photos need SciPy and the [MPIIFaceGaze dataset](https://datasets.d2.mpi-inf.mpg.de/MPIIGaze/) (940 MB, for non-commercial research):

```bash
.venv/bin/python -m pip install scipy
.venv/bin/python -m benchmarks.real_faces path/to/MPIIFaceGaze
```

## Pressing buttons on the website

Simulated people only (`python -m benchmarks.web_select`): 4 of each kind, 25 presses each, on the website's 16 desktop buttons. The page's own gaze.js and pointer.js do the tracking.

| | right button | wrong button | nothing in 8 s | median seconds | check miss |
|---|---|---|---|---|---|
| tidy, before: blink twice, 9 dots | 100% | 0% | 0% | 2.8 | |
| tidy, after: look 1 s, 50 dots | 91% | 1% | 8% | 1.4 | 0.7 cm |
| rough, before: blink twice, 9 dots | 93% | 4% | 3% | 2.8 | |
| rough, after: look 1 s, 50 dots | 78% | 17% | 5% | 2.0 | 1.2 cm |

Calibration dots on real photos (MPIIFaceGaze, 14 people): 9 dots miss by 5.0 cm, 25 by 3.5, 50 by 3.2.
