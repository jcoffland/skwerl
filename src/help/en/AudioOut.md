Where the patch's audio leaves the engine.

Nothing is heard without one, and mostly nothing RUNS without one: the
graph is compiled backwards from whatever ends something -- an Audio
Out, a MIDI Out, a Sampler, a scope -- so a chain none of those reach
is not processed.

It sums its voices into the output bus and does nothing else to them;
two fed the same signal are twice the level.  The headroom trim and
the soft clip are the project's, on the **Project** tab of the bottom
panel.

## input.audio

The audio to send out.

It is also how the engine knows a voice is still sounding: once the
key is up and nothing in the voice declares itself -- an envelope in
its release -- what holds it is the level arriving here, and under
about **-36dB** RMS it is freed **50ms** later.

A tail that reaches only a Meter or a scope is not measured at all and
nothing there can hold a voice, so a long release wants a path to
here.

A sample that is not a number stops playback, and the message names
the component that produced it.
