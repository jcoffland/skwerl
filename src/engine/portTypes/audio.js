// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {portVal, badRun, allocLanes} from './util.js'


// A channel pair per voice.  The only type anything SUMS -- a mixer adds its
// inputs to each other, an Audio Out and a Voice Sum add the voices together --
// which is what a mono source must not be broadcast into (see VoicePool.voiceMap).
export default {
  name:     'audio',
  lanes:    _CHS_,
  rank:     2,
  voiced:   true,
  summable: true,

  // Not `scaled`: an audio port has no curve and no modulation depth, it
  // carries what it was given -- which is also what lets a same-type transfer
  // ALIAS the source's buffer instead of copying it (see BufferEngine._transfer).
  scaled:   false,
  alias:    true,

  alloc: (voices, alloc) => allocLanes(voices, alloc, _CHS_),

  at: (buf, vo, l) => buf[vo][l],

  readChan: (buf, sv, ch) => buf[sv][ch],
  readOne:  (buf, sv)     => buf[sv][0][0],

  fill(eng, buf, val) {
    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      for (let ch = 0; ch < _CHS_; ch++) buf[vo][ch].fill(val)
    }
  },

  copy(eng, buf, base, at) {
    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const v = at((base[vo] ?? base[0])[0])
      for (let ch = 0; ch < _CHS_; ch++) buf[vo][ch].fill(v)
    }
  },

  acc(eng, dst, src, srcT, cfg, map, srcVoices) {
    const val = portVal(cfg)

    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const sv = eng._srcVoice(vo, map, srcVoices)

      for (let ch = 0; ch < _CHS_; ch++) {
        if (sv < 0) {dst[vo][ch].fill(val); continue}

        // A narrower source drives every channel: one lane spread across the
        // pair, or one value where it has no lane at all
        const lane = srcT.readChan(src, sv, ch, cfg)
        if (lane) dst[vo][ch].set(lane)
        else      dst[vo][ch].fill(srcT.readOne(src, sv, cfg))
      }
    }
  },

  bad(buf, vo, n) {
    for (let ch = 0; ch < _CHS_; ch++)
      if (badRun(buf?.[vo]?.[ch], n)) return true
    return false
  },
}
