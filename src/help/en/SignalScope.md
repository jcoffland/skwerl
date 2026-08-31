A live trace of one control signal, small enough to sit on a compound's face:
one line per sounding voice.

It is clocked, not triggered; which clock you give it is the whole setup:

- `gate` -- the signal's own clock; the window is `cycles` of it
- `phase` -- an oscillator's phase bus; the window IS the phase
- neither -- it free-runs over `time`

## input.signal

What is drawn, once per sounding voice, so a poly domain draws several lines
over the one window.

The plot runs **-1** to **1** and clamps there; `scale` fits anything wider.

## input.gate

The clock the window is measured from: a rising edge through **0** starts a
cycle.  The time base follows its rate, so the trace holds still whatever the
tempo.

An interval shorter than **4 samples** or longer than **8s** is ignored.

Per voice: each one's window is measured from its own edges, so a Voice Spread
on the rate draws every copy's own cycle rather than the newest note's grid.

## input.phase

An oscillator's phase bus, the best clock of the three: the column IS the
phase, so the window holds exactly `cycles` turns however fast it runs -- with
no period to measure, so nothing to measure it wrong.

An audio phase bus arrives as its left channel.

## input.cycles

Window length, in clock or phase cycles; ignored with neither wired.

128 columns hold the whole window, so **32** cycles leaves four columns a
cycle: enough to see a shape repeat, not to see the shape.

## input.time

Window length when no clock is wired; `gate` or `phase` overrides it.

## input.scale

Display gain, for a signal that is not +/-1.  **0.01** to **100**, unity at
mid travel.

Applied before anything is stored, so the cursor prints the scaled number.

## input.show

Which voices are drawn.

- `all` -- every sounding one, newest bright and the rest faint
- `current` -- the newest note only
- `stack` -- the newest note's stacked copies

With no stack in the domain, `stack` is the same as `current`.

## state.trace

One window, 128 columns wide, swept in place rather than scrolled.

- A column is a tick over what fell in it, the line through its middle.
- The cursor is the write head; right of it is the last sweep, drawn dim.
- The dot on it is that column's middle, printed in the corner after `scale`.
- One line per sounding voice, in its colour, the newest heavier and brighter.
- A break in a line is a column not written yet, not a zero.
- Faint verticals divide the window into `cycles` equal parts.

A column of an 8s window covers thousands of samples, which is what the ticks
are for; where it covers one there is nothing to tick and the line is plain.

Divisions vanish below 6 pixels apart, the number below 34 pixels.
