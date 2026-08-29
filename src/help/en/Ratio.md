Multiplies a signal by a ratio of two whole numbers, `numer` over
`denom`.

A frequency is what it is normally on: **3:2** is a just fifth above,
**2:1** an octave, **1:2** an octave down.  It is a plain multiply,
though -- it knows nothing about pitch and scales whatever arrives.

## input.signal

The signal to scale.  A signal port and not audio: one value per sample
per voice.

## input.numer

Top of the ratio.  **1** to **100**, whole on the control; a wire is
clamped to that range but not rounded.

The pair is the multiplier, so **1:1** passes the signal through and the
range runs from **1:100** to **100:1**.

## input.denom

Bottom of the ratio.  **1** to **100**, whole.  See `numer`.

Both are read once a block and nothing smooths them, so a source wired
in here steps rather than glides.

## output.signal

`signal` times `numer` over `denom`.
