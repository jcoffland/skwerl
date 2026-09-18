Four FM operators and the matrix between them.

Each operator is a sine (or triangle, saw, square) running at the note's pitch
times its **ratio**, plus an **offset** in Hz.  What each one hears is set in the
grid on the right: a **row** is the operator being modulated, a **column** is
what modulates it.  The diagonal is an operator into itself, which is feedback.

The whole grid is one component rather than four oscillators and a pile of
wiring, and that is what makes the diagonal usable: every link closes on the
previous **sample**.  Patched out of parts the same matrix is a graph full of
cycles, and a cycle costs a whole block -- 128 samples, most of a cycle at a few
hundred Hz, which is a flanger rather than feedback.

Deviation follows the **modulator's** frequency, so a cell is a modulation index
and the timbre is the same at every pitch.  The external column has no frequency
to follow -- noise has no pitch -- so it follows the **destination's** instead.

## input.note

Pitch and gate for all four operators.  A note start puts every operator back to
the same phase, so one note sounds like the next.

## input.ext

Anything to modulate with that is not an operator -- noise, usually.  Reaches the
operators through the **X** column.

It wants far more depth than an operator does, and usually a low-pass in front of
it: white noise integrates into a phase wobble of a few thousandths of a cycle,
so what is plenty between two operators is inaudible here.

## input.fm

Which arithmetic the matrix does.  Off -- the default -- adds the modulator to
the carrier's phase.  On adds it to the carrier's frequency.

Phase modulation  A cell is an index in
radians, with no frequency in it anywhere.  This is what nearly every synth sold
as "FM" does inside, and it is what the external column wants, since noise has
no frequency to scale by.

Frequency modulation integrates instead.  A cell is still an index, but it
becomes a deviation by multiplying by the modulator's frequency; the external
column falls back to the destination's.

With a single modulator the two are the same model -- integrating a sine gives a
cosine, so they differ only by the modulator's phase -- and their magnitude
spectra are identical unless sidebands fold through DC.  They part company in a
cascade, and in where the wave turns round once the modulation drives the
instantaneous frequency negative: phase modulation reverses where `cos = -1/index`,
frequency modulation where `sin = -1/index`, which puts the widened cycle at a
different level.

## input.k

Multiplies the whole grid at once.  The cells keep the numbers as written and
this is what takes them from subtle to screaming, so there is one thing to sweep
when matching a sound rather than twenty.

At **1** a full cell of 999 is a modulation index of 1 -- a mild two-sideband
tone.

## input.ratio0

Operator A's frequency as a multiple of the note.  **1** is the note itself,
**2** an octave up, **0.5** an octave down.

Whole ratios give a harmonic tone; anything else gives a clangorous one, which is
most of what FM is for.

## input.offset0

Hertz added to operator A AFTER the ratio -- `note x ratio + offset`.

A few tenths is the difference between an interval and a beat: it is a fixed
number of Hz, so it detunes the bottom of the keyboard far more than the top.

## input.wave0

Operator A's shape.  Sine is what an FM operator normally is; the other three
are already bright before any modulation, so a little goes a long way.

## input.mod0

How much of operator A reaches the matrix, all cells at once.  Separate from
`out0` so an operator can be a modulator nobody hears, which is what most of
them are.

## input.out0

Operator A's level in the audio output.  Only A is up to begin with.

## input.m0a

How much operator A modulates operator A.  **0** to **999**, multiplied by `k`.

This is the diagonal: A into itself.  Feedback brightens an operator
towards a sawtooth, and it is touchy -- around half depth a thousandth of a turn
is audible.

## input.m0b

How much operator B modulates operator A.  **0** to **999**, multiplied by `k`.

## input.m0c

How much operator C modulates operator A.  **0** to **999**, multiplied by `k`.

## input.m0d

How much operator D modulates operator A.  **0** to **999**, multiplied by `k`.

## input.m0x

How much the external input modulates operator A.  **0** to **999**, multiplied by `k`.

## input.ratio1

Operator B's frequency as a multiple of the note.  **1** is the note itself,
**2** an octave up, **0.5** an octave down.

Whole ratios give a harmonic tone; anything else gives a clangorous one, which is
most of what FM is for.

## input.offset1

