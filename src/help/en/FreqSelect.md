A frequency in the units music is written in: a note division's value in hertz
at the current tempo.

It sets a RATE: the cycle runs at the right speed but is never aligned to the
bar.  Sync Phase is what locks a phase to the beat.

`mode` first -- it decides what `rate` means.

## input.mode

What one cycle is, which `rate` multiplies.

- `Hz` -- `rate` in hertz, **0** to **32Hz**
- `kHz` -- `rate` in kilohertz, up to **32kHz**
- `bar` -- four beats: a bar in 4/4 only, not the project's time signature
- a note division -- one cycle per `1/4`, `1/8`, `2/1` and so on

Dotted (`D`) is SLOWER, triplet (`T`) faster; both only from `1/32` to `1/1`.

## input.rate

Cycles per whatever `mode` says one is: **2** in `1/4` is two cycles a quarter
note, which is `1/8`.

At **0** the output is **0Hz** and whatever is downstream stops.  **0** is also
where it rests, so `Scale` modulation departs from silence, not unity.

Travel is linear, so in `kHz` everything under 1kHz sits in the bottom
thirtieth of the knob.  Freq Knob is the log one.

## output.freq

Hertz, per sample: `rate` times what `mode` is worth at the current tempo.
