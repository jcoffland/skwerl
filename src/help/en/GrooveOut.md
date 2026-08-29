Shifts the song's playhead, for everything that follows the beat
rather than a clock of its own.

The offset is in beats, added to the position, so **0.25** puts every
song-locked event a quarter of a beat EARLY.  A slow wobble wired in
here is one groove across the whole arrangement.

What it reaches: Beat Seq, Piano Roll and Curve, each while running
off the song's own beat.  A wired `phase` clock, or a time base in
seconds, replaces that position and this does not touch it -- except a
Curve in `Song`, which is song-locked and ignores a wired clock, so
the groove still moves it.

An Automation lane, a Sync Phase and a Phase In do not move at all.

## input.phase

Beats, added to the song position.  Positive is earlier.

Not a **0** to **1** phase despite the name: nothing wraps or clamps
it, so **1** here is a whole beat and a signal that swings a long way
drags the playhead that far.
