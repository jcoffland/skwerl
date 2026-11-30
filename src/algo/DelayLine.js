// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {isPowerOfTwo} from './util.js'


export default class DelayLine {
  constructor(size = 4096) {
    if (!isPowerOfTwo(size))
      throw TypeError(`DelayLine size ${size} is not a power of 2`)

    this.buffer = new Float32Array(size)
    this.ptr    = 0
    this.size   = size
    this.mask   = size - 1
  }


  process(x, samples) {
    this.buffer[this.ptr] = x
    const ptr = (this.ptr - samples + this.size) & this.mask
    this.ptr  = (this.ptr + 1) & this.mask
    return this.buffer[ptr]
  }
}
