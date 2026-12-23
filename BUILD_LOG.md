# Build log: Eye Tracking Cursor Control

How a webcam came to move a cursor, and what went wrong on the way. Back to the [README](README.md).

## The idea

When you look from one side of the screen to the other, your eyeballs turn. A webcam can see that, because the iris (the colored ring) shifts within the eye opening. Measure the shift, and you can work out where the person looks.

The trouble is scale. Looking one centimeter further along the screen moves the iris by about 0.2 millimeters.

In a webcam picture that is a fraction of a pixel. Dim light, glare, a blink or a tilt of the head can change the measurement by more than that. Professional eye trackers use infrared lights and special cameras for this reason. With a webcam, being a few centimeters off is normal, so the real question became: *how do you click a small link with a pointer that is a few centimeters off?*

## How it works

### Finding the eyes

Finding a face and its irises is a solved problem, and a small project would not solve it better. I used MediaPipe, a free Google library with a ready-trained model that marks 478 points on a face. Everything after that was written here.

### From eyes to screen

*Calibration* means looking at dots in known places, so the program can learn how your eyes match the screen. The textbook way is to fit a curve through the dots. That curve knows nothing about eyes, so it goes wrong when you move your head. This program starts from simple eyeball geometry instead: where the eyes are, how far away, and which way they point. Your dots then only correct that starting guess.

### Holding still

Even when you stare at one spot, the measured point jitters. The usual cure is a smoothing filter, which also makes the cursor lag. But eyes do not glide. They rest on a spot, then jump to the next. So a small detector does exactly that: it holds still and averages while the eye rests, and jumps when several measurements in a row agree on a new place.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steady-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steady-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steady-dark.svg">
  <img alt="Sideways position over four seconds. The raw gaze shakes all the time; the cursor holds still, then jumps 6 cm when the eyes do." src="docs/steady-light.svg" width="100%">
</picture>

*One simulated person looking at one place, then another.*

### Clicking

The error on the screen cannot be shrunk much, but the picture can be enlarged. The first long blink opens a 6x close-up and the second one clicks. The uncertainty stays the same size while the buttons grow. The aim is also pulled onto the nearest button, and looking at an edge of the close-up slides the view that way.

### Stopping

A program that moves your mouse must be easy to stop. It starts switched off. Esc stops it whichever app is in front, and so does touching the mouse or leaving the picture. It never switches itself back on. The on switch and Esc are read in the same way, so if the Mac does not let the program see the keyboard, it cannot be switched on at all.

## What went wrong

### The library was phoning home

MediaPipe's small print says it sends usage statistics to Google (not pictures). An early README said everything stayed on the Mac, which was not the whole truth. Now the library runs in its own process, and macOS refuses that process any network access. A test tries to connect from such a process and checks that it fails.

### The cursor landed halfway

The steadying was slow on small movements. When it noticed a move, it went to the average of the last eight measurements, and some of those were from *before* the move. Landing on the newest three instead halved the delay in a side-by-side test. It ended up the steadiest of the seven methods compared. With a shaky webcam signal it is also the slowest on small movements. For clicking I preferred a cursor that holds still.

### The speed test was measuring shakiness

My first speed test scored the unsmoothed signal as the *slowest*, which makes no sense. It was really measuring how shaky each method was. It was replaced before any decision was made from it.

### Learning from clicks made it worse

Every click reveals where you were really looking, so the program could learn from each one. It sounded good, and it was built. In the simulated test it hit 85% of the buttons instead of 90% (with the 4x close-up used at the time), probably because every missed click teaches the wrong lesson. It was removed.

### Blinking moved the target

A long blink means click, but while the eyelids close they cover the iris, and the measured gaze dives downwards. The click now uses where you were looking just *before* the blink.

### It aimed at buttons nobody could see

Watching the simulated demo showed the close-up pulling the aim towards a button just outside the picture. Only visible buttons count now.

### The test that never ended

There was no person to test on, so the tests use a simulated one: a 3D head with eyeballs that looks at things, blinks, sways and gets measured imperfectly. It blinked naturally every four seconds, and retried every four seconds too. Each retry was spoiled by a natural blink, forever.

### Installing from scratch failed

In an empty folder, the download step failed on a normal Python installation, because it lacks the certificates needed for secure downloads. The Mac's own download tool does the job now.

