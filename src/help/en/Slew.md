Limits how fast a signal may change.  On a pitch that is a glide, on a control
a lag, on a level an attack and a release.

Turn `oct` on for anything that is a frequency.  A pitch chased at so many Hz
a second crawls at the top of the keyboard and races at the bottom; in octaves
an interval takes the same time wherever it is played.

## input.signal
What to chase.  Passed through untouched once it has caught up, so this is a
wire whenever nothing is moving.

## input.up
Seconds to travel one unit upward -- one OCTAVE with `oct` on.  **0** is a
jump.  In `smooth` it is the time constant instead.

## input.down
The same, downward.  Independent of `up`, so a level can snap on and fall away
slowly.

## input.log
Runs the whole thing on the log of the signal, and turns `up` and `down` into
seconds per octave.  What makes a glide musical, and wrong for anything that is
not a frequency.

A signal at or below zero is not a pitch, so it is held rather than chased: the
pitch stays where the last note left it and the next one glides from there.

## input.mode
- **rate** holds a constant speed and arrives at a known time.
- **smooth** is a one-pole: fast at first, easing in, never quite landing.

## output.signal
The chased signal.

In a MONOPHONIC patch a fresh voice starts from the last value this component
produced, not from its own -- which is what makes a legato glide work.  The
engine answers a new note on a spare slot while the old one releases, so a
voice that started at its own pitch would have nothing to glide from.

Polyphonic, each voice starts at its own.  Two notes sounding at once are not a
glide, and sliding each new one in from wherever the last landed is a swoop per
note -- and a click on anything reading the pitch as a period.
