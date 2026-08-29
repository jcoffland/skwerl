A latching button: press it and the output stays at **1** until it
is pressed again.  Momentary is the one that is on only while it is
held -- this is the switch to leave somewhere, that is the one to
lean on.

What it says on it is the instance's own: `Text` in the inspector,
so a row of them can each say what they do.

## input.button

**0** or **1**, and where a wire lands.  Unwired it is what the
button is showing; wired, the signal is clamped to **0**..**1** and
read once a block, and the button goes on showing the last press.

A press is an ordinary edit: it goes on the undo stack and is saved
with the project, so a patch reloads with its buttons where they
were left.

## output.signal

**0** or **1** from the button, held for the whole block; a wire
drives it with anything in **0**..**1**.
