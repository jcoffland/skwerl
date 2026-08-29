A shape you draw, read against a clock: an envelope, an LFO, a sweep.

Per voice: every note runs its own head through the shape, started by its own
gate.  Movement that belongs to the arrangement, not a note, belongs in an
Automation lane.

Set `timebase` first: it decides what one pass spans, and `rate` and the
picture are measured against it.

## input.audio

Audio to run the shape over, multiplied by the curve sample for sample -- the
VCA as well as the generator.

A product, not a mix: with nothing wired here `audio` is silent.

## input.gate

A rising edge plays the shape from the top; after that it is `play`'s.

Unwired it is normalled by mode: `loop` and `bounce` free-run from the song's
own beat 0; `trigger` and `one-shot` fall back to the voice's own gate, so a
per-voice envelope needs nothing here.  Under `Hz` the voice's gate starts it
in every mode.

## input.phase

A clock to run on instead of the song's beat: one turn counts as one beat.
Ignored under `Song` and under `Hz`.

An ungated loop then starts from where the count started, not the song's beat
0: a Curve on a phase forfeits song-lock.

## input.timebase

What one pass of the shape spans.

- A note division -- `1/4`, `1/8T`, `2/1` -- spans that many beats.
- `Hz` takes the span from `rate` alone and ignores the tempo.
- `Song` spans the arrangement, or a whole note if the song has no end.

A musical base spans a note VALUE, not a duration: a shape tuned at 150 BPM
stretches by 15% at 131.  Author against `Hz` where it has to keep its
milliseconds.

## input.rate

A multiplier on `timebase`, not a time: **2** is two passes per span.  Under
`Hz` it is the frequency itself.

**0.01** to **100**: it can neither stall nor run backwards, and changing it
re-anchors the head rather than jumping, so it takes modulation.

## input.bipolar

Maps the shape's 0..1 onto **-1** to **+1**: the floor of the editor comes out
at -1, and the value axis reads -1..1.

On by default -- what a modulation source wants, and the wrong thing for a VCA,
where the bottom half inverts `audio` instead of quieting it.

## input.play

What a gate edge starts.

- `trigger` -- one pass, whatever the gate does after the edge
- `one-shot` -- one pass, or stopped by the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward, then backward, until the falling edge

`trigger` and `one-shot` hold the voice live to the end of the pass; `loop` and
`bounce` do not.

## output.audio

`audio` multiplied by the curve, `bipolar` included.

## output.env

The curve itself: **0** to **1**, or **-1** to **+1** under `bipolar`.  Wire
this to modulate rather than gate.

## state.curve

The shape, and where each voice has got to in it.

On the face it is a thumbnail: a line per sounding voice at its own position --
a chord struck together draws one line, not sixteen.  Clicking it opens the
editor below.

- **Drag** a point to move it; the endpoints keep their times.
- **Click** empty space to add a point and drag it in one gesture.
- **Right-click** a point to remove it.
- **Drag** the amber dot at a segment's midpoint up or down to bend it.
- **Double-click** the dot to straighten the segment.
- **Esc** abandons a drag and puts the audio back.

**The bar.**  The first button warps the time axis so a short attack has room,
a display aid only.  The second is snap, **1/4** down to **1/128**.  The
circular arrow resets to a straight ramp; the folder and disk load and save
points.

Bottom left is what one pass spans, bottom right the pointer's `t` and `v` --
`v` reading -1..1 under `bipolar`.
