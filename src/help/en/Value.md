One number: whatever `value` reads, formatted and printed.

A probe rather than a meter: a single sample about fifteen times a second,
nothing averaged or held.  Reach for it when the number is the question: what
a knob resolved to, what pitch a detector found.

Watching a level move, a Meter; a signal's shape over time, a Scope.

## input.value

The signal to read: the first sample of a block, from the most recently
started voice.

An audio signal reads as an arbitrary point in the waveform and jumps about;
a control signal is what this is for.

## input.format

How the number is printed; nothing else changes.

- `#` -- the value itself, to two decimals
- `Hz` -- a frequency, with an SI prefix: **500 mHz**, **1.5 kHz**
- `st` -- semitones, signed: **-3.0 st**
- `♫` -- the nearest note to that frequency: **A4**
- `%` -- the value times a hundred, no decimals: **50%**
- `⏰︎` -- seconds, with an SI prefix: **20 ms**, **1.5 s**

`♫` reads a FREQUENCY, not a note number; **0**, the no-note convention,
prints `N/A`.

## state.value

The number, with the format picker under it.  Nothing is scaled or clamped.
