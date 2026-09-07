The four-stage envelope: rise to full on a gate, fall to `sustain`, hold there
while the gate is held, fall to silence when it is let go.

Every stage is a straight line.  Where the shape itself matters -- a bend, a
dip, more than four points -- reach for a Curve.

`gate` decides whether any of it happens; nothing is normalled to it.

## input.audio

The audio to shape, multiplied by the envelope on the way out, so this is the
VCA as well as the generator.

A product, not a mix: with nothing wired here `audio` is silent.

## input.gate

Above **0** opens the envelope; back to **0** or below starts the release.

Unwired it never opens, and anything patched through `audio` comes out silent.

A rising edge during the release restarts the attack from the level it had got
to, not from zero, so a fast retrigger reaches full sooner than `attack` says.

## input.mute

The choke: above **0** silences the note, wherever it had got to.  A closed hat
cutting an open one -- what a gate cannot say, since the note it has to stop is
not its own.

A **3 ms** fade, not a cut, because zeroing a ringing envelope in one sample is
a step and steps click.  A pulse shorter than that only ducks the note; once the
fade is out the note is over and the voice released, and only a fresh gate edge
starts another -- holding the gate through a choke does not bring it back.

## input.attack

How long the level takes to climb to full, in a straight line.  **0** to
**8s**.

## input.decay

How long the fall from full down to `sustain` takes.  **0** to **8s**.

The whole distance, so the TIME holds as `sustain` moves and the slope is what
changes.

## input.sustain

The level held while the gate is up, **0** to **100%** of full.

Read every sample, so moving it moves the held level directly.

## input.release

How long the fall to silence takes once the gate drops.  **0** to **8s**.

Measured from wherever the level was at the falling edge, not from `sustain`:
a note let go during the attack fades in the same time over less distance.
The voice is held alive until the fall finishes.

## output.audio

`audio` multiplied by the envelope.

## output.env

The envelope itself, **0** to **1**.  Always unipolar -- there is no bipolar
switch here as there is on a Curve.

## state.env

The shape the four controls describe, with a dot per sounding voice where it
has got to.

What is on screen is the proportions of the four, not a time axis: attack and
decay get up to a third of the width each, and the release the last third.  The
slopes are drawn with a slight bend; the envelope itself is straight.

In the panel the three corners are handles:

- **Drag the peak** for `attack`.
- **Drag the knee** for `decay`, and up or down for the `sustain` it lands on.
- **Drag the tail** for `release`.

A drag moves the control BY what the pointer travelled, so taking hold of a
handle drawn at a modulated value does not paste that value over the control.
The face draws the same handles and does not take them: a press there belongs to
the grid.
