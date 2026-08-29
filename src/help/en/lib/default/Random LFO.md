A stepped random signal locked to the transport: a Sync Phase clocks a
Random Walk and an S&H together, so a new value is picked and held once
per note division.

Reach for it where something should keep moving without repeating -- a
filter that opens differently every bar, a detune that never settles.
`mag` decides whether the sequence drifts or jumps and `smooth` whether
it steps or glides.

Set `div` first.  It is the step rate, and `rate` only multiplies it.

One clock drives all three parts, so the walk, the hold and the display
can never disagree.  What leaves here is the S&H's output -- the held
value, not the walk itself -- so `smooth` is in it and every step lasts
exactly one division.

## state.trace

The held value, swept over **8** clock cycles -- so the window is eight
steps wide however fast `div` runs, and it stays eight steps wide when
the tempo moves.
