One fader on a cell: a Mix Pan channel's gain with nothing else
attached to it.

The travel is dB -- **-60** at one end of the knob, **+20** at the
other, **0dB** three quarters round -- and the move is smoothed in
amplitude with a 10ms time constant, so a knob dragged anywhere glides
rather than steps.

## input.audio

The audio to scale, both channels of it.  Also the bypass path:
disabled, the component passes it through untouched.

## input.gain

The gain, in dB.

**-60dB** is silence exactly, and where the port RESTS: a signal wired
here with modulation mode `scale` sweeps `dB = -60 + x*(gain+60)`, so
**0.5** against a gain at **0dB** is **-30dB**, not half.

## output.audio

The input times the gain.  Nothing limits here -- at **+20dB** what
leaves is ten times what arrived, and the project's output stage is
what catches it.
