A distortion curve authored as harmonics, and a whole document of them.

Bar *k* of the editor is harmonic *k*, for a full-scale sine going in -- so a
curve is built by asking for the harmonics you want.  A frame can also be typed
as an expression in `x`, drawn by hand, or hold captured samples.

The document holds up to **256** frames.  `index` sweeps them the way an
oscillator sweeps a wavetable; `series` chains them instead.

The face shows one view of it and nothing else: the table in `scan`, the combined
curve in `series`.  Open the panel to author a frame.

`drive` is the amount.  The curve spans **-1** to **+1** and holds past either
end, so how hard the signal is pushed into it is the whole of how much this
distorts.

The character controls are what stops it sounding like a table: `bias` for
asymmetry, `surge` for transient overshoot, `hyst` for memory.

## input.audio

The audio to distort.  Both channels go through the same curve on their own
state.

## input.drive

Level into the curve, **-24dB** to **+48dB**.

The curve reaches its ends at an input of **1**, so a full-scale signal at
**0dB** is already at the limit and every dB past that pushes further into the
clamp.  Smoothed over about **10ms**.

## input.trim

Make-up level after the curve.  See `link`, which walks it down as `drive`
goes up.

## input.mix

Distorted against clean, **0** to **100%**.  The clean side is the input itself
with no `drive` on it, delayed to match what `os` costs -- so a partial mix is a
blend and never a comb.

## input.index

Which frame of the document is read, **0** at the first and **100%** at the last.
Between two frames the curves are interpolated, so this is a continuous sweep and
not a switch.

The same port and the same gesture as a wavetable oscillator's `index`, because
it is the same document underneath.

In `series` mode it does nothing -- every frame is read there.

Not the frame the editor is *on*: automating this would otherwise drag the
selection around while you work.

## input.bias

DC offset into the curve, **-1** to **+1**.  Shifts the operating point off
centre, which is what makes even harmonics out of a symmetric curve.

Leaves an offset behind; `dc` is what removes it.  The dot on the curve is this,
and it can be dragged.

Smoothed over **10ms**, like `drive` and `trim`: moving the operating point
moves the output with it, so a jump straight to a new value would click.

## input.surge

How long a transient is allowed to overshoot before the clamp catches it, up to
**50ms**.  **0** is off.

A rise in level relaxes the curve toward linear and it tightens back over this
time, so a hit arrives before the distortion does.

## input.hyst

How much hysteresis, **0** to **100%**.  At **0** the curve is memoryless and
the model does not run at all.

Past that, the output depends on where the signal has *been* as well as where it
is: the curve opens into a loop, which is what tape and transformers do.  Needs
`os` at **4x** or better -- the model is not stable below it -- and it is the
most expensive thing here by a wide margin.

Not available in `series` mode: the model needs one curve and a chain has none.

## input.coerce

How wide the hysteresis loop opens, **0** to **100%**.  Low is a colouration;
high is a saturation with a long memory.

**0** is a hint of memory rather than none -- the model degenerates below a
certain loop width and the floor is there to keep it out of that.  `hyst` is what
bypasses it, and there it does not run at all.

## input.norm

Auto-normalize: track the input's level, squash it so the curve is always hit
the same way, and put the level back afterwards.

Quiet parts and loud parts then get the same amount of distortion while the
output keeps its dynamics.  What makes a single-harmonic curve exact -- see
`state.harm`.

## input.dc

Remove the offset that `bias` and every asymmetric curve leave behind.  A
highpass at **10Hz**; on by default.

## input.link

Subtract `drive` from `trim`, so pushing the curve harder does not also make it
louder.  One direction only.

## input.mode

What the frames do together:

- `scan` -- `index` sweeps them in order, like a wavetable position.
- `series` -- every frame chained, one into the next.

`scan` costs one table read per sample whatever the frame count, since a mix of
curves is a mix of their coefficients.  `series` reads once per frame, and that
is what it is *for*: chaining two 32-harmonic curves reaches **1024** harmonics,
which no single frame can hold.

There is no parallel mix mode, because a parallel mix is not a mode.  Half of one
curve plus half of another is itself a set of bars, so it is one frame -- edit
its harmonics and you are already there.

A stage in `series` has no gain of its own for the same reason: a frame's bars
are not normalized, so how hard a stage is driven is part of its shape.

## input.os

Oversampling: **1x** to **16x**.

A curve with any bend in it puts harmonics past Nyquist, and what does not fit
folds back as inharmonic noise -- so **1x** is for a curve doing almost nothing.
**2x** is the default, **4x** the floor for `hyst`, and **8x** where a hard
clipper or a wavefolder stops sounding gritty in the wrong way.

