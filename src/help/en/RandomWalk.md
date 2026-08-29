A bounded random walk: on each rising edge of `gate` the value takes a
random step, reflected off the ends of **-1..1**, so it wanders the
whole range without sticking at the rails.

A random modulator with memory: where a fresh number every step jumps,
this drifts.  Into an S&H on the same gate it is the shipped Random LFO.

Per voice, with a stream of its own, and the streams start somewhere new
each session: the same patch does not make the same walk twice.

## input.gate

The clock.  One step per rising edge, and the output is flat between
them, so nothing moves without one.

## input.mag

Step size, as a fraction of the range.

The character knob, not a depth: what changes is how far one step may
travel.  Small drifts, large jumps.

At **100%** the step is +/-2, so the new value lands anywhere in the
range whatever the old one was -- pick at random, with no memory.  At
**0** nothing moves.

## input.bipolar

On, the output is **-1..1**; off, the same walk halved and offset into
**0..1**.  Switching changes neither where the walk is nor how it moves.

## output.signal

The walk.  One value per sample, held flat between gates.
