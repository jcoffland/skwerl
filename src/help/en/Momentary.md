A button that is on only while it is held: press it and the output
goes to **1**, let go and it is **0** again.  Button latches
instead -- one is a switch you leave somewhere, this is one you
lean on.

What it is for is the things that take a gate: stepping an Input
Select by hand, firing an envelope, starting a pattern.

What it says on it is the instance's own: `Text` in the inspector.

## input.button

**1** while the button is held down, **0** otherwise.

Nothing about the press is persisted: it is sent straight to the
engine rather than made into an edit, so neither the undo history
nor the saved project has anything to say about it.

The pointer is captured, so a finger that slides off still ends the
press.  Ctrl belongs to the grid's copy drag, so a ctrl-press does
not press this.

## output.signal

**1** while the button is held, **0** otherwise, held for the whole
block; a wire into `button` drives it with anything in **0**..**1**.
The rising edge is what a `gate` port steps on.
