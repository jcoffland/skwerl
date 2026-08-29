Passes the voices between `lo` and `hi` and mutes the rest -- a
keyboard split.  It stays polyphonic: a voice out of range still runs,
gate held at **0**.

All four note signals go through, and they are what this family passes
around: `gate` is **1** while held, **0** when not; `freq` the pitch in
Hz, **0** meaning no note; `vel` how hard it was struck; `pres` how
hard it is leaned on after.  A pitch stays on the wire once the gate
drops: `freq` reads the last note played.  `pres` is **0**-**1**;
`vel` has no single scale -- **0**-**127** from a MIDI In,
**0**-**1** from a Piano Roll or a Beat Seq.

Wire `freq` as well as `gate`: unwired, the range matches nothing and
everything is muted.

## input.gate

**1** while the note is held -- the only one of the four this component
touches.

## input.freq

The pitch, in Hz, tested against the range, rounded to the nearest
semitone.

## input.vel

How hard the note was struck; passed through untouched.

## input.pres

Pressure after the note started; only a Piano Roll writes one, so a
live keyboard reads **0**.

## input.lo

Lowest note that passes, inclusive; set on the face, not wired.

## input.hi

Highest note that passes, inclusive.  `lo` above `hi` passes nothing.

## output.gate

The input gate, held at **0** wherever the note is out of range.  A
voice outside it never gives a rising edge, so no envelope opens; one
that leaves while sounding gives a falling edge and releases as on a
key lift.

## output.freq

The input, unchanged -- only the gate is muted, so a split still shows
the silenced side's pitch.

## output.vel

The input, unchanged, in range or out.

## output.pres

The input, unchanged, in range or out.