### The simulated people were too easy

My simulated people missed by about 2.5 cm after calibration. Then I tested the calibration on a public set of 37,667 real webcam photos of 15 people, where the true gaze point is known. The typical miss was 4.5 cm.

Two good things came out of it. The geometry-based calibration beat the textbook methods on real eyes too (about 6 cm). And when I hid the irises from it, the miss grew to 8.4 cm, so it really does follow the eyes and not just the head.

The bad news was the close-up. With misses that large, the button you want is often just outside it. I gave the simulated people errors of the real size, and the share of buttons hit fell from 85% to 57%. The fix has two parts: the view now slides when you look at its edge, and it enlarges 6 times instead of 4. That brought the share back up to 84%, and made each click faster.

### An independent test found seven faults

Someone else's test scripts broke the app in ways mine had not tried. I ran the same scripts before and after the fixes.

| What was tried | Before | After |
|---|---|---|
| The demo video's three clicks | One missed its link by 25 points and still got the green "clicked" ring | Every click is checked: green for a hit, red for a miss |
| Narrow eyes (opening ratio 0.20 and 0.17): leave, and come back in mid-blink | Judged shut 100% of the next 20 seconds | Judged shut 4% of the time, which is its ordinary blinks |
| Very narrow eyes (0.15) | Judged shut all the time | 5% before leaving, 4% after |
| A damaged calibration file (empty, cut in half, or text) | Crash at start | Says so, keeps the file, asks for a new calibration |
| Touch-up with the eyes shut | Accepted; the aim moved 18 cm | Refused |
| Calibrate without a measured distance, then start with one | Called the old guess "measured" | Calls it guessed |
| 18 faults put into the code on purpose, one at a time | Self-check caught 9 | Caught all 18 |

Three of these taught me something.

#### The lockout

The program decides "shut" by comparing with how open your eyes usually are. It started from an average person and only learned from eyes it already believed were open. For narrow eyes that never happened. It now learns your usual opening while you calibrate, and keeps it when you leave the picture.

#### The missed click

The earlier report had found the same miss in the first demo, so I looked for a fault at the top edge of the screen. There was none: in a separate test, buttons there were hit as often as buttons elsewhere. The demo had simply picked the unluckiest of six simulated people. It now shows another one, and the README gives the result for all six.

#### The self-check

It replaced the whole Mac part with a stand-in, so it could not notice a wrong key code for Esc or a mouse button that is pressed and never released. It now builds the real Mac events and reads them, without sending them. A second round of testing found one more gap: removing the fix for narrow eyes went unnoticed. The check now calibrates a narrow-eyed simulated person too.

### The numbers changed with the order of the tests

Rerunning the steadying comparison gave 0.51 cm of shake where it had said 0.86 cm before. Nothing in the program was different. The comparison reused people who had already sat through another test, so the random jitter was different, and 12 recordings were too few to even it out. Each comparison now gets fresh people, and this one uses 192 recordings. The order of the methods held; the old figures for rough people (1.02 and 0.37 seconds for the two jumps) became 0.81 and 0.30.

### Moving it into a web page

The website runs the same method in JavaScript. A rewrite can go wrong in small ways that nobody notices, so a test feeds both versions the same input. They gave the same calibration, cursor path and 44 clicks for six simulated people, and the same gaze points for 7,500 real photos.

- **The close-up was too close.** Enlarging 4 times filled the view with one blank piano key. The page has big buttons, so 2.5 times is enough.
- **The library phones home here too.** The browser version of the face library also tries to send usage statistics to Google. The page has a security policy, a list of addresses it may contact, and that list holds only the site itself. I watched the browser refuse the request, and the face finder carried on. Later I also stopped the request where it starts, so it no longer leaves an error in the console.
- **A browser does not know how big your screen is.** The page assumes a typical size, so the error it shows you in centimeters is approximate.
- **It praised eyes that never moved.** On a phone, a tester's fake eyes that stared at one spot were told their 2.9 cm miss was normal. Every miss is small on a small screen. The page now compares your miss with what always guessing the middle of that screen would score, and says so when it is hardly better.
- **My test clicked at random.** On a busy computer, a blink that should last 0.45 seconds took anything up to several. I gave the test page its own clock, which moves one video frame at a time, and the results stopped depending on the computer.

