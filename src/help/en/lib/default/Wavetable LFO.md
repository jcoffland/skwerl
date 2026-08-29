A Sync Phase and a Wavetable already wired together: a table read once
per note division, locked to the transport.

A modulation source whose shape is a file -- an authored contour, or a
table swept with `index` while it runs.  Reach for the plain LFO where
one of four analytic waves will do: this one interpolates a read out of
a band-limited frame for every output sample, and can carry a unison
stack on top of that, which is a great deal of arithmetic for a control
signal.

Set `div` first, then load a table.  `rate` only multiplies the
division, and the display is where a table is browsed or dropped.

It ships unipolar -- `bipolar` off, so the output runs **0**..**1** --
which is the form a depth or an amount wants.  The plain LFO ships the
other way round.

Nothing reaches the Wavetable's gate here, so a unison stack cannot be
resynced: the lanes start together and drift apart on `detune` from
there.  `phspread` is what spreads them deliberately.

`div`, `rate`, `stereo` and the `gate` output are the clock half.
Everything else is the table.
