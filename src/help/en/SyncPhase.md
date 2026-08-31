A phase producer locked to the transport: a note division and a multiplier
turn the song's beat into a ramp, 0 to 1 once per cycle.  Into a
Waveshaper it is an LFO -- the shipped LFO is that pair.

It cannot drift, and a seek lands where it should.  It will not restart
on a note: use `reset` for that, or Phase Gen, whose gate is per note.

Set `div` first.  `rate` only multiplies it.

## input.div

Beats per cycle, as a note value: `1/4` is one beat, `1/1` four, `1/16` a
quarter of one, out to `1/512` and `32/1`.

`D` is dotted, half as long again; `T` a triplet, two thirds.  Both run
from `1/32` to `1/1` only.

## input.rate

Multiplies the cycle frequency: **2** is two cycles per `div`, **0.5** one
every two.  **1/32** to **32**, geometric about **1**.

`sync` decides what MOVING it does.  Synced, the cycle jumps to where the
transport now falls, which is a jump in both directions; unsynced, it
speeds up and slows down instead.

## input.sync

Locks the cycle to the transport's grid.  **On** by default.

On, a rate change re-maps the whole cycle rather than speeding it up, so
modulating `rate` sweeps the phase backwards as well as forwards -- by the
beat times the change, which grows the longer the song plays.  Turn it off
to modulate `rate`: then the phase only ever advances, and what it gives
up is the grid, until a reset or a seek puts it back.

## input.reset

Restarts the cycle: phase **0** at the rising edge, and a pulse on `gate`.
Per voice, so one mono trigger restarts every voice and a note gate
restarts only its own.

The grid the cycle holds to becomes the one the reset started -- so a
reset while synced trades the transport's grid for yours.  A seek takes it
back.

## input.stereo

Offsets the two channels' phase in opposite directions, half each way --
the number is the whole L/R difference, in cycles.

**50%** is as wide as it goes: half a cycle, the two channels inverted.
Past **50%** they close again, identical at **100%**.  Negative swaps
which side leads.

## output.phase

The ramp: 0 to 1 once per cycle, one per channel.  A shaper's input, not
audio.

A position rather than an integration while `sync` is on, so it is exact
whatever the tempo did.

## output.gate

One sample at **1** at each cycle wrap or `reset`, **0** otherwise.

This is the clock half: `1/16` here into an S&H turns a random source into
a stepped random at sixteenths.

It marks the wrap, so the cycle beginning at beat 0 has none.
