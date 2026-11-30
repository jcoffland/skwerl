// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The RBJ shelf's slope term, shared by the two filters and by the view that
// draws them.  It lives here because all three need the same answer and a copy
// that drifts is a filter whose curve is not what you hear.
//
// `res` on a shelf is RBJ's slope parameter S, and the term is
//
//   alpha = sin(w)/2 * sqrt( (A + 1/A) * (1/S - 1) + 2 )
//
// The argument falls with S and reaches ZERO at S = 1 / (1 - 2/(A + 1/A)) --
// 1.90 at 24dB of gain, 6.87 at 10dB, out of reach below about 8dB.  At zero
// the shelf's a0 and a2 are identical, so the poles sit exactly ON the unit
// circle: an undamped resonator at the corner.  Measured before this was
// bounded, an impulse into `hs` 1kHz +24dB `res` 10 peaked at 15.6 and was
// still at 3.8 twenty seconds later, finite the whole way, so the NaN backstop
// never saw it.
//
// Two things follow from that, and both are here.

export const RES_MAX = 10                       // the `res` port's maximum
const MIN_ARG = 1 / (RES_MAX * RES_MAX)         // ...as a floor on the argument
const LN_RMAX = Math.log(RES_MAX)

// One: the floor.  MIN_ARG is the argument for which alpha equals what a BELL
// gets at the top of the same knob, so the steepest shelf is as resonant as the
// steepest bell and no more.  Over the whole (mode, freq, gain, res) grid the
// ports allow that holds the poles at 0.99993 rather than 1.0.
//
// Two: the map.  The usable top of S depends on the gain, so the knob is a
// fraction of what the gain allows rather than S itself.  Below 1 -- a shelf
// that is still monotonic -- it IS S, as it always was.  Above it, the travel
// to RES_MAX is spread geometrically over what is left, which suits a log
// knob.  `e` is exactly 1 wherever the gain leaves the whole range usable
// (under 7.9dB), so there the map is the identity and nothing changes.
export const shelfExp = k =>
  Math.log(Math.min(RES_MAX, k / (k + MIN_ARG - 2))) / LN_RMAX

// `k` is A + 1/A and `e` is shelfExp(k) -- both follow gain alone, so a caller
// with a settled gain lifts them out of its sample loop (see SVF.processEQ)
export const shelfSlope = (k, e, res) =>
  Math.sqrt(Math.max(MIN_ARG,
    k * (1 / (res <= 1 ? res : Math.pow(res, e)) - 1) + 2))
