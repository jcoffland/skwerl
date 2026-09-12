Builds a note from four signals -- the only way one is made out of
anything that is not already a note.

Nothing else converts into the type: which lane a bare signal meant is
not a question a wire can answer, so wiring one straight into a note
port is refused rather than guessed at.  This is where you say.

## input.gate

**1** while the note sounds, **0** between notes.  A rising edge is
what starts an envelope downstream, so two of the same note back to
back need the gate to drop between them.

## input.freq

The pitch, in Hz.  Let it hold its value after the gate falls, rather
than dropping it to 0 -- a release rings at the pitch it finds here.

## input.vel

How hard the note was struck, **0** to **1**.  Unwired it rests at
**0**, which is a note that arrives silent -- worth wiring, or worth a
`Constant`.

## input.pres

Pressure after the strike -- aftertouch -- **0** to **1**.

## output.note

The bundle.
