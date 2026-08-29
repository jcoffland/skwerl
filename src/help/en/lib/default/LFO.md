A Sync Phase and a Waveshaper already wired together: one of four
waves, one cycle per note division, locked to the transport.

The modulation source to reach for where the shape should sit with the
song.  The position is worked out from the beat count rather than
integrated, so it cannot drift and it lands where it should after a
seek.  What it will not do is start on a note -- there is no gate INPUT
here, only the one it puts out -- and Oscillator over an LFO's frequency
range is the one for that.

Set `div` first.  `rate` only multiplies it, and neither says anything
about the cycle without the other.

`div`, `rate`, `stereo` and the `gate` output are the clock half;
`mode`, `smooth`, `bipolar` and the wave display are the shaping half.
It ships as a triangle, where `smooth` is not read at all: only `saw`
and `square` read it, and off is the honest setting down here, since the
correction exists to keep an audio-rate edge from aliasing and on an LFO
an edge is meant to be an edge.