- **The first page explained too much.** It had 467 words around a small demo. The next one was a drawn eye that filled a dark screen, whose iris became the calibration dot. It did not last either, as the last story below tells.

I tested the whole visit, from calibration to the game, with simulated eye measurements in Chrome's engine, and the live face finder with real photos of six people. In Firefox and in Safari's engine I opened the pages and used the mouse.

### Looking up and down (still open)

On the real photos the typical miss is 3.0 cm up and down against 2.2 cm sideways. The eyelids cover the top and bottom of the iris, and the eye opening is much wider than it is tall, so there is less to measure. More calibration dots help: with 27 photos instead of nine, the miss falls from 4.5 to 3.3 cm overall. But nobody wants to look at 27 dots before using a mouse, so I kept nine.

### The second website

With a real camera the calibration was poor, pressing by blinking did not work, and nothing past the moths was easy to find. So the site changed:

- **Calibration** now has two kinds. Thorough, the default, shows 50 dots in two shuffled rounds, then checks nine parts of the screen and adds dots wherever it still misses. Quick keeps the nine dots. I chose this on the real photos: with 14 people, 9 dots missed by 5.0 cm, 25 by 3.5 and 50 by 3.2. Richer models gained at most 0.05 cm, which is noise, so the model stayed.
- **Pressing** is by looking at a button for one second, with a line filling along its bottom edge. A blink or a short glance away does not reset it, and the cursor is pulled onto a nearby button. Blinking is now an option.
- **The mouse and touch** always work, and a menu at the top leads to the moths, the piano, the scenes and the desktop.

The first version of looking to press was quick but careless: unsteady simulated people hit the wrong button 23% of the time. My first count said 17%, because the benchmark had a button that could never be pressed and gave the two versions different targets. Slowing the fill near a neighbor helped, but cost time. What worked was the old lesson again: when the gaze strays close to a second button, a close-up opens halfway through, and holding for 0.7 s inside it presses. On 24 simulated people I had not tuned on, wrong presses fell to 5% at 1.8 s (`benchmarks/web_select.py`). Real people still have to try it.

For a while each press also taught the calibration a little, the idea the Mac app had already dropped. Over 24 simulated people it made no real difference: averaged over the two shakier kinds and both calibrations, 9.6% wrong presses with it and 8.5% without. It also redid the whole calibration after every press. So it went.

The website also forgot everything when you left, so every visit cost another two minutes. Now your browser keeps the last calibration, as numbers only, and one dot fits it to how you sit today, as in the Mac app. If the dot is off by more than 5 cm, the page asks you to calibrate again.

### Reflections, movement and no more zoom

Next I worked on two harder cases that the public photos and the simulator both cover: reflections on lenses, and a screen that moves. I also took out the close-ups, which zoomed in before every press.

**The zoom had to go.** Without it, and with nothing else changed, simulated people pressed the wrong button 27% to 48% of the time instead of 5% to 22%. Three things could replace it:

- **A better calibration.** It helped on real photos, but nowhere near enough for small buttons.
- **Pressing only when one button clearly beats all the others.** It never pressed a wrong one. It also pressed nothing up to 41% of the time.
- **Bigger buttons.** Wrong presses fell to between 1% and 14%. This won, so the desktop's little icons became three buttons that fill the screen, and the piano went from many keys to five.

The drawn eye also flew toward the visitor at every change of screen. I had stopped noticing it. It is a plain fade now.

**Glasses.** The old calibration averaged both eyes, so a reflection on one spoiled both. Now each eye has its own model, which also sees a picture of it 12 by 7 dots small. If something bright covers one iris, the other eye takes over. Those little pictures brought the largest gain on real photos: 3.2 to 2.4 cm after 50 dots, and 3.3 to 2.6 for people with glasses. The photos hold only five people with glasses, though, and almost no glare.

**A moving laptop.** Head position was already in the formulas, but calibrating with a still head teaches them little about moving. After a move of more than 4 cm, the miss was 5.4 cm. Twenty extra looks while leaning about bring it to 2.8.

**Learning from presses came back.** I had removed it twice, because it made no difference to simulated people. It still makes none. On real photos in the order they were taken, it is the best thing I found: 4.5 cm without it, 2.7 with it. Simulated people don't change over an afternoon the way real ones do, so I had believed the wrong test.

