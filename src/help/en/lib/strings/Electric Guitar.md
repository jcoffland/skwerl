An electric guitar: a noise burst through a pluck envelope and a
low-pass into a plucked string, then a magnetic pickup.  No body: the
coil is what makes the sound.

`coilPos`, `tone`, `res`, `coil` and `drive` are the pickup; `decay`,
`bright`, `stiff`, `mute`, `symp`, `tension`, `detune` and `couple` are
the string; `bite` and `vel` are the picking hand, and `pick` is where
the hand meets the string.

Wire `freq` and `gate`.  The pick's own shape is fixed and not on the
face -- white noise, **0.5ms** up and **4ms** down -- so `bite` is all
that can be changed about the burst's shape.

## input.freq

One port, two places: the string's round trip, and what the pickup's
comb is measured against.

## input.bite

The low-pass on the pick burst: how bright the PICK is, not the string.
`bright` is the other half -- this decides what goes into the string,
that what survives going round it.

## input.gate

Two jobs.  It fires the pluck envelope, whose burst is the only thing
driving the string -- so here the gate really does start the note,
unlike on a bare String.

It also reaches the string: on the falling edge `mute` replaces `decay`,
and a rising edge at a NEW pitch clears the delay lines, not a repeat of
the same pitch.

## input.vel

Scales the burst going into the string: **0** takes it to **-60dB** and
**1** to whatever this port is set to, on a straight line in dB down to
about a third of the way.  Below that the fader's **0.01** snap stops
the smoothing eating into a 4.5ms burst: **0.25** measures **-39dB**
where the line says **-45**.

It sits BEFORE the string, so a hard note is hit harder rather than
turned up: `tension` and the pickup's `drive` follow it, which they do
not if the level is made up after the pickup.

Unwired it holds its own value and the voice plays at full level.
