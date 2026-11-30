// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The NES sound chip, the 2A03's APU (NTSC): its clock, its periods and its
// sequencer tables, shared by the channels (algo/nesChannels.js).  See
// docs/NES_Instrument.md.


export const CPU = 236.25e6 / 11 / 12  // 1.789773MHz

// The frame sequencer's half frame in 4-step mode, which clocks the sweep.
// 14913 and 14917 cycles alternately on the chip.
export const HALF_FRAME = 29830 / 2

const clamp = (x, lo, hi) => x < lo ? lo : hi < x ? hi : x

// Pitch to timer period, as a driver computes it: the nearest the 11 bits hold
export const pulsePeriod = f =>
  0 < f ? clamp(Math.round(CPU / (16 * f) - 1), 0, 0x7ff) : 0x7ff
export const triPeriod = f =>
  0 < f ? clamp(Math.round(CPU / (32 * f) - 1), 0, 0x7ff) : 0x7ff

// The pulse sequencer, eight steps a duty
export const DUTY = new Uint8Array([
  0, 1, 0, 0, 0, 0, 0, 0,   // 12.5%
  0, 1, 1, 0, 0, 0, 0, 0,   // 25%
  0, 1, 1, 1, 1, 0, 0, 0,   // 50%
  1, 0, 0, 1, 1, 1, 1, 1,   // 25% inverted
])

export const TRIANGLE = new Uint8Array(32).map((_, i) => i < 16 ? 15 - i : i - 16)

// Noise timer periods, in CPU cycles
export const NOISE_PERIODS = new Uint16Array([
  4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068])

// DMC timer periods, in CPU cycles: a bit each.  Rate 15 is 33.1kHz.
export const DMC_RATES = new Uint16Array([
  428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54])


export const FILTERS = ['nes', 'flat']