I still cannot tell which of these matters most in real use. The page has a Test button now, which measures the miss on your own screen and saves nothing.

### The page that stared back

I was proud of the drawn eye, but it was creepy: a dark page where a huge eye watches you while a camera does too. The eye, the dark, the moths and the piano are all gone. The page is white now, and the first thing on it is something to look at without a camera.

**Showing the error.** A demo of eye tracking needs a person whose true gaze is known, and photos that may be published. I found webcam photos of eight people looking at 21 dots, under a license that allows sharing with credit. Then I read what the people had agreed to: use in the study, in the collection and in scientific publications. A website is not on that list, so the license was not enough. The page draws each face as thin lines from the points found on it, one look a second, beside the screen the person was looking at. Every answer is computed without any photo of that dot.

The photos turned out to be mirror images. Writing in one of them read backwards, which gave it away. The collection also leaves out how big the screens were, so I assume 32 cm and say so.

**A stranger asked whether it could help a relative who can't use their hands.** The old page could not answer. The dots came up on an empty screen with no word about why, "I can't find a camera" gave nothing to check, and there was nothing useful to press at the end. Now it says what each step is for, lists what to check, and ends in a board that speaks phrases or spells words. It also says plainly that it can only press its own buttons.

**Twelve buttons were too many.** My first board had twelve, because more phrases looked more useful. Simulated people pressed the wrong one in 2% to 20% of tries, worst with glasses. With six, it was 0% to 7%. A second page of phrases costs two seconds. A wrong "I am in pain" costs more. So there are six, and eight only for picking letters, where a mistake can be undone.

**The demo never showed a button.** Someone who tried the page without a camera saw dots and misses, and never the thing it is for. So the same real answers now also land on the board's six buttons. Of 560 looks by eight people, 91% landed on the right one, and one person got only 83%. That is worse than my simulated people did. There is also a recording of the camera version with a simulated person, and it says so.

**The face that was never found.** Now and then the camera version said it could not see a face that was plainly there, and never recovered. MediaPipe reads each picture through the graphics chip. When the browser takes that away, every answer after it is "no face", with no error. I could cause the same thing by taking it away on purpose. The page now notices and starts a new face finder. It also does that whenever no face turns up for a few seconds, in case there are other causes.

**The window changed size.** Someone testing the page never got past the calibration: it stopped at "The window changed size", twice. A calibration only fits one window size, so I had thrown it away at any change, and a full-screen animation that ends late is a change. Now the dots wait until the size has held still for half a second. A change that lasts under a second only pauses them, and a longer one starts them again by itself. A finished calibration is kept, and returns if the old size does.

**Eyes that ignore the dots.** The same test used a video of a face that never looked at the dots, and the page blamed the light. Now it compares the dots with where the eyes point before any calibration. On photos of four people who did look, the two agree closely side to side (correlation 0.85 to 0.99). Below 0.6 the page says that the eyes didn't follow the dots, and lets nothing be pressed by looking.

**No way to start over.** Clear was hidden two screens deep. It now sits beside the message, on every screen. My first version was too low: a simulated person aiming at it pressed the letters below instead. It is taller now, and since eyes slip, it turns into Undo after a press.

## What it taught

- A coarse measurement can still be useful if the thing around it changes. Enlarging the picture did far more than any filter.
- Starting from how eyes work beat starting from nothing, on simulated people and on real photos.
- A simulation can show that one method beats another, but only for the troubles you thought to simulate. It cannot say how good either is in real life.

## How big must a button be?

The site says it needs big buttons, but never showed how big. All 840 measured looks are now drawn around one button, with a slider for its size. At 3 cm, half of them miss. At 8 cm, 95% land, and only 8 such buttons fit on a laptop screen. That is the trade every board like this has to make.

## What's next

- Accuracy with a live person at a live webcam. The app has a test that measures it.
- Real clicks, and the pull onto buttons, in real apps. They need permissions only the Mac's owner can give.
- The website with a live camera, in poor light, with reflections and with a screen that moves.
- Someone who needs a board like this should say what is wrong with it. No one who does has seen it yet.
- If the website's calibration holds up, move it into the Mac app.
