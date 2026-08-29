A waveshaper: drive the audio into a fixed curve and take what comes
out.  Distortion, saturation, a rectifier, a wavefolder: `type` is the
character, `gain` is the amount.

The curves do not move, so `gain` is the first knob: it decides how much
of the audio sits in the bend.

Waveshaper is a different component despite the name: it turns a phase
bus into an oscillator.

## input.audio

The audio to shape.  Both channels go through the same curve, each on
its own state.

## input.gain

Level into the curve, **-12dB** to **+60dB**.  The only thing deciding
how hard this distorts.

Most curves reach their ceiling at an input of **1**, so a full-scale
signal at **0dB** is already at the limit and every dB past it clips
rather than saturates.  Smoothed over about **10ms**.

## input.mix

Shaped against unshaped, but the unshaped side has `gain` on it already:
at **0** what comes out is the input times `gain`, not a bypass.

Both halves see the same drive, so at high `gain` the clean half is the
loud one.  On `fold`, `cubic`, `tube` and `hardClip` the shaped half
arrives three quarters of a sample late, so a partial mix is a comb: at
**50%** `cubic` is **20dB** down at 24kHz.

## input.type

Which curve.  Ten fixed shapes, measured against an input of **1**:

- `tanh` -- soft up to **1**, flat above.
- `erf` -- the same shape, bending a touch earlier.
- `softSign` -- x/(1+|x|): **0.5** at 1, **0.89** at 8.
- `sigmoid` -- much steeper near zero, ceiling **0.987**.
- `cubic` -- 1.5x - 0.5x^3 to **1**, flat above.
- `sine` -- a quarter cycle to **1**, flat above.
- `fold` -- identity to **1**, then folds: **0** at 2, **-1** at 3.
- `tube` -- `cubic` off a **0.1** bias: **+0.85** up, **-1.15** down.
- `hardClip` -- clipped at **+-1**, nothing else.
- `rectify` -- negative half to zero, positive half untouched.

`rectify` and `tube` put out DC that nothing here removes: at **+12dB**
on a sine, **+1.27** and **-0.13**.

`fold`, `cubic`, `tube` and `hardClip` run through a 2x path and the
rest do not: about **5dB** less aliasing, costing **2dB** at **12kHz**
and **6dB** at Nyquist.

## output.audio

The shaped audio, with `gain` and `mix` already in it.

Nothing is level-compensated anywhere: `tube` reaches **-1.14** on a
full-scale input at unity gain, so expect to trim after this.

## state.signal

The transfer curve, with `gain`, `mix` and `type` in it.  The horizontal
axis is the input **-2** to **+2** *before* `gain`, so `gain` steepens
it rather than sliding it.

Drawn values are clipped to **+-1** -- the plot, not the audio:
`rectify` above about **-6dB** and `tube` on its negative side draw
flat.  One curve per sounding voice, the newest bright on top.
