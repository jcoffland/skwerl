// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Linear congruential PRNG. Same constants as Numerical Recipes.
// Seed is a 32-bit unsigned int. Methods produce repeatable streams.

export default class Random {
  constructor(seed = 1) {
    this.seed = seed >>> 0
  }


  // Advance state and return raw 32-bit unsigned value.
  next() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0
    return this.seed
  }


  // Float in [0, 1).
  unit() {return this.next() / 0x100000000}


  // Float in [-1, 1).
  bipolar() {return this.unit() * 2 - 1}


  // Float in [0, 2π).
  angle() {return this.unit() * 2 * Math.PI}
}
