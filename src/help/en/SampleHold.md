Latches `signal` on each rising edge of `gate` and holds it until the
next one.

Freezing a control signal is the job: a random source clocked through
one becomes a stepped random, which with a Random Walk is the shipped
Random LFO.

A Beat Seq's `vel` is the standard case: a velocity lasts only its own
step, so without a hold anything multiplied by it is cut off.

## input.signal

What is latched.  Read on the rising edge of `gate` and at no other
time, so whatever it does between edges is not heard.

## input.gate

The clock.  A latch on each rising edge -- a sample above **0** after
one that was not -- so a pulse and a square clock the same.

`smooth` is measured against the gap between the last two edges.

## input.smooth

Glide, as a fraction of the gate interval.  **0** steps; **100%**
arrives exactly as the next value lands, so the output never sits on a
value.

Both the interval and this value are read at the edge, so the first
latch steps whatever this says and a change mid-hold waits for the next
gate.  The first gate after a pause glides across the whole pause.

## output.signal

The held value, or the ramp toward it.  Flat between edges when `smooth`
is **0**.
