A sample, and what is done to it.  Nothing here is destructive: a sample NAMES
a file and says which stretches of it to play, so a fade, a gain, a pitch or a
stretch is a setting that can be put back to nothing at any time, and erasing
a stretch takes it out of the list rather than out of the file.

Each of those stretches is a REGION, drawn with a frame around it and a header
in the band above the wave -- above it rather than over it, so the header is
something to aim at and the audio under it is all there to see.  A sample starts as one region over the whole file; chopping
it makes two, and from there each carries its own effects.  What lies between
two regions is silence, which is what it plays.

- **Click a region** to select it, Shift- or Ctrl-click to add another.
- **Drag a region's header** to move it; Ctrl-drag to copy what is selected.
- **Drag a region's edge**, anywhere down it, to trim that end.
- **With Select armed**, drag out a stretch of time to act on.
- **With Time armed**, an edge stretches; the middle slides the audio, which follows the pointer.
- **With Cut armed**, a click splits where the pointer is.
- **Ctrl-X, Ctrl-C, Ctrl-V** cut, copy and paste, at the pointer.
- **Right-click** anywhere for what can be done there.
- **Open** offers a **Replace audio** switch beside Load once the sample has regions: it puts another take under every region and effect, where Load forgets them.
- The **wheel** scrolls, **Ctrl-wheel** zooms, **middle-drag** pans; the bar along the bottom scrolls too.
- **Drag the bar ruler** up or down to zoom, **double-click** it to fit.  Bars are counted along the top, seconds under the wave.

A faint white line follows the pointer, at the place a click would actually
land once the snap has had it -- where a cut goes, where a paste lands.  The
playhead is the solid white one.

## part.banks

A Sampler's banks: which is on show, and how many there are.  Each bank is a
sample of its own -- Open loads into the one on show, and this editor edits
it, recording too.  Unwired, the bank on show is what plays, so switching is
an edit and it undoes like one; `bank` picks one per note while the patch
runs, taken as the note starts and again each time a loop comes round.

**+** adds an empty bank, **⧉** a copy of the one on show, and **✕** deletes
the one on show -- the last one is reset instead -- and the bin deletes them
all, after asking.

**▦** opens every sample in a dialog, to pick, add, delete, reorder and save
several at once as one `.skwerl-samp`.  A file of several opened or dropped
goes in after the last bank.

## tool.play

Plays from the playhead, or stops.

## tool.loop

Repeats what is playing.

## part.tool

What the pointer does.  **1**–**7** pick them in the order they are listed, as
the digits do in the curve editor and the piano roll.

- **Pointer** — select regions, move them by the header, drag their edges.
- **Select** — marks a stretch of time out.  The drag belongs to it, so no region can be selected while it is in hand.
- **Cut** — a click splits wherever the pointer is.  Alt to ignore the snap.
- **Fade** — drag an end for its length, a middle to bend it.
- **Gain** — level.  Drag the wave up or down.
- **Pitch** — semitones.  Drag up or down.
- **Time** — an edge stretches; the middle slides the audio under it.

Pitch and Time resynthesise, so neither is offered on a clip too long to
hold in memory.  How a stretch is worked out is the region's own setting, in
its Edit dialog.

One stretch of the toolbar belongs to whatever tool is in hand: with the range
tool it holds what can be done to a range, and otherwise what can be done to
the selected regions.


## part.loop

The play region: the stretch of the sample that sounds, and the loop a clip
repeats on its lane.  Amber, with a flag at each end pointing into the region.

Where it STARTS is a point in the audio and stays on that sound whatever the
tempo.  How LONG it is is musical -- mark out a quarter note and the clip
repeats every quarter note at any tempo, with the audio inside covering more or
less of it as the tempo moves.  Audio that runs out before the end of the loop
plays silence for the rest; a loop that should turn over twice as often is a
loop half the length.

Drag either flag, in the bar ruler along the top.  On a Sampler it moves that
component's `start` and `end` inputs; on a lane it is the clip's loop.  Same
markers, same gesture, both.

## tool.snapedge

Holds what is being dragged to the EDGES of other regions, of the play region,
and of the document.  An edge wins over the grid where both are near, because
it is the more particular of the two: a grid line is everywhere and an edge is
somewhere.

