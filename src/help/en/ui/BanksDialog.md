Every one of a component's banks, a tile each, drawn as the media browser
draws a file of the kind.

- **Click** a tile to pick it, and the component plays it: play a note to hear
  it in the patch.  **▶** marks the one it is playing.  Nothing is changed
  until Close.
- **Ctrl** or **Shift** click to pick several, **drag** across empty space to
  pick every tile the band touches, **Ctrl-A** for all of them, and the
  **arrow keys** to walk the tiles.
- **Drag** a tile to move it, and the others picked with it.
- **Right-click** for what can be done with what is picked: **Rename…**
  (**F2**), **Copy** (**Ctrl-D**), a copy of each after the last, **Save…**
  (**Ctrl-S**) and **Delete** (**Delete**).
- **Double-click**, **Enter** or **Close** keeps the bank picked last on show;
  **Cancel** or **Escape** puts back the one that was.

Every change is a step of the component's own undo.

## tool.add

**Add…** brings banks in from the library, after the last: every bank of every
file picked.

## tool.delete

Deletes the banks picked, after asking where there is more than one.  There is
always a bank: deleting them all leaves a blank one.

## tool.save

Writes banks into the library as one file of the kind: **Save…** the picked,
**Save All…** every one.  A file of one bank is that bank's own file.

## part.carry

Where the banks refer to files -- a Wavetable's tables, a Sampler's or a
reverb's samples -- the file saved refers to them too, unless this is on: then
what they refer to is written into it, and it stands alone.  A table goes in
as its document or its `.wav`'s own bytes, a sample as its file's own bytes.
Opened, carried audio goes into your library once, under the file's name.
