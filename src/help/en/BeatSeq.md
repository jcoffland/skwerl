A stack of step lanes on one clock.  Each lane is a row of steps with a
velocity and a gate length apiece, and puts out a gate and a velocity.

The step size, the clock and the play mode belong to the component, so lanes
line up bar for bar however long each one is -- a 12-step lane against a
16-step one is a polyrhythm, not a mess.  A lane says when and how hard, never
what note; pitch is a Piano Roll's job.

Set `Step` before writing anything.  It is what a step is worth in beats, it
is shared by the whole stack, and moving it later moves every pattern.

## input.phase

A clock to run on, as a phase ramp: 0 to 1 once per beat.  Wire-only.

With nothing here it follows the song's own beat count, with the groove in it;
a wired clock gets no groove.  Under `loop` and `bounce` a backwards ramp runs
the patterns backwards.

## input.gate

A rising edge plays every lane from the top.  What happens after the edge is
`play`'s.  Wire-only, and ungated the looping modes free-run instead.

One gate for the whole stack: the component is pinned to a single voice, so a
polyphonic gate wired in cannot drag everything downstream into running once
per note.

## input.play

What a gate edge starts.

- `trigger` -- once through, whatever the gate does after
- `one-shot` -- once through, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward, then backward, until the falling edge

The two that run once need a gate; ungated they sit idle.  The mode is the
stack's, but each lane runs its own head over its own step count, so a short
lane finishes while a long one is still going.

## output.note

The lane as a note, on one wire: when it fires and how hard.  One per lane,
numbered by position from the top of the stack -- wire it straight into a drum.

The GATE is **1** while the step sounds and **0** between, and it drops for a
single sample at every onset, so a row of full-length steps retriggers a
downstream envelope instead of reading as one long note.  A step with no
velocity never rises, and neither does one whose Length is **0**.  Length is
measured from the onset -- which under `bounce` means from the end of the step
on the way back.

VELOCITY is the step's, **0** to **1**, and a rest reads **0**.  It is held for
the whole STEP rather than for the note, so an instrument multiplied by it
raw loses anything that outlasts a step; the drums in the shipped library take
it through a Sample Hold clocked by the same lane for that reason, and let the
amp envelope decide the length.

There is no pitch here: a lane says *when*, not *what*.  `Note Join` is how you
put one with a pitch from somewhere else.

## state.lane

One lane's steps, a bar per step, its height the value being edited.  On the
face it is a picture; a click opens the whole stack in the panel, which is
where it is edited.

- **Drag** up and down to set the step pressed on.
- **sweep** on the toolbar makes a drag draw across the steps it crosses, ramping any it skips.
- **Shift-drag** a box over the rows to select steps, **Shift-click** to reach from the last one touched, **Ctrl-click** to put one in or out.  A selection spans LANES, so it is a block and not a run on one row.
- **Ctrl-drag** a selected step to lay a copy of the block where you drop it, drawn and sounding where it would land while you hold it.
- **Ctrl-C/X/V** copy, cut and paste the block, **Delete** clears it, **Escape** or a click beside the lanes drops it.  A block carries every lane value together -- what sounds, how hard and for how long -- so moving it into other lanes takes the whole feel with it.
- **Dragging a selected step sets every selected step**, so a block is levelled in one gesture.
- **Right-drag** erases, to no velocity or to full length; **double-click** puts one step back on its own.

A drag on an unselected step stays on the step it started on, sounds while it
happens, and lands as one undo step.

Rows are drawn over the longest lane in the stack, so beats read straight down
the component.  Past a short lane's last step the row goes dark -- but a press
there still edits that last step.

**What a drag edits** is Velocity or Length.  Editing Length ghosts the
velocities behind it, and draws a bar only where a step actually sounds.

**The selected lane** is whichever was last pressed, or whose name was clicked.
`steps`, `x2`, the whole `Lane:` run -- add, delete, clear, randomize -- and the
library pair act on it alone; `Step`, the play mode and the banks act on the
stack.  Clear and randomize narrow again to the selected steps where there are
any, wherever in the stack they are.  A lane runs **1** to **1024** steps,
and shrinking one keeps the values past the new end in case it grows again.

**Banks** hold whole stacks side by side.  **Lane height** is the two zoom
buttons, `fit`, or Ctrl-Shift-wheel, **18** to **200** pixels, saved with the
project.

A sequence dropped from the library replaces one lane; several dropped together
fill forward onto the lanes after it and grow the component if they have to.  A
whole kit goes on the grid instead, where it builds the component outright.

## state.label

A lane's name, in the column beside its steps.  Blank, it shows the lane's
number.

The ports are `gate0`, `vel0` and so on by POSITION, so renaming a lane does
not rename them -- and deleting one out of the middle moves every lane after it
up a place, taking its name, its pattern and its wires along.
