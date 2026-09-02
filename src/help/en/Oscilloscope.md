Four traces of audio against time, captured on a trigger, over a window from
**1ms** to **8s**.

Reach for it where the shape in time is the question: a click, a transient's
front, two signals' phase.  For a control signal on a compound's face, a
Scope.

## input.trigger

What the capture is timed from; nothing here is drawn.

Left empty it follows the first wired input, so one lead into `input0` is a
working scope.  Wire it to time the capture from something else -- a gate, a
clock, the other side of a pair.

Declared a signal, so an audio source arrives as its left channel.

## input.input0

Channel 1, drawn magenta: the LEFT channel of what is wired here.

An unwired channel is not captured or drawn, and its legend button is greyed
out.

Each input is one trace, not half a stereo pair: even ones read their source's
left channel, odd ones its right.  Seeing both sides means wiring one output
into `input0` and `input1`.

## input.input1

Channel 2, drawn red.  The RIGHT channel; see `input0`.

## input.input2

Channel 3, drawn yellow.  Left channel, as `input0` is.

## input.input3

Channel 4, drawn green.  Right channel, as `input1` is.

## input.trigtype

Which edge on `trigger` starts a capture.

- `rising` -- a sample at or below `level`, then one above it
- `falling` -- a sample at or above `level`, then one below it
- `edge` -- either of those
- `free` -- no edge: it re-captures as soon as it re-arms

With nothing wired at all the trigger signal is a flat **0**, and only `free`
draws -- and it will not stand still.

## input.time

How much time the window covers, **1ms** to **8s**.

Half is before the trigger and half after: the second half fills in over the
next `time`/2 seconds, flat until it does.

## input.hold

The shortest time from one capture to the next.

Below `time`/2 it does nothing: that floor lets the window fill.  Above it the
display refreshes more slowly, so a waveform crossing `level` several times a
cycle does not re-trigger on each.

## input.level

Where on `trigger` the edge is looked for, **-1** to **1**: the solid yellow
line.

`scale` moves the drawn line but not where the trigger fires: the comparison
is against the raw signal.

## input.offset

Slides the window along, in seconds, without changing how wide it is.

Positive shows EARLIER audio, negative what came after.  Past half of `time`
the trigger leaves the screen and its dashed line goes.

## input.scale

Display gain, for a signal wider than the window's **-1** to **1**: **0.001**
to **1000**, unity at mid travel.

The graticule and cursor readout divide it back out and read in the input's
units.

## input.sum

Draws every sounding voice added together, not just the most recent.

Nothing divides by the count, so eight voices is eight times the amplitude.
`trigger` is summed too, which occasionally stops it finding an edge.

## input.freeze

Holds what is on screen by blocking the trigger, not the drawing.

The window is rebuilt every frame, so a frozen trace can be zoomed and panned.

## state.waveform

Amplitude up, time across, 1024 columns per channel.

- Traces in their ports' colours: magenta, red, yellow, green.
- Dashed yellow vertical -- the trigger.  Solid yellow horizontal -- `level`.
- Flat at the right edge -- window the capture has not reached yet.

Where a column covers more than one sample both bounds are drawn: a vertical
band is not a thick line but the true excursion of a waveform too fast to
draw.

- **Wheel or a drag** pans the window; **Ctrl-wheel** zooms at the pointer.
- Both write `time` and `offset`, so a gesture is one undo step.
- The corner button resets `time`, `offset` and `scale`.
