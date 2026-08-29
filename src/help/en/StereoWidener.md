Mid/side: the pair is encoded to a middle and a difference, the two
are scaled against each other, and decoded back.

`width` can only rebalance what is already there -- a mono signal has
no difference to raise, so `comb` is the part of this that makes one.

## input.audio

The audio.  Only the LEFT channel feeds the comb's delay line, so
what `comb` builds comes from the left whatever the right is doing.

## input.width

The balance between the two: the middle times **2 - width**, the
difference times **width**.  Nothing is level compensated, and the
two gains always sum to **2**.

**1** is the one setting that passes the pair through untouched.
**0** is mono and **6dB** louder with it.  **2** is the difference
alone: a mono source disappears outright, and what is left cancels
completely in a mono fold-down.

## input.comb

Mixes a delayed copy of the left channel in -- added to the left,
subtracted from the right.  That makes difference and nothing else:
the mono sum of a mono source is identical at every setting, so this
widens without touching a fold-down.

The price is the two channels' levels: the right keeps **1 + comb**
of its own signal where the left keeps **1 - comb**, so expect to
trim after it.

## input.freq

The comb's period: the delay is the sample rate over this, rounded
down to whole samples.

It is where the difference NULLS, not where it is widest, so the
lowest thing this actually widens sits at half of what the control
says.

Whole samples is coarse at the top: at 48kHz anything above
**6857Hz** is the same **6** samples, one setting rather than a
range.

## output.audio

The decoded pair.  Nothing here is level compensated: see `width` and
`comb`.
