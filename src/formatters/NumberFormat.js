// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'


export default class NumberFormat extends Formatter {
  constructor(signed = false, float = true, suffix = '') {
    super()
    this.signed   = signed
    this.float    = float
    this.suffix   = suffix

    let pat = '((\\d+(\\.\\d+)?)|(\\.\\d+))'
    if (signed) pat = '[+-]?' + pat
    pat += '\\s*[mkMGT]?' + (suffix ? `(${suffix})?` : '')

    this.regex = new RegExp(pat, 'i')

    // Threshold, Multiplier, Label, Precision
    this._scales = [
      [1e0  - 5e-4, 1e3,   'm', 0],
      [1e1  - (float ? 5e-2 : 5e-1), 1e0, '', float ? 1 : 0],
      [1e3  - 5e-1, 1e0,   '',  0],
      [1e5  - 5e1,  1e-3,  'k', 1],
      [1e6  - 5e2,  1e-3,  'k', 0],
      [1e8  - 5e4,  1e-6,  'M', 1],
      [1e9  - 5e5,  1e-6,  'M', 0],
      [1e11 - 5e7,  1e-9,  'G', 1],
      [1e12 - 5e8,  1e-9,  'G', 0],
      [1e14 - 5e10, 1e-12, 'T', 1],
      [Infinity,    1e-12, 'T', 0],
    ]
  }


  _format(value) {
    if (!this.float) value = Math.round(value)
    if (!value) return [0, '']

    for (let scale of this._scales)
      if (value < scale[0])
        return [(value * scale[1]).toFixed(scale[3]), scale[2]]
  }


  format(value) {
    const sign = Math.sign(value)
    let [str, suffix] = this._format(sign < 0 ? -value : value)
    if (sign < 0) str = '-' + str

    suffix += this.suffix
    if (suffix) str += ' ' + suffix

    return str
  }


  parse(s) {
    s = String(s).trim()

    if (this.suffix && s.toLowerCase().endsWith(this.suffix.toLowerCase()))
      s = s.substr(0, s.length - this.suffix.length)

    const value = parseFloat(s)

    if (s.endsWith('m')) return value * 1e-3
    if (s.endsWith('k')) return value * 1e3
    if (s.endsWith('M')) return value * 1e6
    if (s.endsWith('G')) return value * 1e9
    if (s.endsWith('T')) return value * 1e12

    return value
  }


  valid(s) {return this.regex.test(s)}
}