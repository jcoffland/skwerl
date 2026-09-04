Delay heads sweeping around a short base time, the two channels always half a
cycle apart -- so where the left head is early the right one is late.

That disagreement is what makes it wide.  Modulate the two channels together
instead and the same machine is a vibrato.

## input.audio

The audio to thicken.

## input.rate

How fast the heads sweep.  Chorus territory is under **1Hz**; above a few Hz it
stops being an ensemble and starts being a warble.

## input.depth

How far either side of `time` the heads travel.  At **0** the heads hold still
and this is a plain short delay.

## input.time

The delay the sweep is centred on.  Around **10-20ms** is a chorus; bring it
down towards **1ms** and put `feedback` up and the sweeping comb is a flanger.

## input.lines

How many sweeping heads, spread evenly around the cycle.  More is thicker and
less defined; **1** is the classic single-head chorus.

## input.feedback

How much of each head goes back into the line.  **0** for a chorus -- this is
what turns it into a flanger, and what makes `time` audible as a pitch.

## input.mix

Wet against dry.  A chorus is normally heard against the dry signal, so
halfway is where it starts; **1** is the swept signal alone, which is a
vibrato.

## output.audio

The mix.  The wet side is level compensated for `lines`, so changing the count
changes the texture and not the volume.
