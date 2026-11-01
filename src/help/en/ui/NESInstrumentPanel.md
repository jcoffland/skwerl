An NES Instrument at panel size: the banks, the preset on show's name, and
a tab for each of the chip's channels -- Pulse 1, Pulse 2, Triangle, Noise
and DMC.  A tab is dim where its layer is off; its switch turns it on and
off, keeping what it holds, and the first edit to one never used turns it
on.  The preset's first layer that is on is shown when it comes up.

For a pulse, the triangle or the noise, a row for each of its five
sequences: drag across the bars to set the steps, right-drag to set them
to **0**.  `n` is how many steps (drag it or type it) -- **0** leaves the
sequence out.  The arpeggio's mode offsets the note, names one or steps
from the last; the pitch's adds to the period or sets the offset.

The **L** and **R** tabs on top of a row are its loop and release points.
A point that is set is bright, on its line: drag it to move it,
right-click it to clear it.  One that is not is dim, at the start (L) or
the end (R): drag it, or click it, to set it where it lands.

**Undo** and **Redo** on the bar, and Ctrl-Z while the panel has the
keyboard, step through the edits made here one at a time.

Under them, the layer's effects, as FamiTracker's: arpeggio `0xy`,
slides `1xx` `2xx`, portamento `3xx`, vibrato `4xy`, tremolo `7xy`,
volume slide `Axy`, fine pitch `Pxx`, duty `Vxx`, note cut `Sxx`, note
delay `Gxx` and the sweeps `Hxy` `Ixy`, each only where the channel can
take it.  **Add effect** adds one; drag a value to hear it move, and the
bin takes it off.

A DMC layer has one sample instead, which any note plays: the rate it
plays at, whether it loops, and the level it starts from (blank, where it
is).  Open replaces it with a `.dmc`, or with audio encoded at its rate;
Save writes it as a `.dmc`.

**Volume** is how a note's velocity meets the preset's volume: `scale`
multiplies it, as FamiTracker does; `cap` starts the envelope no louder
than the velocity and steps down from there, as Capcom's games do;
`subtract` takes what the velocity is short of 15 off it, as Konami's do.
**Floor** is how low a sounding note goes: **1**, as FamiTracker's, or
**0**.  **Fade** releases the volume as Konami's games do: on key-up the
envelope runs on and a step comes off it every so many frames -- to
silence at a floor of 0, held at 1 while the envelope sounds at a floor of
1 -- while the other sequences release as ever.  **0** releases the volume
at its release point instead.

The knobs along the bottom are the component's own, as on its face.

Open takes a `.skwerl-nes` or a FamiTracker `.fti` into the bank on
show.  Several picked at once, a `.skwerl-nes` of banks, or a `.ftm`'s 2A03
instruments are added after the last bank, the first of them on show;
dropped on the face, the same.  Each FamiTracker instrument comes in as
one layer on the channel its module plays it on most; one it never plays,
or a `.fti`, goes by its name -- "tri", "noise", "hat", "snare" -- or,
with only DPCM in it, to the DMC, else a pulse.  Save writes the bank on
show as a `.skwerl-nes`; the library's Export writes one as FamiTracker
`.fti`.

## part.banks

Which preset is on show, and how many there are.  Open loads one preset
into the one on show and several after the last, and Save writes it;
unwired, it is the one that plays.

**+** adds a blank preset, **⧉** a copy of the one on show, and **✕**
deletes the one on show -- the last one is reset instead -- and the bin
deletes them all, after asking.  **▦** opens every preset in a dialog, to
pick, add, delete, reorder and save several at once.
