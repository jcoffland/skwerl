A drawn curve on a signal: x is what came in, y is what goes out.  The
diagonal is identity, so a fresh Map does nothing.

It reads its shape against the signal rather than a clock, so it remaps
a modulator rather than producing one.  A signal node, not audio: use
Shaper for a waveform, where four of its ten curves oversample and a
remap need not.

Settle `bipolar` first: the curve is drawn over **0..1** both ways, so a
signal swinging either side of zero must be folded onto it.

## input.signal

The signal to remap, read against the curve's horizontal axis: **0..1**,
or **-1..1** under `bipolar`, clamped rather than wrapped.

A signal port, so an audio source wired here contributes its left
channel only.

## input.mix

Blend between the input and the mapped value; **0** bypasses the curve.

Between there and **100%** the shape is averaged with the diagonal,
flattening a steep curve towards identity.

## input.bipolar

Folds a **-1..1** signal onto the curve's **0..1** axis and unfolds the
result, so its middle is zero and its halves the signal's two sides.

Off, everything negative is clamped at the left edge.  An envelope or a
phase is unipolar, an LFO or a pitch bend is not.

## output.signal

The remapped signal, with `mix` already in it: **0..1**, or **-1..1**
under `bipolar`, for an input inside that range.  Below **100%** an
out-of-range input carries its own excess through.

## state.cursor

The shape, and where the signal is sitting on it; both axes **0..1**.

- **Drag** a point to move it, a handle to bend a segment.
- **Click** empty space to add one, right-click or Del removes one.

The cursor is one vertical line per sounding voice, sampled about **15**
times a second: on anything fast it strobes single values rather than
the path between them.

Given room this is the editor, smaller a thumbnail.
