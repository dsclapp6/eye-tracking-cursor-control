# Build log

How a webcam came to move a cursor, what went wrong on the way, and what is still unknown.

## The idea, and why it is hard

When you look from one side of the screen to the other, your eyeballs turn. A webcam can see that, because the iris
(the coloured ring) shifts within the eye opening. Measure the shift, and you can work out where the person looks.

The trouble is scale. Looking one centimetre further along the screen moves the iris by about **0.2 millimetres**.

![A 0.2 mm movement of the iris moves the gaze 1 cm on the screen](docs/eye.svg)

In a webcam picture that is a fraction of a pixel. Dim light, glare, a blink or a tilt of the head can all change the
measurement by more than that. Professional eye trackers use infrared lights and special cameras for this reason. With
a webcam, being a few centimetres off is normal, so the real question became: *how do you click a small link with a
pointer that is a few centimetres off?*

## Step 1: finding the eyes

Finding a face and its irises is a solved problem, and a small project would not solve it better. I used MediaPipe, a
free Google library with a ready-trained model that marks 478 points on a face.

**What went wrong: the library phones home.** Its small print says it sends usage statistics to Google (not pictures).
An early version of the README said everything stayed on the Mac, which was not the whole truth. The fix was to run
that library in its own separate process and have macOS refuse it any network access. A test now tries to connect from
such a process and checks that it fails.

## Step 2: from eyes to screen

*Calibration* means looking at dots in known places so the program can learn how your eye movements match the screen.

The textbook way is to fit a curve through the dots. It knows nothing about eyes, so if you move your head afterwards
it goes wrong. Instead, this program starts from simple eyeball geometry: where the eyes are, how far away, and which
way they point. The dots then only correct that starting guess for your own eyes and camera.

I compared the two with simulated people, because there the true answer is known. After a head shift of about 4 cm, the
textbook curve was 3.4 cm off and the geometry-based version 1.4 cm. With sloppier measurements it was 4.1 against 3.1.

Nine dots were slightly better than five, so nine stayed. To keep it quick, the calibration is saved, and one dot is
enough to touch it up next time.

## Step 3: holding the cursor still

Even when you stare at one spot, the measured point jitters. The usual cure is a smoothing filter, but smoothing also
makes the cursor lag.

Eyes do not glide, though. They rest on a spot, then jump to the next one. So I wrote a small detector for exactly
that: hold still and average while the eye rests, and jump when several measurements in a row agree on a new place.

![A shaky raw signal, and the steadied one that holds still and then jumps](docs/steadying.png)

*One simulated person looking at one place, then another.*

**What went wrong:** the first version was slow on small movements. When it noticed a move, it went to the average of
the last eight measurements, and some of those were from *before* the move, so it landed halfway. Landing on the newest
three instead halved the delay in a side-by-side test.

It ended up the steadiest of the seven methods compared. It is not the fastest: for small movements the standard
filters react sooner. For clicking I preferred a cursor that holds still.

**A mistake in the measuring, too:** my first speed test scored the unsmoothed signal as the *slowest*, which makes no
sense. It was really measuring shakiness. The test was replaced before any decision was made from it.

## Step 4: clicking with a coarse pointer

This is what makes it usable.

![Three buttons fit inside the error circle on the page; in the close-up only one does](docs/zoom.svg)

The error on the screen cannot be shrunk much, but the picture can be enlarged. So the first long blink opens a 4x
close-up, and the second one clicks. The circle of uncertainty stays the same size while the buttons grow. Snapping
then pulls the aim onto the nearest button.

Simulated people with webcam-like errors tried to hit the same buttons in different ways:

| Method | Buttons hit |
|---|---|
| Click straight away | 6% |
| Click straight away, with snapping | 32% |
| 3x close-up with snapping | 75% |
| **4x close-up with snapping** | **90%** |
| 5x close-up with snapping | 97%, but a third slower |

**An idea that did not work:** every click reveals where you were really looking, so the program could learn from each
one. It sounded good, and it was built. In the test it made things slightly worse (85% instead of 90%), probably
because every missed click teaches the wrong lesson. It was removed.

Two steps take about twice as long. They also prevent accidents, because one unintended blink only opens a close-up, which
closes again by itself.

Telling a deliberate blink from a normal one is done by time: ordinary blinks are over in a fraction of a second, so
only 0.3 to 1 second counts. There was one more trap. While the eyelids close they cover the iris, and the measured
gaze dives downwards. The click therefore uses where you were looking just *before* the blink.

## Step 5: keeping it safe

A program that moves your mouse must be easy to stop. It starts switched off. Esc stops it whichever app is in front,
and so does touching the mouse or leaving the picture. It never switches itself back on. The on switch and Esc are
read in the same way, so if the Mac does not let the program see the keyboard, it cannot be switched on at all.

## Testing without a person

The program was built where no webcam was available. So the tests use a simulated person: a 3D head with eyeballs that
looks at things, blinks, sways and gets measured imperfectly. They play through every mode, including the safety stops.

That caught real bugs, such as a division by zero that would have crashed the accuracy test the first time anyone used
it. Watching the simulated demo showed another: the close-up could pull the aim towards a button just outside the
picture, which nobody could see.

It also caught bugs in the tests themselves. In one, the simulated person blinked naturally every four seconds and
retried every four seconds too, so each retry was spoiled by a natural blink and the test never ended.

Installing from scratch in an empty folder caught one more: the download step failed on a normal Python installation,
because it lacks the certificates needed for secure downloads. The Mac's own download tool does the job now.

But a simulated person is only as realistic as my guesses. It can show that one method beats another under the same
conditions. It cannot say how accurate this is for you.

## What is still unknown

- The accuracy with a real face, a real webcam and real light. The app has a test that measures it.
- Real cursor movements and clicks, and snapping in real apps, which need permissions only the Mac's owner can give.
- Whether the geometry-based calibration keeps its lead on real eyes. Once someone has calibrated,
  `python -m benchmarks.compare calibration` checks that on their own data.

This log will be updated when those are measured.
