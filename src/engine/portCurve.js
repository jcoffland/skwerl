// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The one description of how a port's value maps onto a 0..1 position.  Both
// the controls (portScale) and the DSP (BufferEngine) go through here, so a knob
// and the sound it produces cannot disagree -- they did once, when `ratio` was
// implemented on the control side only and the DSP modulated it linearly.
//
// Three curves:
//
//  - `linear`  position is proportional to the value
//  - `log`     geometric, shifted by 1 so that a min of 0 still leaves a ratio
//  - `ratio`   true geometric; needs min > 0, and takes the shifted form if not
//
// `off` is that shift -- 1 for log, 0 for ratio -- which leaves one geometric
// form, `min * 2^(pos * oct)` offset either side, for both curves.  That is what
// lets a control evaluate it exactly while the DSP goes through LogScaler's
// table for the same answer to within the table's interpolation.


// The scale names meaning linear.  `lin` is what the face editor stores (see its
// SCALES); components declare `linear`.  Absent means linear too.
const LINEAR_NAMES = new Set(['linear', 'lin'])

export const isLinear = scale =>
  scale == undefined || LINEAR_NAMES.has(scale)


// A range defaults only where it is absent.  Not `||`: Compressor's threshold
// declares `max: 0`, which `|| 1` quietly turned into a max of 1.
export const lo = cfg => cfg.min ?? 0
export const hi = cfg => cfg.max ?? 1


// Where a control sits when nothing is driving it: what its fill is drawn from,
// and where `scale` modulation departs from.  Zero wherever the range covers it
// -- a pan centres there, an EQ gain is flat there -- and the bottom of the
// range otherwise, which is what a cutoff or a 0..1 gain rests at.  A port that
// rests at neither says so: a fader in dB rests at silence, not at unity, and a
// rate multiplier rests at 1.
export const rest = cfg =>
  cfg.rest ?? (lo(cfg) <= 0 && 0 <= hi(cfg) ? 0 : lo(cfg))


// Resolve a port config to its curve.  Falls back to linear whenever the
// geometric form has no span to work with, so nothing downstream divides by
// zero or takes the log of it.
export function curve(cfg) {
  const min = lo(cfg)
  const max = hi(cfg)

  if (cfg.scale == 'log' || cfg.scale == 'ratio') {
    const off = cfg.scale == 'log' || min <= 0 ? 1 : 0
    const oct = Math.log2((max + off) / (min + off))

    if (0 < oct && isFinite(oct))
      return {geo: true, min: min + off, max: max + off, off, oct, span: 0}
  }

  return {geo: false, min, max, off: 0, oct: 0, span: max - min}
}


// Where a value sits on its curve, 0..1 for a value inside the range
export function posOf(c, value) {
  if (c.geo) return Math.log2((value + c.off) / c.min) / c.oct
  return c.span ? (value - c.min) / c.span : 0
}


// The value at a position.  Exact -- the DSP uses LogScaler's table instead, to
// avoid a pow() per sample.
export function valueAt(c, pos) {
  if (c.geo) return c.min * Math.pow(2, pos * c.oct) - c.off
  return c.min + pos * c.span
}
