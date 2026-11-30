// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {portVal, flagged} from './util.js'


// One value per voice for the whole block.  A component may read `.constant` to
// hoist per-sample work it would otherwise redo 128 times for the same answer;
// a scalar source is constant by construction.
export default {
  name:   'scalar',
  lanes:  0,
  rank:   0,
  voiced: true,
  scaled: true,

  alloc: (voices, alloc) => flagged(alloc(voices)),

  // No lane: one value is not a block, and whoever wants it per sample fills
  // its own with `readOne`.
  readChan: () => null,
  readOne:  (buf, sv) => buf[sv],

  fill(eng, buf, val) {
    for (let vo = 0; vo < eng.voices.length; vo++)
      if (eng.voices[vo].active) buf[vo] = val
  },

  copy(eng, buf, base, at) {
    for (let vo = 0; vo < eng.voices.length; vo++)
      if (eng.voices[vo].active) buf[vo] = at((base[vo] ?? base[0])[0])
  },

  acc(eng, dst, src, srcT, cfg, map, srcVoices, base) {
    const {one, oneAt} = eng._scaler(cfg)

    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const sv = eng._srcVoice(vo, map, srcVoices)
      const b  = base && (base[vo] ?? base[0])
      const x  = 0 <= sv ? srcT.readOne(src, sv, cfg) : 0

      // A scalar port is one value a block, so it takes the base's first
      // sample -- which is the knob position for this block
      if (b)           dst[vo] = oneAt(x, b[0])
      else if (sv < 0) dst[vo] = portVal(cfg)
      else             dst[vo] = one(x)
    }

    if (cfg._subscribed) {
      const pub = eng._pub(cfg)
      for (let vo = 0; vo < eng.voices.length; vo++)
        pub[vo + 1] = eng.voices[vo].active ? dst[vo] : NaN
    }
  },

  bad: (buf, vo) => !isFinite(buf[vo]),
}
