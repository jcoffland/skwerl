A shape you draw, read against a clock: an envelope, an LFO, a sweep.

Per voice: every note runs its own head through the shape, started by its own
gate.  Movement that belongs to the arrangement, not a note, belongs in an
Automation lane.

Set `timebase` first: it decides what one pass spans, and `rate` and the
picture are measured against it.

## input.audio

Audio to run the shape over, multiplied by the curve sample for sample -- the
VCA as well as the generator.

A product, not a mix: with nothing wired here `audio` is silent.

## input.gate

A rising edge plays the shape from the top; after that it is `play`'s.

Unwired it is normalled by mode: `loop` and `bounce` free-run from the song's
own beat 0; `trigger` and `one-shot` fall back to the voice's own gate, so a
per-voice envelope needs nothing here.  Under `Hz` and `Sec` the voice's gate
starts it in every mode -- neither has the song's zero to lock to.

## input.mute

The choke: above **0** silences the shape, wherever it had got to.  A closed hat
cutting an open one -- what a gate cannot say, since what it has to stop is not
its own note.

A **3 ms** fade, not a cut, because zeroing a moving shape in one sample is a
step and steps click.  A pulse shorter than that only ducks it.  Silence here is
the CENTRE under `bipolar`, not the floor of the editor.

## input.phase

A clock to run on instead of the song's beat: one turn counts as one beat.
Ignored under `Song`, `Hz` and `Sec`.

An ungated loop then starts from where the count started, not the song's beat
0: a Curve on a phase forfeits song-lock.

## input.timebase

What one pass of the shape spans.

- A note division -- `1/4`, `1/8T`, `2/1` -- spans that many beats.
- `Hz` takes the span from `rate` alone as a frequency, ignoring the tempo.
- `Sec` is the same clock the other way up: `rate` is the span, in seconds.
- `Song` spans the arrangement, or a whole note if the song has no end.

A musical base spans a note VALUE, not a duration: a shape tuned at 150 BPM
stretches by 15% at 131.  Author against `Sec` where it has to keep its
milliseconds -- a drum decay, a click, anything whose length is the sound rather
than the rhythm.

## input.rate

A multiplier on `timebase`, not a time: **2** is two passes per span.  Under
`Hz` it is the frequency itself, and under `Sec` the duration of one pass, so
the knob reads forwards in each -- CW is faster under `Hz` and longer under
`Sec`.

**0.01** to **100**: it can neither stall nor run backwards, and changing it
re-anchors the head rather than jumping, so it takes modulation.  The same two
numbers are 10 ms to 100 s of span under `Sec` and 100 Hz down to a
hundred-second cycle under `Hz`.

## input.bipolar

Maps the shape's 0..1 onto **-1** to **+1**: the floor of the editor comes out
at -1, and the value axis reads -1..1.

On by default -- what a modulation source wants, and the wrong thing for a VCA,
where the bottom half inverts `audio` instead of quieting it.

## input.play

What a gate edge starts.

- `trigger` -- one pass, whatever the gate does after the edge
- `one-shot` -- one pass, or stopped by the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward, then backward, until the falling edge

`trigger` and `one-shot` hold the voice live to the end of the pass; `loop` and
`bounce` do not.

## output.audio

`audio` multiplied by the curve, `bipolar` included.

## output.env

The curve itself: **0** to **1**, or **-1** to **+1** under `bipolar`.  Wire
this to modulate rather than gate.

## state.curve

The shape, and where each voice has got to in it.

On the face it is a thumbnail: a line per sounding voice at its own position --
a chord struck together draws one line, not sixteen.  Clicking it opens the
editor below, and the folder in its corner loads one without opening anything.
Saving is in the panel, where the editing is.

