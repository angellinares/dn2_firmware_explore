# Glyph editors: a centre action and a script panel

Labels: `proposal`

This issue proposes two additions to the Glyph Editor and the Glyph Animator. Both editors get
them, because they share the tool code.

## 1. The need

- To centre an element, the user counts cells. The only moves are a drag and the arrow keys.
- To draw an animation, the user draws each frame by hand, or uses Morph between two key frames.
  A ball that grows, a line that sweeps or text that scrolls takes many frames of hand work.

## 2. The centre action

The user sees a new group of three buttons at the end of the tool bar:

| Button | Key | What it does |
|---|---|---|
| Centre on the canvas | `C` | Centre across and up and down. |
| Centre across | none | Centre left to right only. |
| Centre up and down | none | Centre top to bottom only. |

- With a selection, the action centres the lit pixels in the selection. The pixels stay lifted, as
  after an arrow key. Enter drops them. Escape puts them back.
- A selection with no lit pixels centres its own box.
- With no selection, the action centres all the lit pixels of the frame, as one undo step.
- The shortcut help (`?`) lists the `C` key.

**The rule for an odd gap.** The gap is the canvas size minus the size of the element. The space
before the element is the gap divided by 2, rounded down. Thus the extra cell goes to the right
and to the bottom. The same rule applies in both axes.

On a 16 x 16 canvas, one pixel goes to cell 7,7. On a 17 x 17 canvas, it goes to cell 8,8.

## 3. The script panel

The user sees a Script card beside the canvas. In the editor it is a third column. In the animator
it is in the right column, under the Knob card. At phone width the card goes under the other cards.

The card holds:

- a text box for the script, with the example below in it at the start.
- a line that shows the count of frames, or the error.
- a live preview that plays the frames, with a slider to pick one frame.
- the page's buttons, and an Examples list. An example from the list replaces the text in the box.
  Ctrl+Z in the box brings back the text from before.
- a Script reference that folds open.

The buttons in each editor:

| Editor | Button | What it does |
|---|---|---|
| Glyph Editor | Put this frame on the canvas | The frame in the preview replaces the drawing. |
| Glyph Animator | Replace all frames | The frames of the script replace the animation's frames. |
| Glyph Animator | Add after this frame | The frames of the script go after the current frame. |

- The frames are ordinary frames. The user edits them by hand and saves them as before.
- Each button is one undo step.
- The script runs again 200 ms after each change, and when the canvas size changes.
- A click on a button in those 200 ms runs the new text first. Thus a button never takes the frames
  of an older text.
- The browser keeps the text of the script. Both editors share it.
- An error names its line and says what is wrong. A click on the error selects that line.
- After an error, the preview, the slider and the buttons show no frames. The preview keeps its size.
- An empty script, or a script of notes only, makes no frames. The line says that the script is
  empty, and the buttons are off.

This example makes 12 frames:

```
frames 12
each f:
  clear
  circle center r=f/2
  line 0,8 to f,8
  shift x=1
```

## 4. The script language

The language is our own, with one command on each line. Indented lines make a block under an
`each` line or a `repeat` line. A `#` starts a note.

| Command | What it does |
|---|---|
| `frames 12` | Make 12 frames. Put it before `each`. |
| `each f:` | Draw the indented lines once for each frame. `f` is 0 on the first frame. |
| `repeat 4 as i:` | Do the indented lines 4 times. `i` is 0, 1, 2 and 3. |
| `let r = f/2 + 1` | Give a name to a value. |
| `let x = ease 0 to 10 sine-inout` | In `each`, a value that goes from 0 on the first frame to 10 on the last. |
| `clear` | Make all pixels dark. |
| `pixel 3,4` | Light one pixel. |
| `line 0,8 to 15,8` | A line from one point to another. |
| `rect 2,2 to 9,6` | A rectangle from one corner to the other. `rect 2,2 size 8,5` gives the size. |
| `circle center r=4` | A circle round a point, with the radius `r`. |
| `text "HI" at 1,1` | Text in the 3 x 5 font, with its top left at the point. |
| `shade noise(x/4, y/4)` | Light each pixel where the value is more than 0.5. Add `dither` for grey levels. |
| `filled`, `dark` | After a shape: `filled` fills it, `dark` draws it dark. |
| `shift x=1 y=-1` | Move the picture. Add `wrap` to bring the pixels in at the other side. |
| `mirror`, `flip`, `invert` | Mirror left to right, flip top to bottom, or swap lit and dark. |
| `width`, `height`, `center` | The size of the canvas, and its centre point. |
| `seed 7` | Start the random numbers and the noise from 7. |
| `rand(0, 10)` | A random number from 0 up to 10, never 10. `rand()` goes from 0 up to 1. |
| `randint(0, 15)` | A random whole number from 0 to 15. Both ends can come. |
| `noise(x/4, y/4, f/8)` | Smooth noise from 0 to 1. It takes one, two or three values. |
| `circle center r=1 + noise(f/3) * 6` | `noise`, `rand` and `randint` are values. Each place that takes a number takes them: a point, a size, a radius, a shift, a repeat count, a seed. |

Rules:

