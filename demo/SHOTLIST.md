# Recording the demo

About 25 seconds, one take, hands visibly off the keyboard once it starts.

**Before recording**

1. Turn on Do Not Disturb and close anything private. The whole screen is recorded.
2. Open Safari on a simple public page with a few large links, and leave it in front.
3. Run `./run.sh --distance 60 --show-eyes` with your measured distance. Press 1 to calibrate, then 3 to practise
   until you hit most buttons.
4. Press 4 for the eye cursor. Your eyes now appear in the small panel at the bottom right.
   Leave out `--show-eyes` if you would rather not be in the video.

**Recording**: press Shift+Command+5, choose *Record Entire Screen*, then *Record*.

| Seconds | Shot |
|---|---|
| 0–3 | Press Control+Option+G. The panel turns green. Hands away. |
| 3–9 | Look slowly around the page: left, right, top, bottom. The cursor follows. |
| 9–15 | Look at a link, shut both eyes for half a second. The close-up opens. Aim and blink again. The page opens. |
| 15–21 | Do it again with a smaller target. |
| 21–25 | Press Esc. The panel says it stopped. |

Stop from the menu bar. Keep a miss if there is one: it is more believable than a perfect take.

**Make the web version** (the recording itself is never committed):

```bash
.venv/bin/python demo/make_demo.py ~/Desktop/recording.mov --start 2 --length 25 --still 12
```

This writes `demo/demo.mp4` (under 10 MB, H.264) and `demo/still.jpg`. Watch the clip once for anything private
before sharing it.