Hertz added to operator B AFTER the ratio -- `note x ratio + offset`.

A few tenths is the difference between an interval and a beat: it is a fixed
number of Hz, so it detunes the bottom of the keyboard far more than the top.

## input.wave1

Operator B's shape.  Sine is what an FM operator normally is; the other three
are already bright before any modulation, so a little goes a long way.

## input.mod1

How much of operator B reaches the matrix, all cells at once.  Separate from
`out1` so an operator can be a modulator nobody hears, which is what most of
them are.

## input.out1

Operator B's level in the audio output.  Only A is up to begin with.

## input.m1a

How much operator A modulates operator B.  **0** to **999**, multiplied by `k`.

## input.m1b

How much operator B modulates operator B.  **0** to **999**, multiplied by `k`.

This is the diagonal: B into itself.  Feedback brightens an operator
towards a sawtooth, and it is touchy -- around half depth a thousandth of a turn
is audible.

## input.m1c

How much operator C modulates operator B.  **0** to **999**, multiplied by `k`.

## input.m1d

How much operator D modulates operator B.  **0** to **999**, multiplied by `k`.

## input.m1x

How much the external input modulates operator B.  **0** to **999**, multiplied by `k`.

## input.ratio2

Operator C's frequency as a multiple of the note.  **1** is the note itself,
**2** an octave up, **0.5** an octave down.

Whole ratios give a harmonic tone; anything else gives a clangorous one, which is
most of what FM is for.

## input.offset2

Hertz added to operator C AFTER the ratio -- `note x ratio + offset`.

A few tenths is the difference between an interval and a beat: it is a fixed
number of Hz, so it detunes the bottom of the keyboard far more than the top.

## input.wave2

Operator C's shape.  Sine is what an FM operator normally is; the other three
are already bright before any modulation, so a little goes a long way.

## input.mod2

How much of operator C reaches the matrix, all cells at once.  Separate from
`out2` so an operator can be a modulator nobody hears, which is what most of
them are.

## input.out2

Operator C's level in the audio output.  Only A is up to begin with.

## input.m2a

How much operator A modulates operator C.  **0** to **999**, multiplied by `k`.

## input.m2b

How much operator B modulates operator C.  **0** to **999**, multiplied by `k`.

## input.m2c

How much operator C modulates operator C.  **0** to **999**, multiplied by `k`.

This is the diagonal: C into itself.  Feedback brightens an operator
towards a sawtooth, and it is touchy -- around half depth a thousandth of a turn
is audible.

## input.m2d

How much operator D modulates operator C.  **0** to **999**, multiplied by `k`.

## input.m2x

How much the external input modulates operator C.  **0** to **999**, multiplied by `k`.

## input.ratio3

Operator D's frequency as a multiple of the note.  **1** is the note itself,
**2** an octave up, **0.5** an octave down.

Whole ratios give a harmonic tone; anything else gives a clangorous one, which is
most of what FM is for.

## input.offset3

Hertz added to operator D AFTER the ratio -- `note x ratio + offset`.

A few tenths is the difference between an interval and a beat: it is a fixed
number of Hz, so it detunes the bottom of the keyboard far more than the top.

## input.wave3

Operator D's shape.  Sine is what an FM operator normally is; the other three
are already bright before any modulation, so a little goes a long way.

## input.mod3

How much of operator D reaches the matrix, all cells at once.  Separate from
`out3` so an operator can be a modulator nobody hears, which is what most of
them are.

## input.out3

Operator D's level in the audio output.  Only A is up to begin with.

## input.m3a

How much operator A modulates operator D.  **0** to **999**, multiplied by `k`.

## input.m3b

How much operator B modulates operator D.  **0** to **999**, multiplied by `k`.

## input.m3c

How much operator C modulates operator D.  **0** to **999**, multiplied by `k`.

## input.m3d

How much operator D modulates operator D.  **0** to **999**, multiplied by `k`.

This is the diagonal: D into itself.  Feedback brightens an operator
towards a sawtooth, and it is touchy -- around half depth a thousandth of a turn
is audible.

## input.m3x

How much the external input modulates operator D.  **0** to **999**, multiplied by `k`.

## output.audio

The four operators summed by their `out` levels.  Mono, on both channels.
