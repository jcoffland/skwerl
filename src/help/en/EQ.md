Eight filters in series, dragged as one curve: a graphic equalizer where every
band is a whole Filter SVF.

What the EQ *is* depends on what its bands are set to.  As it arrives it is a
console strip -- a shelf at each end, six bells between them, every `gain` at
**0dB** -- and so does nothing at all, at no cost: a band with no gain on it is
skipped rather than run.  Set a band to `lp24` or `hp24` and the same component
is a pair of steep pass filters.

Drag a dot sideways for its `freq` and up for its `gain`; **Alt-wheel** over one is
its `res`.  Every band has a color, and its dot, its own curve and its column of
numbers all wear it.

`shift` moves every band's cutoff together, and is the one control that sweeps
the whole curve from a single wire.

Nothing here saturates: every band is a linear filter and `trim` is a level in
dB.  Put a Shaper after it for that.

## input.audio

The audio to equalize.  Both channels of a band run on one set of coefficients
and keep their own state.

## input.type

What band *n* is -- the same list as Filter SVF, plus `off`:

- `off` -- skipped entirely
- `lp6` `lp12` `lp18` `lp24` -- low-pass
- `hp6` `hp12` `hp18` `hp24` -- high-pass
- `bp` -- band-pass, two poles
- `notch` -- a notch at `freq`, two poles
- `ls` `hs` -- low and high shelf; `gain` sets the plateau
- `bell` -- a peak or dip at `freq`; `gain` sets its height

`ls`, `hs` and `bell` are the only ones `gain` reaches.  On the others the dot
has nothing to move vertically, so it rides the curve at its cutoff and drags
sideways only.

The bands run in the order of their columns.  That is inaudible in the magnitude
-- filters in series multiply, whatever the order -- and audible in the phase.

## input.freq

Where band *n* turns over: the cutoff of a pass filter, the center of a
band-pass, notch or bell, the corner of a shelf.  `shift` multiplies it.

The eight bands default to **60Hz** through **12kHz**, spread so the dots start
apart rather than stacked.

## input.res

Band *n*'s resonance, and what it means depends on the type -- a Butterworth Q
multiplier on a pass filter, the Q itself on a band-pass or notch, the corner
slope on a shelf.  See Filter SVF's `res`, which is the same control.

**Alt-wheel** over a band's dot sets this, with Shift for finer steps.

## input.gain

Band *n*'s gain: the plateau of a shelf, the height of a bell's peak, negative
for a dip.  Inert on every other type.

At exactly **0dB** the band is skipped, which is what makes an untouched EQ free.
Switching back in is exact -- the band's state is kept warm while it is idle and
its gain ramps from unity -- so a knob leaving **0** is silent.

Double-click a dot to put its gain back to **0dB**.

## input.trim

The output level, **-24dB** to **+34dB**.

It sits after the bands and before `mix`, so it is the wet side's level and the
dry side of the blend is untouched by it.  What an EQ that boosts needs: pull
three bands up and pull the output back down.

Exactly transparent at **0dB**, where it is skipped rather than computed.

## input.mix

How much of the equalized signal reaches the output, against the audio that
arrived.  **100%** is exact -- the blend is skipped rather than computed, so an
EQ at full wet does not touch a sample it was not asked to.

Below **100%** it is a linear crossfade, which on a boost lands well short of
half the dB at half the knob: a **+18dB** bell at **50%** is **+13dB**.

## input.shift

Every band's `freq` multiplied together, in semitones -- **+12** is an octave up,
**-24** two octaves down.

The cutoffs are smoothed inside each band, so this can be modulated as fast as a
filter cutoff can, and one wire sweeps all eight bands at once.

## input.basis

Which pair the bands are assigned within: the two channels (**L/R**) or the
centre and the difference of the image (**M/S**).

One switch for the whole EQ, because the two are different bases and they do
not commute -- a left-only filter, seen in mid/side, moves both of them and
couples them.  Held to one basis, the response really is the two curves the
graph draws.

With every band on the pair this does nothing at all: filtering the mid and
the side by the same curve *is* filtering L and R by it.

## input.dom

Which half of `basis` this band works on -- **Both**, or one of them alone.

A high shelf on **Side** is air on the edges with the centre untouched; a cut
on **Mid** clears room in the middle without narrowing anything.  A band on one
component is a mono filter, so it costs about half of one on the pair.

`trim` and `mix` are always on the pair, whatever the bands are doing.

## output.audio

The equalized audio, after `trim` and the `mix` blend.

## state.curve

The curve, and what is going through it.

The spectrum arriving is drawn in grey and the spectrum leaving in green, both
behind everything else and both on their own **0dB** to **-90dB** scale -- they
are a backdrop, not something to read a number off.  Turn them off in the
inspector (*Spectrum*) and the analysis stops being computed.

Over them, a thin curve per band in the band's color, then the sum of them: one
curve per sounding voice, each in that voice's hue, the newest filled and on
top.  Modulate a band per note -- or
`shift`, which moves all eight at once -- and every voice of a stack draws its
own line.  Voices whose bands agree are one line, since they would be drawn on
top of each other.

The band curves and the dots are the newest voice's: eight of each per voice
would be a picture of nothing.

**Assign a band to one half of `basis` and a second, dashed curve appears.**
The solid one is what the first half gets and the dashed one the second, each
being the bands on the pair plus the bands on that half -- so the gap between
them is the width the EQ is applying.  With every band on the pair the two are
identical and only the solid one is drawn.

The sum is drawn on the same prewarped frequency axis the filters are built on,
so it is the response that is running rather than an analog approximation of it.

Frequency runs **20Hz** to **20kHz** across and gain **±27dB** up, both labelled
in the margins.  Where the two axes would meet in the corner the dB column wins,
and any frequency whose label reaches into it is dropped -- so the labels thin
out as the graph narrows instead of colliding.  Below about **180x90** pixels
there is no room for either and the grid is left to say it.

The panel adds a toolbar: a preset dropdown, and Save and Load for
`.skwerl-eq` files.  A saved setting can also be **dropped straight onto the
curve**, on the face or in the panel, or onto empty grid to build an EQ around
it -- and the library shows it as the curve it is before you drop it.

A preset, a file and a drop all land the same way: over the component's
DEFAULTS, so whatever the setting does not mention goes back to default instead
of carrying over.  Which is why landing one twice does the same thing both
times, and why `Flat` is simply the preset that says nothing.  All of it is one
undo step.
