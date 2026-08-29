Multiplies the voices of the domain it sits in: everything downstream
runs `stack` times per note.

This is unison: one held note becomes a stack of copies.  A Voice Spread
makes them differ, a Voice Sum in `stack` mode folds them back down.
With no Spread across it a stack is level and nothing else.

Put it where the voice BEGINS -- a MIDI In's `freq` into `signal`, and
`signal` on into the oscillator -- so the oscillators are per stack
voice and a Spread has something to detune.

## input.signal

Whatever it is wired to: a note, a control signal or an audio pair.  The
output takes the same type.

A stacked voice IS its parent's voice: gate, pitch and velocity read
straight through, so all `stack` copies start and end together on one
key.

## input.stack

Voices per voice.  **1** to **16**, **2** by default; at **1** a
passthrough.

It multiplies what feeds it: a 4-voice MIDI In through a Stack of **4**
is 16 voices, and every component after it is built at twice that -- a
pool carries a release slot per voice, so the state and buffers are 32
copies, not 16.  A Delay is 4 MiB of delay line per slot.  The
Inspector's **Voices** row counts voices; **Memory** counts slots.

Past **64** sounding voices the widening is refused rather than clamped:
it passes its input through at the width it already had, and warns.
Collapse before it, or stack fewer.

## output.signal

What `signal` was given, at `stack` times as many voices.
