The one file dialog.  Opening a file, saving one, and choosing a folder to move
into are the same three questions -- which library, which folder, which name --
so they are the same window.

It opens where the thing you are opening or saving belongs: a Distortion lands
in the distortion tables, a Sampler in the samples, and wherever you were last
in that place is where you come back to.

- **Click** a tile to select it; selecting auditions, and only Load commits.
- **Double-click**, or **Enter**, to take what is selected.
- **Arrow keys** walk the grid.
- **Ctrl** or **Shift** click to take several at once, or **drag** across empty
  space between the previews to take every one the band touches.
- **Ctrl-A** takes every file in the folder on show.
- **Drag** a tile out onto a component or the grid behind this dialog.
- **Right-click** for what can be done with what is selected: Load, Rename
  (**F2**), Export, Transcode, Extract instruments, Publish and Delete
  (**Delete**).

**Rename** is for your own projects only: everything else is found by its
address, so a new name would lose it for whatever uses it.  **Delete** takes
only your own, after asking.

**Export** writes to the disk, and **Transcode** writes another copy into the
library beside the original.  Audio and wavetables have more than one type, so
both ask which: audio is encoded on the way, and a wavetable goes out as a
Skwerl document or as a Serum `.wav` table.  Everything else is exported as it
is held.

**Extract instruments**, on FamiTracker `.ftm` modules, writes each of a
module's 2A03 instruments as its own `.fti`, with the DPCM it plays, into a
folder beside the module named after it.

**Publish**, on one of your own projects while signed in, shares it by link:
anyone with the link can open it, as it is now and with everything it uses,
signed in or not.  Publishing it again moves the link on to the project as it
is then.  On a project already shared, it copies the link, publishes again,
or unpublishes.

Saving asks for a name instead, and the tiles are the slots there are to write
over -- click one to save under it.

## part.search

Filters the whole library by name.  `kind:curve` filters by kind instead, which
is the same thing the icon strip does.  The × at its end clears it.

## part.kinds

Shows one kind only.  Press the lit one again for all of them.  It only appears
where more than one kind can be opened here.

## part.tree

Source over kind over folders.  **Local** is your own library and is where
saving goes; **Skwerl** is what shipped and is read-only.

Selecting a folder shows what is in it: its own files, and its folders to
double-click into.  Searching is what reaches across them.

## part.grid

What is in the folder the tree has selected -- its folders first, then its
files -- or, while searching, every file that matched, wherever it lives.
Double-click a folder to go into it.  Large folders show the first few hundred and say
so.

## part.list

One row per file: its name, where it lives while searching, its size and when
it was last written.

## part.name

What the file will be called, with no need to type an extension: a save
writes the kind's own type -- WAV for audio, a Skwerl document for a
wavetable or an NES instrument -- and Export or Transcode makes the others: a
FamiTracker `.fti` of each NES preset, or a `.skwerl-nes` of a FamiTracker
file's.  Clicking a file saves over it, in its own type.

A name already in this folder is asked about before anything is written over.

## tool.new-folder

Makes a folder under the one selected, in your own library.

## tool.import

Brings files in from the disk, into the folder on show, and opens them as Load
would.  Dropping them on the library tree imports without opening.

Audio comes in as it is -- an MP3 is a sample like any other.  Transcode is
what turns one into a WAV.
