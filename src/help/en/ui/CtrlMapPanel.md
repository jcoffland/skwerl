Everything driving this project from outside it.  MIDI down the left half and
the gamepad down the right: in each, every control that side has heard on the
left, every knob it drives on the right, and a wire between the pairs.

Move a control, or use **Learn control** on a knob's own menu, to create a
mapping.  Drag a dot to one on the other side to wire it up, or use the row's
**+** to pick a target from a menu.

A gamepad mapping carries how its position is read:

  - **Abs** — the position IS the value.  What a trigger or a button wants.
  - **Bi** — the same for an axis, its centre becoming the middle of the knob.
  - **Rel** — the deflection moves the value while the stick is held over.

**Rel** is what a spring-return stick wants: read as a position it would snap
the knob back to the middle every time you let go.  Read as a deflection it
leaves the knob where it was put.

A pad does not appear until you press something on it — the browser hides a
controller behind a gesture on the device itself, so an empty half is not an
answer about whether one is plugged in.

A mapping is the project's, so it is saved with it.
