Four audio inputs added together and scaled by one over the square root
of how many of them are WIRED.

No controls, one cell: for joining signals already at the level they
should be.  The moment one needs trimming, that is Mix Pan 4 instead.

The scaling counts WIRES, not signal: a fourth wire takes the other
three down 1.25dB whether or not anything comes out of it, and unwiring
it puts them back.

## input.audio0

One of the four.  Whether it is WIRED is what matters: against a single
input alone, **2** wired costs **3.0dB**, **3** wired **4.8dB**, **4**
wired **6.0dB**.

Nothing smooths it -- the scale changes on the block the wire is made
in.  This is also the bypass path: disabled, the component passes this
input through and drops the other three.

## input.audio1

See `audio0`.

## input.audio2

See `audio0`.

## input.audio3

See `audio0`.

## output.audio

The wired inputs added, divided by the square root of how many there
are: unrelated signals stay near the level of any one of them, and the
SAME signal arriving twice adds **3dB**.

No trim here -- no control to set; what leaves is still scaled by the
wire count.
