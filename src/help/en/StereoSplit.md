A stereo pair taken apart into two mono signals, for working on the
halves of an image separately.  Stereo Join puts them back.

`ms` decides which two: left and right while it is off, mid and side
while it is on.

## input.audio

The pair to take apart.  Also the bypass path: disabled, the LEFT
channel reaches `left` and `right` goes silent, whatever `ms` says.

## input.ms

Off, the outputs are the channels themselves.  On, they are
`M = (L+R)/2` and `S = (L-R)/2` -- the centre of the image, and what
is left of it.

Not a fade: it switches on the block it is pressed in.

## output.left

The left channel, or the mid with `ms` on.

One signal, not a pair: wired into anything that takes audio it drives
both channels, so what follows runs on a mono copy.

## output.right

The right channel, or the side with `ms` on.  See `left`.
