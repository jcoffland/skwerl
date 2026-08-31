A bounded random walk: on each rising edge of `gate` the value takes a
random step, reflected off the ends of **-1..1**, so it wanders the
whole range without sticking at the rails.

A random modulator with memory: where a fresh number every step jumps,
this drifts.  Into an S&H on the same gate it is the shipped Random LFO.

Per voice, with a stream of its own and a starting point of its own,
both new each session: the same patch does not make the same walk
twice, and the voices of a chord do not set off together.

## input.gate

The clock.  One step per rising edge, and the output is flat between
them, so nothing moves without one.

## input.mag

Step size, in output units: at **100%** one step may travel a full unit
either way, half the range.  At **0** nothing moves.

The character knob, not a depth.  What changes is how far one step goes,
not how far the walk gets -- the output covers **-1..1** whatever it is
set to.  Small drifts, large jumps.

## input.bipolar

On, the output is **-1..1**; off, the same walk halved and offset into
**0..1**.  Switching changes neither where the walk is nor how it moves.

## output.signal

The walk.  One value per sample, held flat between gates.
