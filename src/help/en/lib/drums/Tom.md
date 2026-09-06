A kick's shape at a tenth of its depth, with the noise of the stick over it.

One entry for the whole rack: a floor tom and a high tom differ in `tune` and
nothing else, which is exactly what a library entry is for.  Drop three and
tune them.

## state.pitch

Where the note goes, over `bend`.  Full height is about **1.1 octaves** above
`tune` -- a fifth of the kick's sweep, because a tom that drops as far as a
kick reads as a kick.

## state.amp

The level, over `decay`.  A plain fall: a tom has no fish-tail, because its
sweep never crosses the region a kick's dip is there to duck.

## input.tune

The fundamental, **120Hz** by default.  **80** to **90** is a floor tom,
**180** to **220** a rack tom.

## input.decay

How long the drum rings, in seconds.

## input.bend

How long the pitch takes to fall, in seconds -- **120ms** by default.  Short
is a tuned drum; long enough to hear as a slide is a timpani.

## input.stick

The noise attack's level in dB: a **20ms** burst high-passed at **1.4kHz**.
This is the head being hit, and without it a tom is a sine with an envelope.

## input.gate

A rising edge strikes it.  A one-shot -- it runs to the end whatever the gate
does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.
Worth wiring where a fill has to stop dead on the downbeat.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
