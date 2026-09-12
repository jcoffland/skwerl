Passes the voices between `lo` and `hi` and mutes the rest -- a
keyboard split.  It stays polyphonic: a voice out of range still runs,
gate held at **0**.

All four note signals go through, and they are what this family passes
around: `gate` is **1** while held, **0** when not; `freq` the pitch in
Hz, **0** meaning no note; `vel` how hard it was struck; `pres` how
hard it is leaned on after.  A pitch stays on the wire once the gate
drops: `freq` reads the last note played.  `vel` and `pres` are both
**0**-**1**, whatever the source: a MIDI byte is scaled at the edge.

Wire `freq` as well as `gate`: unwired, the range matches nothing and
everything is muted.

## input.note

The notes coming in, every voice of them.

## input.lo

Lowest note that passes, inclusive; set on the face, not wired.

## input.hi

Highest note that passes, inclusive.  `lo` above `hi` passes nothing.

## output.note

What comes out, on one wire.