- A point is `x,y` or the word `center`. The point `center` is at
  (floor((width - 1) / 2), floor((height - 1) / 2)), the rule of the centre action.
- `text "HI" at center` centres the text on the canvas.
- Numbers use `+`, `-`, `*`, `/`, `%` and parentheses. The result of `%` is never less than 0.
- The script rounds a position or a size to the nearest whole number. A value of .5 goes up.
- The picture carries on from one frame to the next. Use `clear` to start each frame dark.
- Without `each`, the script makes one frame. With `frames 4` and no `each`, it makes 4 copies.
- The ease curves are those of Morph: `linear`, `quad-in`, `quad-out`, `quad-inout`, `cubic-in`,
  `cubic-out`, `cubic-inout`, `sine-in`, `sine-out` and `sine-inout`.
- A function puts its values in parentheses, as in `rand(0, 10)`. The parentheses show where the
  value ends, also in a point, as in `pixel randint(0, 15), randint(0, 15)`.
- In `shade`, the names `x` and `y` are the column and the row of each pixel. A `let x` of the
  script comes back after the `shade` line.
- `shade ... dither` uses the 8 x 8 Bayer pattern of Morph and the Fills card. A value of 0.25 lights
  one pixel in 4.

## 5. Random numbers and noise

A script gives the same frames on every run and in every browser. The random numbers come from
a seed, not from the clock.

- The generator is mulberry32, a small public 32-bit generator. It uses whole-number arithmetic
  only, so each browser gives the same numbers.
- Without a `seed` line, the seed is 1.
- `seed` takes a number or a sum. The script rounds it to a whole number.
- Each `rand` and each `randint` takes the next number of the sequence. The sequence starts again
  only where a `seed` line runs.

**The seed and the frame number.** The place of the `seed` line sets how the numbers change from
frame to frame:

| Script | What the frames show |
|---|---|
| no `seed` line, or `seed 7` above `each` | One sequence runs on through all the frames. Each frame gets new numbers, and the scatter flickers. |
| `seed 7` in the `each` block | The sequence starts again on each frame. Each frame gets the same numbers, and the scatter stays still. |
| `seed 7 + f` in the `each` block | Each frame gets its own sequence. The scatter flickers, but frame 3 is always the scatter of seed 10. |

We chose a sequence that starts again only at a `seed` line. Thus the user picks still or
flickering scatter with one line, and no new word is necessary. With `seed 7 + f`, a change to one
frame's commands does not change the numbers of the other frames.

**The noise.** `noise` is Ken Perlin's improved gradient noise, in 3 dimensions.

- The seed shuffles the noise's table of 256 numbers. The same seed and the same values always give
  the same noise.
- `noise` does not take numbers from the sequence of `rand`. A `noise` call does not change the next
  `rand` value.
- The value goes from 0 to 1. Most values are between 0.3 and 0.7.
- The noise is 0.5 at each whole-number point. Divide the values, as in `x/4`, to see its shape.
- `noise(x)` is `noise(x, 0, 0)`, and `noise(x, y)` is `noise(x, y, 0)`.
- For a field that moves, keep one seed and give the frame number as the third value, as in
  `noise(x/4, y/4, f/8)`. A `seed 7 + f` line makes a new field on each frame, and the field flickers.

This example makes a cloud that moves, on a 16 x 16 glyph. The Examples list has it as "Moving cloud":

```
frames 32
each f:
  clear
  shade noise(x/4, y/4, f/8)
```

Add `dither` at the end of the `shade` line for grey levels.

## 6. Limits

The page does not run the text as JavaScript. A parser and an interpreter read it. A script stops
with an error when it goes past one of these limits:

| Limit | Value |
|---|---|
| Frames | 128 |
| Loop passes, all loops together | 20000 |
| Commands run | 200000 |
| Run time | 400 ms |
| A position, a size or a radius | -1024 to 1024 |
| The length of a text | 200 characters |

- One `shade` line is one command. The time limit stops a `shade` that takes too long.
- A `shade` of noise on 128 frames of 128 x 64 finishes inside the limits. On a laptop in Chrome it
  takes about 150 ms.
- A `repeat` loop over each pixel of 128 x 64 stops at the loop limit after two frames. Use `shade`
  for a value at each pixel.

## 7. Decisions for the owner

1. The key: `C` centres on both axes. The two other buttons have no key.
2. The first frame: `f` counts from 0, so that `f/2` and `ease` start at the first value.
3. The start picture: each script starts from a dark canvas, not from the current frame.
4. The spelling: the language uses `center`, as in the approved example. It also takes `centre`.
5. One `each` block: a script has at most one, and no line comes after it.
6. The seed: the sequence starts again only at a `seed` line. Without a `seed` line, the seed is 1.
7. The names: `rand`, `randint` and `noise` use parentheses. The other commands use words, as in
   `ease 0 to 10`.
8. The new command `shade`: the script language has no `if`. Thus `shade` is the way to light a
   pixel from a value. In it, `x` and `y` are fixed names.
9. The noise range: we keep the classic value as (n + 1) / 2. Most values are near 0.5. A scaled
   noise gives more contrast, but it is not the classic noise.
