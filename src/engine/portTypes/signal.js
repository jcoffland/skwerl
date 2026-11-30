// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {portVal, badRun, allocLanes} from './util.js'


// One value per sample per voice: a control signal, and the shape most ports
// are.
export default {
  name:   'signal',
  lanes:  1,
  rank:   1,
  voiced: true,
  scaled: true,

  alloc: (voices, alloc) => allocLanes(voices, alloc, 1),

  at: (buf, vo) => buf[vo],

  // How another type reads this one.  A signal has one lane, so the channel
  // asked for makes no difference.
  readChan: (buf, sv) => buf[sv],
  readOne:  (buf, sv) => buf[sv][0],

  fill(eng, buf, val) {
    for (let vo = 0; vo < eng.voices.length; vo++)
      if (eng.voices[vo].active) buf[vo].fill(val)
  },

  copy(eng, buf, base, at, still) {
    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const b = base[vo] ?? base[0]

      // A knob that is not moving is one position, and the value at one
      // position is one value: `valueAt` on a geometric curve is a pow, and
      // this ran 128 of them a block to write the same number 128 times -- on
      // every face knob in the patch, which is most of the components in one
      // (see BufferEngine._fold).
      if (still) buf[vo].fill(at(b[0]))
      else for (let i = 0; i < _BLOCK_; i++) buf[vo][i] = at(b[i])
    }
  },

  acc(eng, dst, src, srcT, cfg, map, srcVoices, base) {
    const {one, block, atBase} = eng._scaler(cfg)

    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const sv   = eng._srcVoice(vo, map, srcVoices)
      const b    = base && (base[vo] ?? base[0])
      // An audio source drives a signal input from its left channel; a scalar
      // one has no block at all and says so
      const lane = 0 <= sv ? srcT.readChan(src, sv, 0, cfg) : null

      // Where the base is a signal the whole port is per sample, source held
      // at one value or not -- the base is moving under it
      if (b)
        atBase(dst[vo], b,
          sv < 0 ? null : lane ?? srcT.readOne(src, sv, cfg))
      else if (sv < 0) dst[vo].fill(portVal(cfg))
      else if (lane)   block(dst[vo], lane)
      else             dst[vo].fill(one(srcT.readOne(src, sv, cfg)))
    }

    if (cfg._subscribed) {
      const pub = eng._pub(cfg)

      for (let vo = 0; vo < eng.voices.length; vo++) {
        if (!eng.voices[vo].active) {pub[vo + 1] = NaN; continue}

        // 1-pole low-pass at ~10Hz, per voice.  A voice that has just started
        // takes the value outright rather than sliding up from a NaN.
        const was = pub[vo + 1]
        const s   = dst[vo][0]
        pub[vo + 1] = isFinite(was) ? was + 0.15 * (s - was) : s
      }
    }
  },

  bad: (buf, vo, n) => badRun(buf?.[vo], n),
}