Costs latency: **16** samples at **2x** up to **23** at **16x**, taken off the
clean side of `mix` too so the blend stays aligned.

## output.audio

The distorted audio.

## state.curve

The one view on the face, and it shows the document as it is being *read* -- so
which picture it is depends on `mode`.

In `series`, or with a single frame: the **combined curve**, per sounding voice.
Every frame is chained there, so no one of them resembles what the signal goes
through, and this is the only thing that says what does.

- The dashed diagonal is no distortion; how far the curve leaves it is how much.
- The shaded band is where the signal sat last block.
- Drag the orange dot to set `bias`; double-click it to zero.

A curve only does something in the part of it the signal reaches, which is what
the band is read for.

With `hyst` up, the trace separates into a loop -- the model is swept both ways
rather than sampled, so the two halves part company exactly where there is
memory to show.

In `scan` with more than one frame: the **table**, every frame drawn as a curve
receding back, with the one each voice is reading picked out in front.  There the
combined curve would only be whichever frame `index` landed on, and what is worth
seeing is the shapes it sweeps through.

A transfer curve *is* a single-cycle waveform -- `T_k(cos t) = cos kt` -- so this
is the same picture a wavetable oscillator draws, of the same kind of document.

The folder loads one -- in the corner of the view on the face, on the panel's
toolbar otherwise, where the disk saves one.  The gallery **auditions** as the selection moves
-- each document is put into the patch and heard, and the one that was there
comes back if nothing is picked -- which is how the shipped settings are worth
browsing rather than opening one at a time.  A `.wav` export is the panel's, and
it keeps the shapes and loses every description behind them.

The table has no `drive`, `bias` or hysteresis in it: those belong to the reading
and not to the shapes.  Switch to `series`, or open the panel, to see them.

## state.harm

The selected frame's curve, as one signed bar per harmonic.  Bar 1 is the
fundamental, so a fresh frame is bar 1 alone -- the identity, and no distortion.

In the panel, not on the face: a bar grid is a read-only thumbnail until its box
is bigger than a component's, so on a face it could only ever be a picture of an
editor.

- Drag to set a bar; Shift to sweep a run of them.
- Right-drag to clear.

The transforms are on the toolbar rather than inside the grid, since they act on
the frame and not on the row: see `panel`.

Exact for a **0dB** sine going in: at that level, one bar at **1** is one
harmonic and nothing else, which is what `norm` exists to guarantee.  Anything
else in, or any other level, makes other harmonics too.

The row runs to **2** with a mark at **1**, because a curve that stays inside
**±1** still needs bars past it -- the classic polynomial clipper is
**1.125** of the fundamental.

32 bars cannot make a corner.  A moderate clipper rings well under **1%** at the
knee and something near a square wave rings about **10%**; `∿` is the trade for
it.

A frame authored some other way -- an expression, a drawn shape, or captured
samples -- is shown here as its 32-bar projection, and *dragging* a bar replaces
that description with these bars.  That is where the ripple arrives, and it is why
the frame plot beside the bars names the mode it is really in.  Undo puts the
description back.

Edits are crossfaded in over about **8ms**, so a drag is heard as it is made
rather than as a row of clicks.

### The two bases

`bars` has a basis, and the toolbar says which:

- `cheb` -- signed Chebyshev bars, described above.  No phase row.
- `fourier` -- an amplitude row and a phase row, which is a *waveform*.

They are two different curves on the same axis, so switching between them
re-analyzes the shape and is lossy the same way a mode switch is.

There is no phase on `cheb` because there is nowhere for one to go: a function of
`x` covers only half a cycle and the other half is its mirror, which forces the
series to be cosines.  A phase makes the two halves differ, which in x-terms is a
different output on the way up than on the way down -- a loop rather than a
function.  That is `hyst`, not a bar row.

`fourier` is therefore the basis for a shape read as a *waveform*, which is what
the same document is to a wavetable oscillator.  A distortion still reads one as a
transfer curve, and gets whatever curve that waveform makes: the document says
what a shape is and never how it is read.

Phase is in turns, **0** a sine and **0.25** a cosine -- the convention the
Harmonics component uses. Unlike that component, nothing here is
peak-normalized: a frame's amplitude is part of its shape.

## panel

The panel shows **one** picture at a time, and two buttons on the toolbar say
which:

- `Wave` -- the whole document, as the signal reads it.  See `state.curve`.
- `Frame` -- one frame, with its own toolbar, its own plot and its bars beneath.

The frame you are editing is often not one the signal is reading -- in `series`
every frame is read and the combined curve looks like none of them, and in `scan`
the index may be nowhere near it -- so the frame plot is on the same axes as the
combined curve and the two can be held against each other.

**One toolbar**, and everything on it belongs either to the whole document or to
the frame being worked on.  `File` opens, saves and exports; see `Files`.

