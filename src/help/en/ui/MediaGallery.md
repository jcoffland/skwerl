The one file dialog.  Opening a file, saving one, and choosing a folder to move
into are the same three questions -- which library, which folder, which name --
so they are the same window.

It opens where the thing you are opening or saving belongs: a Distortion lands
in the distortion tables, a Sampler in the samples, and wherever you were last
in that place is where you come back to.

- **Click** a tile to select it; selecting auditions, and only Load commits.
- **Double-click**, or **Enter**, to take what is selected.
- **Arrow keys** walk the grid.
- **Ctrl** or **Shift** click to take several at once.
- **Drag** a tile out onto a component or the grid behind this dialog.

Saving asks for a name instead, and the tiles are the slots there are to write
over -- click one to save under it.

## part.search

Filters the whole library by name.  `kind:curve` filters by kind instead, which
is the same thing the icon strip does.

## part.kinds

Shows one kind only.  Press the lit one again for all of them.  It only appears
where more than one kind can be opened here.

## part.tree

Source over kind over folders.  **Local** is your own library and is where
saving goes; **Skwerl** is what shipped and is read-only.

Selecting a folder shows everything under it, so picking a kind shows its whole
library rather than the few files at its root.

## part.grid

What is in the folder the tree has selected, or -- while searching -- what
matched, wherever it lives.  Large folders show the first few hundred and say
so.

## part.name

What the file will be called.  The extension is the Type beside it, so there is
no need to type one.

A name already in this folder is asked about before anything is written over.

## part.type

Which format to write.  Only the kinds with more than one form show this: a
wavetable saves as a Skwerl document, which keeps the descriptions behind the
shapes, or as a `.wav` table, which keeps only the samples and is for other
software to read.

Selecting audio, this is also what Export and Transcode will encode as.

## tool.new-folder

Makes a folder under the one selected, in your own library.

## tool.import

Brings files in from the disk, into the folder on show.  Dropping them on the
library tree does the same.

Audio comes in as it is -- an MP3 is a sample like any other.  Transcode is
what turns one into a WAV.

## tool.export

Writes what is selected out to the disk.  Audio is encoded as the Type says on
the way out; everything else goes out exactly as it is held.

## tool.transcode

Writes another copy into the library, in the Type chosen, beside the original.
Saving somewhere else is what Save is for.
