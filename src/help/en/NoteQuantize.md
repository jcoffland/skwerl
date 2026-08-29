Snaps a note frequency to a scale: `freq` is read as a note, moved to
the nearest degree of `scale` measured from `root`, and sent back out
in Hz.

No gate, no velocity: it drops in between a note source and whatever
plays the note.  Auto Tune does the same on a *detected* pitch.

Set `scale` and `root` first: with no degree enabled there is nowhere
to snap to.

## input.freq

The pitch to snap, in Hz.  **0** or below is the no-note value and
passes through untouched.

The grid it snaps to is exact equal temperament against A4 = **440Hz**.

## input.scale

Which degrees a note may land on, measured from `root`.  `Chromatic`
snaps to the nearest semitone and lets any note through.

A note already sounding keeps the degree the old scale gave it, and so
does a note repeated at the same pitch, even after a rest.  Only a
change of incoming pitch, or a move of `root`, re-snaps it.

## input.root

The key the scale is measured from -- a port, so a key change can be
wired.  Every degree moves with it, and a note already sounding
re-snaps at once, unlike a change of `scale`.

## input.amount

How far a note moves towards the scale: at **100%** onto the degree,
part way keeps the original direction of error.

**0** snaps nothing, but `glide` still runs -- a plain portamento.

## input.glide

Time to slide between notes, in pitch, so an octave takes as long as a
semitone.  **0** is no glide; a note after a gap -- `freq` at **0** --
starts on pitch.

A time constant, not a transit time: the pitch covers **63%** of the
distance in this long.  Three times it still leaves five cents on a
semitone and sixty on an octave leap, so a wide interval wants a
shorter setting.

## output.freq

The snapped pitch, in Hz, with `amount` and `glide` already in it.

## state.degrees

The scale as a keyboard, the lit keys rotating with `root`; the root's
key is outlined gold.  A click toggles:

- **lit** -- in the scale, a note may land here
- **dark** -- out of it, a pitch here is pulled to a neighbour

Editing a key makes the set `Custom`; with every key off, pitch passes
through untouched.
