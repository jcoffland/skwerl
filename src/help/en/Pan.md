A balance on a cell, the same one a Mix Pan channel has: the far
channel is turned down and the near one is left alone.

Nothing crosses over -- what is in the left channel never appears in
the right, however far this is turned.  That is what placing a MONO
source in the image wants; moving a pair's edges is Stereo Widener.

## input.audio

The audio to balance, both channels of it.  Also the bypass path:
disabled, the component passes it through untouched.

## input.pan

Where the balance sits: **0** is the centre and costs nothing,
**±100%** silences one channel.

The far channel is multiplied by `(1-|pan|)²`, which is steep --
**30%** already costs it **6.2dB** -- and since only the far side
moves, a hard pan takes **3dB** of total power out rather than adding
it to the near side.

Smoothed with a 10ms time constant.

## output.audio

The input with one channel turned down.  Never louder than what
arrived.
