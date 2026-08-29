The transport's beat, as a phase.

One ramp from **0** to **1** per beat, off the same counter an
oscillator's tempo `sync` locks to -- so anything clocked from here is
in step with everything that syncs itself, without being wired to it.

For driving what is not already beat-locked: a Curve's or a Beat Seq's
`phase`, a Waveshaper straight off the beat.

## output.phase

**0** at the top of a beat, give or take the one increment it starts
on, rising to just under **1** by the end of it, per sample.  It
follows whatever tempo is in force.

It is the transport's own count, so a seek or a loop wrap puts it
where the beat says.  A Groove Out's offset is not in it -- that
shifts song-locked sequencers, not this.
