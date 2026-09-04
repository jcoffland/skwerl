Everything one control can be set to: its value, what a signal wired to it
does, and which MIDI control drives it.  Opened from the control's own
right-click menu.

Value and Depth are dragged up and down like the control itself, or clicked and
typed into.  Every change here is an edit like any other, and undoes with the
rest.

## row.mode

What a signal wired to this input does with it.

  - **Raw** — the signal itself, this control ignored.
  - **Offset** — the signal moves the control either way by the depth.
  - **Scale** — this control is what a full signal is worth.

## row.depth

How far a full signal takes the value, as a percent of the control's travel.
Negative reverses it.

At **0** the signal moves nothing, which is what Raw already does more plainly.

## row.reach

The two values a full signal swings between — what the mode and the depth
actually buy, in the port's own units.  In Raw that is the whole range.

## row.midi

The control a MIDI knob or fader turns this with.  **Learn** listens for the
next one you move; **Clear** takes the mapping off.

A mapping belongs to the project, so it is saved with it.
