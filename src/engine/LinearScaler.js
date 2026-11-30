// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class LinearScaler {
  scale(signal, val, mod, min, max) {
    // Calculate modulated normalized position (0 to 1)
    let combined = val + (signal * mod)

    // Clamp (Fastest method for JIT)
    if      (combined < 0) combined = 0
    else if (1 < combined) combined = 1

    // Simple Linear Mapping: min + (normalized * range)
    return min + (combined * (max - min))
  }


  /**
   * Processes a block of modulation data linearly.
   * @param {Float32Array} output - The array to write results into
   * @param {Float32Array} modSignal - The -1 to 1 input signal
   * @param {number} val - The base knob value (0 to 1)
   * @param {number} mod - The modulation depth (-1 to 1)
   * @param {number} min - The range minimum
   * @param {number} max - The range maximum
   */
  process(output, modSignal, val, mod, min, max) {
    for (let i = 0; i < _BLOCK_; i++)
      output[i] = this.scale(modSignal[i], val, mod, min, max)
  }
}
