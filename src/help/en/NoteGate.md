Picks one note out of a polyphonic part and hands it on as a single
voice.

The drum-machine primitive: one of these in front of each instrument
gives it its own trigger off one pattern.  It collapses: everything
downstream runs once, not per voice.

## input.gate

The gate of the note bundle, per voice; what leaves is the chosen
voice's.

## input.freq

The pitch, in Hz, tested against `match`.  A voice with no note --
**0** -- matches nothing.

## input.vel

How hard the note was struck, from whichever voice won, so accents
survive the collapse.

## input.pres

Pressure, from whichever voice won.  A MIDI In has none, so a live
keyboard reads **0**.

## input.match

The note it listens for, and the only thing to set -- a port, so a
Note's `note` output is the pair to it.

A voice counts as playing it within **0.1** of a semitone, so a detuned
source still triggers; where more than one is, the most recent wins.

## output.gate

The chosen voice's gate, on one voice.  Every new note's first sample
is **0**, so two hits in a row are two notes downstream, not one held
note.

## output.freq

The chosen voice's pitch, in Hz, held after the key comes up -- and on
voice 0 of a part, pinned active by the engine, held for ever.

`gate` says whether anything is playing; `freq` and `vel` are a hold,
not a "nothing here" flag.

## output.vel

The chosen voice's velocity, holding with `freq`, same voice-0
exception.

## output.pres

The chosen voice's pressure, holding with `freq`, same voice-0
exception.
