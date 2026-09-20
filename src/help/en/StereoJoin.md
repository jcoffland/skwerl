Two mono signals made a stereo pair -- the other half of Stereo Split,
and what ends a chain that worked on the halves separately.

`ms` decides what the two are: left and right while it is off, mid and
side while it is on.

## input.left

The left channel, or the mid with `ms` on.  Also the bypass path:
disabled, this reaches both output channels.

An audio source wired here is read on its LEFT channel alone; its
right is dropped.

## input.right

The right channel, or the side with `ms` on.  See `left` for what an
audio source wired here does.

## input.ms

Off, the inputs ARE the channels.  On, they are decoded -- `L = M+S`,
`R = M-S` -- which is what a Stereo Split with its own `ms` on took
apart, so the round trip returns the input exactly.

Not a fade: it switches on the block it is pressed in.

## output.audio

The pair.  With `ms` on and nothing wired to `right`, both channels
carry the mid -- a mono sum, not silence.
