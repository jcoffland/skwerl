Two related values on one surface, and the press that reaches them.  A pad is a
position, so it jumps to where you press and follows from there -- one gesture
lands any pair, which is what it is worth having over two knobs.

The press is a third output.  `gate` is on while the pad is leant on, so a pad
says *when* as well as *where* and can play the thing it is steering.

Both axes are ordinary ports: either can be wired, modulated, automated and
MIDI-learned, and the pad draws what a wired signal does to each as a band
across that axis.  Shift-drag sets those depths, as on every control here.
Double-click resets both.

## input.x

The horizontal axis.  **0**..**1**, or **-1**..**1** with `bipolar` on.

## input.y

The vertical axis, counted **upward** -- the top of the pad is the high end.

## input.gate

**1** while the pad is held, **0** otherwise.

Nothing about the press is persisted: it goes straight to the engine rather
than becoming an edit, so neither the undo history nor the saved project has
anything to say about it -- the same contract Momentary has.

A Shift drag does not raise it.  That one sets modulation depths rather than
playing anything, and a double-click reset lets go before there is a press to
end.

## input.bipolar

How far the surface reaches: **0**..**1** off, **-1**..**1** on.

A range and not a mapping -- the number under the pointer is what leaves the
port either way, and the readout says which.  Turning it off does not rescale
an axis that was already set; it lifts the floor to zero, and anything below
that comes out at zero.

## output.x

Where the pad sits along the horizontal, over whatever range `bipolar` says.

## output.y

The same for the vertical.

## output.gate

**1** while the pad is held, held for the whole block.  Its rising edge is what
an envelope or a sequencer steps on.
