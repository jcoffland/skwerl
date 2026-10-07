A stack of TRACKS on the song's own timeline: one lane per thing that moves in
the mix, and clips on it saying what happens where.

A lane holds any kind of clip and may hold more than one kind at once -- a
curve, a sequence, a note pattern or a sample, side by side.  So a lane is not
"an automation lane" or "a note lane"; what is on it decides what it does, and
each of its three outputs carries whatever there is of that kind.

Where a Curve is a shape a NOTE plays, a lane is a shape the SONG plays, and
one value goes to every voice.  The whole stack is as long as its last clip
reaches, and plays over that as a Piano Roll plays its pattern: by default it
loops off the song's beat, so a Lanes as long as the song plays straight
through and a shorter one repeats.

## input.phase

A clock to run on instead of the song's beat: one turn counts as one beat.

## input.gate

A rising edge plays the stack from the top; after that it is `play`'s.  Unwired,
`loop` and `bounce` run off the song's beat, and `trigger` and `one-shot` wait.

## input.play

What follows the rising edge, over the stack's length -- the end of its last
clip.

- `trigger` -- one pass, whatever the gate does after the edge
- `one-shot` -- one pass, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward then backward until the falling edge

It starts as TWO lanes and grows two at a time, so a row of the face always
holds a pair.

## output.auto

One signal per lane: what the CURVE clips on it are worth now, **0** to **1**.

Between clips a lane holds the last value it put out; before the first one it
is flat **0** -- silence, not unity.

## output.note

What the sequence and note clips on the lane play.  Silent while there are
none.

Each lane is a voice domain of its own, so two lanes playing notes do not share
voices and one cannot steal from the other.  A lane with note clips plays as
many at once as its **Voices** says -- 8 unless set in **Edit lane…** -- and a
lane of sequences plays one.

## output.audio

What the sample clips on the lane play.  Silent while there are none.

A sample clip NAMES a file and plays it at a rate, with a gain and an optional
loop -- no grains, no time stretch.  A part that needs those is a Sampler wired
to a note lane.

## state.label

What the lane is called.  Shown, not typed: a lane is NAMED in the editor,
where its name sits beside the lane it belongs to.

Where it has not been given one it shows what the lane DRIVES, which is usually
the more useful of the two.

## state.curve

The lane itself, over the stack's length, with the head where the stack is
playing.  Click it to open the editor, where
the clips on it are drawn, moved and edited.
