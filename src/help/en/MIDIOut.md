Live MIDI notes, out of the patch to whatever is listening.

Notes and nothing else: a note-on when `gate` rises, a note-off when
it falls.  No pitch bend, no controllers, no aftertouch.

Which device receives them is MIDI Settings, under Output; with none
chosen nothing is sent.

## input.note

The notes to send.  A rising gate is a note on at that pitch and
velocity, a falling one the note off.

Velocity is **0** to **1** here and becomes MIDI's byte at the edge.

## input.channel

Channel to send on, **1**-**16**.

Read as the note starts and kept for it: the note-off goes out where
the note-on did, so this can be moved while notes are held.  Wired per
voice, it splits a poly part across channels.
