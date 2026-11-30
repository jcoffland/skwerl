// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class LogScaler {
  constructor(tableSize = 2048) {
    this.tableSize = tableSize
    this.log2Table = new Float32Array(tableSize + 1)

    // Populate the table for exactly one octave: [2^0, 2^1]
    for (let i = 0; i <= tableSize; i++)
      this.log2Table[i] = Math.pow(2, i / tableSize)
  }


  scale(signal, val, mod, min, max, octaves = Math.log2(max / min)) {
    // Calculate modulated normalized position (0 to 1)
    let combined = val + (signal * mod)
    if      (combined < 0) combined = 0
    else if (1 < combined) combined = 1

    // Map to total octave shift
    const totalOctaves = combined * octaves
    const octFloor     = totalOctaves | 0
    const fraction     = totalOctaves - octFloor

    // Table Lookup with Linear Interpolation
    const tablePos = fraction * this.tableSize
    const idx      = tablePos | 0
    const fr       = tablePos - idx

    const y0     = this.log2Table[idx]
    const y1     = this.log2Table[idx + 1]
    const lookup = y0 + fr * (y1 - y0)

    // Combine: min * 2^fraction * 2^octFloor
    return min * lookup * (1 << octFloor)
  }


  /**
   * Processes a block of modulation data.
   * @param {Float32Array} output - The array to write results into
   * @param {Float32Array} modSignal - The -1 to 1 input signal
   * @param {number} val - The base knob value (0 to 1)
   * @param {number} mod - The modulation depth (-1 to 1)
   * @param {number} min - The range minimum (e.g., 20 or 0.001)
   * @param {number} max - The range maximum (e.g., 20000 or 8.0)
   */
  process(output, modSignal, val, mod, min, max,
      octaves = Math.log2(max / min)) {

    for (let i = 0; i < _BLOCK_; i++)
      output[i] = this.scale(modSignal[i], val, mod, min, max, octaves)
  }
}
