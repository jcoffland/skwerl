Live MIDI notes, out of the patch to whatever is listening.

Notes and nothing else: a note-on when `gate` rises, a note-off when
it falls.  No pitch bend, no controllers, no aftertouch.

Which device receives them is MIDI Settings, under Output; with none
chosen nothing is sent.

## input.gate

What sends.  Above **0** starts a note, at or below **0** ends it,
tested every sample, so a retrigger inside one block goes out as a
pair.

One note at a time per voice: another rise does nothing until it
drops.

## input.freq

The pitch, read as the gate rises and rounded to the nearest MIDI note
(A4 = **440Hz**); a pitch that moves while the note is held sends
nothing.  **0** goes out as note 0.

## input.vel

How hard the note is struck.  It reaches the device unchanged above
**0**, so a MIDI velocity, **1** to **127**, belongs here; **0**, or
an unwired port, sends **0.707**.

A MIDI In's `vel` is already in those units; a Piano Roll's **0** to
**1** wants multiplying by 127.

## input.channel

Channel to send on, **1**-**16**.

Read as the note starts and kept for it: the note-off goes out where
the note-on did, so this can be moved while notes are held.  Wired per
voice, it splits a poly part across channels.
