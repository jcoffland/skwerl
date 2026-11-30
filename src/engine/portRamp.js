// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {curve, posOf} from './portCurve.js'
import {portVal} from './portTypes/util.js'
import {portType} from './portType.js'

// A control's value arrives once per UI event, and a port held at it for whole
// blocks steps every time it moves -- a zipper wherever a small change moves
// the sound a lot, a wavetable's index most of all.  So a control that moves
// continuously asks for a ramp: `ms` is how long to take reaching the new
// value, which the UI measures as the gap since its last one (see
// AudioEngine.sendValue).  A step asks for none and lands as it always has.
//
// The ramp runs along the port's travel, as the control does, from wherever
// the port has got to -- a value arriving mid-ramp turns it rather than
// restarting it from the old setting.  It aims at `cfg.value` as it stands each
// block, so a command that sets the value meanwhile retargets it.
//
// Only a `signal` port: a scalar is one value per voice per block, with no
// samples to spread a ramp over.
export function rampTo(cfg, value, ms) {
  const r = cfg._ramp

  if (0 < ms && cfg.min < cfg.max && portType(cfg) == 'signal') {
    const from = r ? r.last : posOf(curve(cfg), portVal(cfg))

    cfg._ramp = {from, last: from, ms, n: 0, t: 0, blk: -1,
      base: r?.base ?? Object.assign([new Float32Array(_BLOCK_)],
        {constant: false})}

  } else if (r) delete cfg._ramp

  cfg.value = value
}


// The ramp's positions for block `blk`, as a base -- `[positions]`, not
// constant (see BufferEngine._copy) -- or null where there is none.  Worked
// out once a block however many readers the port has, and dropped once it
// lands, which leaves the port constant again.
export function rampBase(cfg, blk, rate) {
  const r = cfg._ramp
  if (!r) return null
  if (r.blk == blk) return r.base

  if (!r.n) r.n = Math.max(1, Math.round(r.ms * rate / 1000))
  if (r.n <= r.t) {
    delete cfg._ramp
    return null
  }

  const b    = r.base[0]
  const to   = posOf(curve(cfg), portVal(cfg))
  const from = r.from

  for (let s = 0; s < _BLOCK_; s++) {
    const k = (r.t + s + 1) / r.n
    b[s] = k < 1 ? from + (to - from) * k : to
  }

  r.last = b[_BLOCK_ - 1]
  r.t   += _BLOCK_
  r.blk  = blk

  return r.base
}