With `Frame` up, the rest appears: which frame, `+` to add one, `×` to drop it,
the convert menu, and -- in the Chebyshev basis -- `Curve`.  Undo and redo are at
the far end, and their tooltips say what they would undo.

Moving between frames is *not* an edit and takes no undo step.  It persists, so a
component opens where you left it.

It is the same editor the library opens a wavetable in, so the frames behave the
same in both places.  See `Files`.

There is no preset menu.  The built-in settings are documents in the shipped
library, opened through `File` like anything else: **Wavetables ▸ distortion** for
these, **Wavetables ▸ curves** for the classic transfer shapes one frame at a
time.  Both are there whichever component is loading, because both are the same
kind of file.

### Convert

How this frame is authored, and switching it is a *conversion* rather than a view
change -- which is why it is a menu and not a row of buttons:

- `bars (cheb)` -- signed Chebyshev bars.  No phase row.
- `bars (fourier)` -- an amplitude row and a phase row, which is a waveform.
- `f(x)` -- an expression in `x`.
- `draw` -- handles dragged on the plot itself.

Every switch *replaces* the description, and every one of them loses something:
there is no expression that stands for a bag of bars, and bars are only the
projection of an expression.  One undo step either way, and the tooltip on undo
says which.

A fifth mode, `samples`, is what an imported `.wav` frame already is -- the
toolbar says so when a frame is one -- but it is not offered as a target.
Converting to it costs more space and gives back a frame nothing can edit, which
is not a trade anyone would pick.

`+` offers the same list: a new frame is a copy of this one unless you say what it
should be.

`draw` is the same editor a Curve, a Map and an Automation lane use, and a frame
in that mode stores the same shape they do: a `.skwerl-curve` dropped on the plot
keeps its corners, where the same file dropped on the bars is analyzed into them.
The two default handles are the identity, so a drawn frame starts at unity gain.

`Curve` is the transforms: flip the polarity, mirror `x`, keep the odd or even
half, soften, and bend toward either end.  Each is a closed form in the
*Chebyshev* coefficients, so none of them loses anything -- and the menu is only
there in that basis.

An expression has exactly **three variables**:

- `x` -- the input, **-1** to **+1**, which is the axis the shape is drawn on.
- `m` -- where this frame sits, **0** at the first frame and **1** at the last.
- `i` -- the frame's index itself, **0** upward.

`m` is what makes one expression a whole sweep rather than one shape:
`tanh((1 + 20*m)*x)` walks from a hint to a wall across however many frames there
are, and `→ all` puts the line on every frame at once.  Nothing is baked per
frame and the line stays editable.

`i` is for the lines `m` cannot express, because no arithmetic on a normalized
position can recover a count: `sin(tau*(i+1)*(x+1)/2)` is harmonic *i+1* per
frame, and `i % 3` picks every third one.

`→ all` is there whenever there is more than one frame, and it takes what is
*typed* -- so type a line and press it, without committing the field first.

Also available: `pi`, `e`, `tau`, and `sin cos tan asin acos atan atan2 sinh cosh
tanh exp log log2 log10 sqrt cbrt abs sign floor ceil round trunc min max pow
hypot clamp sinc`.  `clamp(x)` defaults to **-1**, **+1**.

There is no `eval` behind it: a project file carries the text, and a policy that
allowed eval would be the wrong price for a maths field.

## Files

`.skwerl-wt` is the document: the frames, and nothing about how they are read.
Open and save it from `File`, or drop one on the view.

Because it says nothing about the reading, the same file is a Skwerl wavetable --
a wavetable oscillator's frames and a distortion's curves are the same document
under two interpretations.  Drop one on a Wavetable and it plays as a wavetable.
What it stores is the *descriptions*: the bars, the expression, or samples where a
shape was captured.

It lives under **Wavetables** in the library, beside the `.wav` tables, because
they are the same thing to go looking for.  Selecting one there opens it in an
editor of its own -- the same views and the same frame toolbar, with its own undo
and its own save.

`.wav` is Serum interop.  A `.wav` can hold nothing but samples, so:

- **opening** one gives a frame of `samples` per frame in the table.
- **exporting** keeps every shape and loses every description behind it.

Opening as samples is exactly why that mode exists: a wavetable's harmonics run
well past the 32 a bar row holds, so projecting one onto bars would throw away
most of what makes it a wavetable.  Exporting is the reverse loss -- the **3** in
`tanh(3*x)` does not come back.

So a `.wav` is what you hand to another synth, and a `.skwerl-wt` is what you
keep.  There is no separate settings file: a preset names ports, so a file of one
would be portable nowhere, and the shapes are the part worth moving between
patches.