- **Drag** a point to move it; the endpoints keep their times.
- **Click** a point to select it: handles appear, and nothing snaps until it is dragged.
- **Click** empty space to add a point and drag it in one gesture.
- **Right-click** a point to remove it.
- **Drag** the amber dot on a segment up or down to bend it, left or right to move the bend along the segment.
- **Double-click** the dot to straighten the segment and re-centre the bend.
- **Double-click** a point for Bezier handles, and again to cycle symmetric, smooth, corner, off; drag a handle to shape the curve.
- **Alt** while dragging ignores the snap, without touching the toolbar's toggle.
- **Shift-click** a point to add it to the selection, **Ctrl-click** to take one out, or **shift-drag** a box round several.
- **Drag** any grouped point to move the group, keeping its shape; **click** one to leave that point alone selected; **Delete** removes all of it at once.
- **Ctrl-drag** copies what is under the pointer -- the group where it is part of one -- along time, at the values and bends it already has.
- **Wheel** scrolls, with Shift across time; **Ctrl-wheel** zooms round the pointer, **Ctrl-Shift-wheel** the value axis alone.
- Drag the scrollbars or **middle-drag** to pan.
- A handle dragged off the plot brings up the scrollbars: the shape keeps its scale and you scroll to reach it.
- The magnifier on the toolbar fits the whole shape again; the eraser removes the selected points.
- **Ctrl-Z** / **Ctrl-Y** step this shape's own history, not the graph's.
- **Esc** abandons a drag and puts the audio back.

The nearest point in reach wins a click, not the first one found: two points a
few pixels apart used to leave the later one unreachable, because the earlier
one's grab radius covered it.

A segment bends one of two ways and they live side by side.  The dot on the
curve is an **exponential** bend -- how much it bends, and where along the
segment the bend sits -- and it is what every shape in every saved project
already uses.  Bezier **handles** are the other: two per point, and a segment
with one on either end is a cubic instead.  Nothing was converted, so nothing
moved -- and a point with no handles behaves exactly as it always did, an
un-moved bend included.  A segment with handles has no dot, since its shape is
in the handles.

Handles show for the selected point only; a dozen points' worth at once is a
thicket.  Their reach is clamped into their own segment, because a handle past it
would fold the curve back and a shape has to be a function of `t`.

**What makes the two move together is the mode**, and the mark on each handle says
which:

- **filled dot** -- `symmetric`.  Dragging one mirrors the other exactly.
- **hollow dot** -- `smooth`.  The other stays in line but keeps its own length.
- **square** -- `corner`.  The two are independent.

Alt-click a handle -- or the point itself -- to cycle those, and once more to
remove the pair.  The mode is what the pair *does*, so it is remembered on the
point and changes only when it is cycled: a corner dragged until it happens to
line up stays a corner.  A shape drawn before modes were remembered is read from
its handles, so nothing had to be converted.

Handles are **not** confined to their own segment: one dragged past its
neighbour goes where you put it, and the plot's scrollable area grows to keep it
reachable -- the shape itself does not shrink to fit it in.  What the curve does is unchanged out there -- a shape has to stay a
function of time, so the reader stops following the handle at the segment's
end.

## panel

The panel is the shared frame editor, so the shape can be authored four ways and
not only by dragging: `bars (cheb)`, `bars (fourier)`, `f(x)` and `draw`.  See the
Harmonic Distortion's `panel` and `Convert`, which is the same editor -- a curve
is a one-frame wavetable.

`draw` is the point editor above, and it is exact: the shape is stored as the
points themselves.  The other three are *descriptions*, and what the DSP plays is
a polyline fitted to them -- cubics where they describe the shape in fewer
handles, straight segments where they do not.  Well under a thousandth of the
range either way.

Undo and redo on that toolbar are the CURVE's own, not the project's: a session of
shaping is as many steps as you took from inside and one step from outside.
Opening the panel is not itself a step, and closing it untouched leaves nothing
behind.

**The bar.**  One toolbar, at the top of the panel, and the editor puts its own
tools on it wherever it is drawn: the first button warps the time axis so a short
attack has room, a display aid only; then snap, **1/4** down to **1/128**; then
fit, erase and reset; then the folder and disk, which load and save the shape.
Undo and redo sit at the far left.

Bottom left is what one pass spans, bottom right the pointer's `t` and `v` --
`v` reading -1..1 under `bipolar`.
