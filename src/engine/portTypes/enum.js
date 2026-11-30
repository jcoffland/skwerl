// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One string for the component, however many voices it runs.  Not a buffer at
// all: it is resolved into `ins[port]` as a plain value, which is why it is the
// one type that stays out of `auto` -- nothing produces one, so nothing could
// resolve to it.
export default {
  name:   'enum',
  lanes:  0,
  rank:   -1,
  voiced: false,
  scaled: false,

  alloc: () => undefined,

  readChan: () => null,
  readOne:  () => 0,

  fill(eng, buf, val, cfg) {buf.value = val ?? cfg.default},

  acc(eng, dst, src, srcT, cfg) {
    if (srcT.name == 'enum') return dst.value = src

    // A numeric source picks a choice by position: voice 0's, since an enum is
    // one value for the whole component and not one per voice.
    const n   = cfg.choices.length
    const idx = Math.max(0, Math.min(n - 1,
      Math.floor(srcT.readOne(src, 0, cfg) * n)))

    dst.value = cfg.choices[idx] ?? null
  },

  bad: buf => typeof buf != 'string',
}
