// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class Follower {
  constructor() {
    this.env       = 0
    this.holdTimer = 0
    this.engaged   = false // State for hysteresis
  }


  step(input, attack, release, hold, rate, thresh) {
    const absX  = Math.abs(input)
    const inDb  = 20 * Math.log10(absX + 1e-9)
    const hysDb = 2.0 // 2dB hysteresis window

    // Hysteresis: engage at threshold, disengage at threshold - hysteresis
    if (!this.engaged && thresh < inDb) this.engaged = true
    else if (this.engaged && inDb < thresh - hysDb) this.engaged = false

    if (this.env < absX || this.engaged) {
      this.holdTimer = hold * rate
      const g = 1.0 - Math.exp(-2.0 * Math.PI * attack / rate)
      return this.env += g * (absX - this.env)
    }

    if (0 < this.holdTimer) {
      this.holdTimer--
      return this.env
    }

    const g = 1.0 - Math.exp(-2.0 * Math.PI * release / rate)
    return this.env += g * (absX - this.env)
  }
}
