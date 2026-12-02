# Design: layers in the glyph editor and the glyph animator

Status: the owner agreed with the proposal on 2026-12-02. The branch has the model (`site/js/glyph-tools/glyph_layers.js`), the Layers panel (`glyph_layers_panel.js`), the two pages and their tests. The section "Details decided in the build" lists the choices that this text did not make.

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

## Details decided in the build

These choices fill gaps in the proposal. The owner can change each one.

The panel and the tools:

- The panel lists the top layer first. A row has a button that makes the layer active, a small picture, the name, the mode and a Shown switch. In the animator, a row also has a Held switch.
- The keys `[` and `]` make the layer under or over the active layer active. A change of the active layer is not an Undo step.
- Solo is an Undo step, as the proposal says for each action. It changes the canvas only. The previews, the rows box and the files keep all the visible layers.
- Erase on a layer makes the pixels of that layer dark. It does not cut the layers under it. A Cut layer does that.
- A merge down that is not exact is still one Undo step. The status line says that the picture can change, and why.
- The note under the panel says when the active layer is hidden, because what the user draws then does not show.

The glyph editor:

- The rows box shows the fused picture. With more than one layer, typing in the box does not apply the rows. Apply rows puts them on the active layer.
- Revert gives the saved glyph as one layer. Undo gives the layers back.
- Copy into gives the glyph the layers of the free canvas.
- The fill preview, the Script panel and an imported `.bin` frame act on the active layer.
- A glyph opens with its top layer active.

The animator:

- A new animation is one moving layer. A new layer is moving and as long as the animation. A held layer that becomes moving gets its picture on each frame.
- A moving layer that becomes held keeps the picture of the frame shown. When no moving layer is left, the animation has one frame. Add frame then says what to do.
- "Replace all frames" from a script, or an imported `.bin` file, puts the frames on the active layer and makes it moving. The other moving layers get dark frames at their end, or lose their last frames, so that all layers keep one length. Held layers stay.
- "Add after this frame", "Add as new frames" and "Insert after this frame" put the new frames on the active layer. The other moving layers get dark frames at the same place.
- A fill on a range of frames on a held layer fills its one picture.

The storage and the project file:

- The keys are `glyph-tools.layers.editor.glyph.<id>`, `glyph-tools.layers.editor.canvas` and `glyph-tools.layers.anim.<name>`. A stack of one visible Add layer is not kept, because the file's picture is enough.
- The free canvas of the last visit comes back with its size and its layers.
- New and Delete in the animator remove the entry of that name.
- When the storage fails, the layers stay for the page only. The status line says so once, after the note of the action. A large animation, for example 16 layers over 128 frames, does not fit in the browser's storage and stays for the page only.
- "Save layers" downloads `<name>_layers.json`. "Open layers" in the editor puts each layer's first picture on the glyph when the size is the same. A file of another size opens as a free canvas of that size. In the animator, a file of the same size replaces the layers of the animation. A file of another size opens as a new animation.

## Decisions (the owner, 2026-12-02)

1. The four modes are Add, Cut, Mask and Invert.
2. The animator's layers are tracks, moving or held.
3. The layers are kept in the browser's storage and in a project file.
4. The limit is 16 layers.
5. Both tools come in one pull request.
