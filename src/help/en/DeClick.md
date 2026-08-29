Removes clicks and pops: a model of the signal flags the samples it
cannot predict and interpolates over them.

For impulsive damage: crackle, a dropout, a bad edit.  Not for a low
thump, and not for a pop the patch makes itself.

Set `width` first: not how big the clicks are but how much this is
allowed to destroy, and it decides the latency.

## input.audio

The audio to clean.  One declicker per channel: the model, the detector
and the lookahead are all its own, so a click in one leaves the other
bit-identical; only scratch memory is shared.

## input.thresh

How far a spike must stand above the local prediction-error floor to
count as damage.  Local, so it means the same in a quiet passage and a
loud one.

**18** is the default: at the default `width` it leaves tonal material
bit-identical and a drum track untouched -- dense formant material draws
the odd repair -- while reaching a click **12dB** under the music.

**9-12** catches about a third again as much on percussive material;
**6** repairs the music instead of the damage, **24** stops hearing
anything under the music.  It is not monotonic, so when lowering this
loses clicks the next move is `width`.

## input.width

Widest damage repaired, and how much this is allowed to destroy.
Nothing local separates a 100ms scratch from a 100ms cymbal crash:
anything wider is passed untouched, which keeps transients safe, and
opened up a percussive hit counts as damage too.

Past **0.7ms** it is also the MINIMUM repair, and that is what takes out
a pop as opposed to a click.  A pop is a resonance struck once and left
to ring; only its onset is unpredictable, and nothing in the signal says
how long the ring runs.  So loud damage is filled to 0.7ms whatever its
onset measured -- **16dB** off a ringing 1ms pop -- while quiet damage
is filled to its own width, since a wide guess at the music costs more
than it saves.

A click asks nothing of this.  A pop needs it opened, and if one still
sounds smeared, open it further until it fits.

It also sets the LATENCY: this plus about 100 samples, **2.2ms** at the
default and **102ms** at the top, at 48kHz.

## output.audio

The repaired audio, delayed by the lookahead: `width` plus about 100
samples, uncompensated.  Disabling the component passes the input
straight through, so a bypass A/B is not time aligned.

## output.removed

What was taken out: the input minus what came out, silent wherever
nothing was repaired -- except while `width` is being turned, when the
crossfade lands here at full level with `gate` shut.

The meter for `thresh`: the moment music appears rather than ticks, it
has gone too far.

## output.gate

High while a repair is playing, **0** otherwise, one signal for the
pair.  Its rising edges count repair RUNS: adjacent damage, or both
channels at once, is one edge.

## state.lit

Lit while anything is being repaired.  It latches, so a one-sample
repair still shows; the display looks **15** times a second.
