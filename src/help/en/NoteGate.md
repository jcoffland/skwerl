Picks one note out of a polyphonic part and hands it on as a single
voice.

The drum-machine primitive: one of these in front of each instrument
gives it its own trigger off one pattern.  It collapses: everything
downstream runs once, not per voice.

## input.note

The notes coming in, every voice of them.

## input.match

The note it listens for, and the only thing to set -- a port, so a
Note's `note` output is the pair to it.

A voice counts as playing it within **0.1** of a semitone, so a detuned
source still triggers; where more than one is, the most recent wins.

## output.note

What comes out, on one wire.