Its own switch, so butting one region against another and laying things out on
the beat are separate decisions.

## tool.snapcue

Holds what is being dragged to the TRANSIENTS, once there are any to hold it
to.  Magnetic like the edges rather than forced: movement is free until
something is near.  Dead until Detect transients has been run, because until
then there is nothing to snap to.

An attack wins over an edge, and an edge over the grid: each is more particular
than the one after it.

## tool.snap

Holds the markers and the regions to the grid.  Off, they land wherever the
pointer does; **hold Alt** to ignore both snaps for one drag without turning
either off.

## part.snap

How far apart the grid is, in note values.  It is MUSICAL, at the project
tempo, because a range in a sample is nearly always a range of beats — a loop,
one bar of a break, a single hit out of a row of them — and a marker a few
frames off the beat is a marker in the wrong place.

The scale above the wave counts the same grid, so there is one set of lines and
one set of numbers rather than two that disagree.  Bars are named; a grid too
fine to draw falls back to bars.





## tool.del

With the range tool in hand, removes what the range covers: regions it covers
entirely go, ones it reaches into are cut at its edges, and what is left is a
gap, which plays as the silence it is.  In any other mode it removes the
selected regions.  **Del** does the same.

## tool.collapse

Removes what the range covers and closes the gap up: everything after it moves
left by the length of the range.  What each region READS is untouched, so the
phase of a chopped loop survives.

## tool.trim

Throws away everything outside the range.

## tool.copy

Copies what Delete would have taken: the range's content, or the selected
regions.  **Ctrl-C**.

## tool.cut

The same, and removes it.  **Ctrl-X**.

## tool.paste

Puts what was copied down where the pointer is, over whatever is there.
**Ctrl-V**.  Nothing moves out of the way -- making room is what Repeat does.

## tool.silence

Zeroes the selection, keeping its length.

## tool.repeat

Puts a copy straight after itself, pushing what was there to the right.  It
reads the same audio, so repeating a slice costs nothing but the line in the
file.  With the range tool it repeats the range; otherwise, the selected
regions.

## tool.reverse

Plays it backwards.  A range is cut at its edges first, so what is reversed is
what was marked out.  With no region selected, every region.

## tool.invert

Flips the phase.  Inaudible on its own; it matters against another copy of the
same material.  With no region selected, every region.

## tool.normalize

Brings the peak up to full scale.  With no region selected, every region.

## tool.reset

Puts every effect on the selected regions back to nothing -- on every region,
with none selected.  The audio itself is untouched -- what goes is the settings
over it.

## tool.bounce

Renders the sample as it plays -- one time round of its loop, every region and
effect in it -- to an audio file under a name of its own.  **Save** writes the
sample itself, which names the file it reads rather than holding it.

## tool.edit-part

On a clip too long to edit in regions -- more than half an hour -- writes the
stretch marked out with Select to a file of its own and opens that in the full
editor.  Half an hour at most.  The long clip is left as it was.

## tool.select-all

Puts the markers back around the whole clip.

## tool.detect

Detects transients and marks each one with a notch on the region
header it falls in.  They are found against the FILE, so a marker stays on the
sound it was found on when a region is moved, trimmed or slid -- and a hit
copied to four places is marked in all four.

Not saved, and not on the undo stack: they are a measurement of the audio, and
the audio is what the file holds.

## tool.chopcues

Cuts at every transient, so each hit becomes its own region with its own
effects.  The cut lands just BEFORE the attack, never on it.

## tool.chopgrid

The same, on the snap grid rather than on the audio.

What either one acts on is what is selected: the range where one is marked out,
the selected regions where there are any, and the whole sample otherwise.

## tool.fit

Fits the view to the whole sample.  Same glyph as the graph's own zoom to fit,
because it is the same act.

## tool.layout

Channels stacked, or drawn over each other.

## tool.measure

Reports the level and the root key of what is selected.  In a Sampler,
**Set Root Key** sets its `root` to the nearest note.

## part.carry

Writes the audio this document reads into the file itself, so it stands alone:
the file's own bytes, as they are.  Opened, that audio goes into your library
once, under the file's name, and what opened it refers to it there.
