// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {SVF_TYPES} from '../algo/SVF.js'
import {bandParams, bandDb, FMIN, FMAX} from '../algo/svfMag.js'

// A module of its own, and not part of eqFile.js, because this reaches the DSP
// for its band maths: `algo/SVF.js` is written against the build's `_BLOCK_` and
// `_CHS_` constants, and eqFile is imported by mediaSave -- which a test loads
// straight out of src/, where those constants do not exist.  Keeping the two
// apart means the format can be read anywhere and only the drawing needs a
// built tree.

// What a setting LOOKS like: its bands summed in dB at `cols` points across the
// audible range, and the widest excursion in it.  Used by the library preview,
// which draws this rather than running the filter maths itself -- and so gets to
// cache having done it once (see mediaPreview.js).
//
// `shift` is folded in, since it moves where every band IS.  `trim` and `mix`
// are not: they are levels and this is a response, which keeps it the same line
// the component's own view draws.
//
// A band whose type this build has never heard of is left out rather than drawn
// as something else -- a preview that is confidently wrong is worse than one
// with a band missing.
export function eqCurve(settings, cols = 160) {
  const shift = Math.pow(2, (+settings?.shift || 0) / 12)

  const bands = (Array.isArray(settings?.bands) ? settings.bands : [])
    .filter(b => SVF_TYPES.includes(b?.type))
    .map(b => bandParams(b.type, Math.max(1, (+b.freq || 1000) * shift),
      Math.max(0.05, +b.res || 1), +b.gain || 0))

  const db  = new Float32Array(cols)
  let range = 0

  for (let i = 0; i < cols; i++) {
    const f = FMIN * Math.pow(FMAX / FMIN, i / (cols - 1))
    let sum = 0

    for (const p of bands) sum += bandDb(p, f)
    db[i]  = sum
    range  = Math.max(range, Math.abs(sum))
  }

  return {db, range, bands: bands.length}
}
