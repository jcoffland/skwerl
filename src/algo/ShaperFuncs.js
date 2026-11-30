// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {LUT} from './util.js'

const _lutTanh = new LUT(Math.tanh, -1, 1)


const _lutErf = new LUT(x => {
  const s = 0 <= x ? 1 : -1
  const a = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * a)
  const y = 1 - (((((1.061405 * t - 1.453152) * t) + 1.421413) * t
            - 0.284496) * t + 0.254829) * t * Math.exp(-a * a)
  return s * y
}, -1, 1)


const _lutSig = new LUT(x => (1 / (1 + Math.exp(-x * 5)) - 0.5) * 2, -1, 1)
const _lutSin = new LUT(x => Math.sin(x * Math.PI * 0.5), -1, 1)


export default class ShaperFuncs {
  hardClip(x) {return Math.max(-1, Math.min(1, x))}
  rectify (x) {return 0 < x ? x : 0}
  tanh    (x) {return _lutTanh.get(x) * 1.313}
  erf     (x) {return _lutErf .get(x) * 1.187}
  softSign(x) {return x / (1 + Math.abs(x))}
  sigmoid (x) {return _lutSig.get(x)}
  sine    (x) {return _lutSin.get(x)}


  cubic(x) {
    x = this.hardClip(x)
    return 1.5 * x - 0.5 * x ** 3
  }


  fold(x) {
    return 2 * Math.abs(2 * (x / 4 + 0.25 - Math.floor(x / 4 + 0.75))) - 1
  }


  tube(x) {
    const bias = 0.1
    const xB   = x + bias
    const lim  = xB < -1 ? -1 : (1 < xB ? 1 : xB)

    return this.cubic(lim) - this.cubic(bias)
  }
}
