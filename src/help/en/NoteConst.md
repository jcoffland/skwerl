A note as a constant, in both of the forms the graph uses: `freq` in Hz
for the note bus and for anything doing pitch arithmetic, and `note` as
a number for the controls that are set in notes -- a Sampler's root, a
Note Gate's `match`, a Key Track's `root`.

It plays nothing.  There is no gate here, so whatever this feeds needs
one from somewhere else; this only says which note.

## input.note

The note, **0** to **127**, shown as a name: **60** is C4, **69** is
A4.

A port and not just a setting, so a note can be wired or automated
where a fixed one would do -- and it is read per voice, so a wired
source can give each voice a different one.

## output.freq

The note in Hz, equal temperament against A4 = **440Hz**.  One value,
held for the whole block.

## output.note

The same note as a number rather than a frequency, for the controls
that are set in notes: a Sampler's root, a Note Gate's `match`, a Key
Track's `root`.

Which of the two outputs to take is decided by what is being wired
into, not by what the note is.
