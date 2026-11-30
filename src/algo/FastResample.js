// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {isPowerOfTwo} from './util.js'


// The 4-point cubic Lagrange kernel over taps the caller gathered.  Split out
// because a Sampler's samples are not always in one flat buffer -- a clip too
// long to hold is read page by page (see SampleWindow) -- and the two readers
// must interpolate identically or the same sample sounds different depending on
// how it happens to be stored.
export function lagrange4(s0, s1, s2, s3, frac) {
  const f1 = frac - 1
  const f2 = frac - 2
  const f3 = frac + 1

  const l0 = frac * f1   * f2 / -6
  const l1 = f3   * f1   * f2 /  2
  const l2 = f3   * frac * f2 / -2
  const l3 = f3   * frac * f1 /  6

  return s0 * l0 + s1 * l1 + s2 * l2 + s3 * l3
}


export default class FastResample {
  constructor(size) {
    if (!isPowerOfTwo(size))
      throw TypeError(`Resample size ${size} is not a power of 2`)

    this.size = size
    this.mask = size - 1
  }


  lagrange6(buf, offset) {
    const i    = Math.floor(offset)
    const f    = offset - i
    const mask = this.mask // Assuming power-of-two mask for speed

    // 6-point window centered around the fractional gap
    const s0 = buf[(i - 2) & mask]
    const s1 = buf[(i - 1) & mask]
    const s2 = buf[(i + 0) & mask]
    const s3 = buf[(i + 1) & mask]
    const s4 = buf[(i + 2) & mask]
    const s5 = buf[(i + 3) & mask]

    // Pre-calculate offsets
    const f1  = f - 1
    const f2  = f - 2
    const f3  = f - 3
    const f_1 = f + 1
    const f_2 = f + 2

    // Lagrange Basis Functions (Optimized)
    // The denominators are: 5!, 4!*1!, 3!*2!, 2!*3!, 1!*4!, 5!
    const c0 = -(f_1 * f   * f1 * f2 * f3) / 120
    const c1 =  (f_2 * f   * f1 * f2 * f3) / 24
    const c2 = -(f_2 * f_1 * f1 * f2 * f3) / 12
    const c3 =  (f_2 * f_1 * f  * f2 * f3) / 12
    const c4 = -(f_2 * f_1 * f  * f1 * f3) / 24
    const c5 =  (f_2 * f_1 * f  * f1 * f2) / 120

    return s0 * c0 + s1 * c1 + s2 * c2 + s3 * c3 + s4 * c4 + s5 * c5
  }


  lagrange4(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1   = Math.floor(offset) & mask
    const i0   = (i1 - 1) & mask
    const i2   = (i1 + 1) & mask
    const i3   = (i2 + 1) & mask

    return lagrange4(buf[i0], buf[i1], buf[i2], buf[i3], frac)
  }


  cubic(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1 = Math.floor(offset) & mask
    const i0 = (i1 - 1) & mask
    const i2 = (i1 + 1) & mask
    const i3 = (i2 + 1) & mask

    const s0 = buf[i0]
    const s1 = buf[i1]
    const s2 = buf[i2]
    const s3 = buf[i3]

    const v1 = 0.5 * (s2 - s0)
    const v2 = s0 - 2.5 * s1 + 2 * s2 - 0.5 * s3
    const v3 = 0.5 * (s3 - s0) + 1.5 * (s1 - s2)

    return ((v3 * frac + v2) * frac + v1) * frac + s1
  }


  linear(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1 = Math.floor(offset) & mask
    const i2 = (i1 + 1) & mask

    const s1 = buf[i1]
    const s2 = buf[i2]

    return s1 + frac * (s2 - s1)
  }


  allpass(buf, offset, last) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1 = Math.floor(offset) & mask
    const i2 = (i1 + 1) & mask

    const s1 = buf[i1]
    const s2 = buf[i2]

    // The pair is (a*s2 + s1), so the base delay is buf[i2]'s -- one sample
    // NEWER than i1 -- and what the allpass has to make up is the distance back
    // from there, 1 - frac.  The classic (1-f)/(1+f) at f = 1 - frac.  Taking
    // f = frac instead put the head out by 1 - 2*frac samples, right only at
    // half a sample, and reversed its direction of travel within every sample.
    const a  = frac / (2 - frac)
    return a * s2 + s1 - a * last
  }


  raw(buf, offset) {return buf[Math.floor(offset) & this.mask]}


  extreme(buf, offset, length) {
    let extreme = 0

    for (let i = 0; i < length; i++) {
      const val = buf[(i + offset) & this.mask]
      if (Math.abs(extreme) < Math.abs(val)) extreme = val
    }

    return extreme
  }
}