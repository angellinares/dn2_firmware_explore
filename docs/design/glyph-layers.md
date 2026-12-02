# Design: layers in the glyph editor and the glyph animator

Status: the owner agreed with the proposal on 2026-12-02. The model and its tests are written (`site/js/glyph-tools/glyph_layers.js`). The panel and the two pages are not.

## The problem

A glyph is one picture. To draw a dial with a moving hand, a user draws the dial again on every frame. To try a border, a user draws over the picture and uses Undo to go back. The two tools have no way to keep parts of a picture apart.

## The proposal

Each picture is a stack of layers. A layer is a 1-bit picture of the canvas's size. The tools draw on one layer, the active layer. The canvas shows all visible layers fused into one picture.

The files do not change. `glyphs.js`, `glyph-anims.js`, the `.bin` export and the GIF export hold the fused picture, as they do now. Nothing that reads those files sees a layer.

## How 1-bit layers fuse

A pixel is lit or dark. A layer has no "transparent" value, so a dark pixel of a layer changes nothing in every mode. The lit pixels of a layer act on the picture under it. The fuse starts from a dark canvas and takes the layers from the bottom to the top.

| Mode | A lit pixel of the layer | Logic | Use |
|---|---|---|---|
| Add | lights the pixel | result OR layer | The default. Draw parts and see them together |
| Cut | makes the pixel dark | result AND NOT layer | A hole, an outline gap, an eraser that you can move |
| Mask | keeps the pixel. Where the layer is dark, the result goes dark | result AND layer | A window: show the lower layers inside a shape only |
| Invert | flips the pixel | result XOR layer | A cursor, a highlight bar, a blink |

Mask is the one mode where the dark pixels of a layer act. It is in the set because a window is not possible with the other three.

These four modes are all the useful logic of two 1-bit pictures. The proposal has no opacity and no grey, because the display has none. A dither pattern on a layer does the work of opacity.

## A layer

A layer has a name, a mode, and a visible switch. The Layers panel lists the stack with the top layer first. Its actions are:

- add a layer above the active one
- duplicate
- delete
- one place up
- one place down
- merge down: the layer and the one under it become one layer, by the layer's mode
- fuse all: one layer that holds the picture as shown
- solo: show the active layer alone while the switch is on

Each action is one Undo step. A new picture has one layer in the mode Add, and it behaves as the tools do now.

## The animator

A layer in the animator runs across all frames, as a track. Each layer is one of two kinds:

- **Moving.** The layer has its own picture on each frame.
- **Held.** The layer has one picture, and every frame shows it. A background, a frame border or a mask is drawn once.

The frame actions (add, delete, move, duplicate, Morph) act on all moving layers together, so the layers stay the same length. Morph makes its in-between frames for each moving layer by itself.

The other choice is a separate stack for each frame. It is simpler to build, but it gives no held background, which is the main use in an animation.

## Where the layers are kept

The glyph files hold fused pictures, so the layers need another place. The proposal:

- The browser's storage keeps the layers of the open file, by glyph name or animation name.
- "Save layers" downloads a `.json` project file, and "Open layers" loads one.
- A glyph that changes outside the tool no longer equals its stored fuse. The tool then shows the file's picture as one layer and tells the user.

The other choice is a second export in the same `.js` file. It keeps one file, but each program that reads the file must then ignore the new part.

## The Script panel

The Script panel draws on the active layer. A later step can add two commands, `layer "name"` and `blend add`, so that one script fills several layers. This step is not part of the first pull request.

## Limits

- 16 layers a picture.
- The fuse of 16 layers of 128 x 64 over 128 frames must run in the time of one redraw. Each layer is a row of bit words, so a fuse is one logic operation for each word.

## Tests

- Node tests of the fuse: each mode against a table of the four input pairs, and the order of the stack.
- Node tests of a hidden layer, of merge down in each mode, and of fuse all.
- Node tests of the animator's tracks: a held layer on every frame, frame actions on moving layers, Morph for each layer.
- A browser check of both pages: draw on two layers, change a mode, merge, Undo, reload the page, save and open a project file.
- The saved `glyphs.js` and `glyph-anims.js` of a layered picture equal the files of the same picture drawn on one layer.

## Decisions (the owner, 2026-12-02)

1. The four modes are Add, Cut, Mask and Invert.
2. The animator's layers are tracks, moving or held.
3. The layers are kept in the browser's storage and in a project file.
4. The limit is 16 layers.
5. Both tools come in one pull request.
