Takes a note apart: one bundle in, its four lanes out as ordinary
signals.

Reach for it to PROCESS a lane -- a curve over velocity, a
transposition, a gate held open past the note -- then `Note Join` to
put the bundle back together.  You do not need it merely to READ a
lane: a port that wants one says so in its own spec, so a note wired
straight into an envelope's `gate` or an oscillator's `freq` already
arrives as the right thing.

## input.note

The bundle to take apart.

## output.gate

**1** while the note sounds, **0** between notes.  Two of the same note
back to back are two gates, not one held.

## output.freq

The pitch, in Hz.  It outlives the gate: a note that has ended holds
its last pitch so a release still rings at it.

## output.vel

How hard the note was struck, **0** to **1**.

## output.pres

Pressure after the strike -- aftertouch -- **0** to **1**.
