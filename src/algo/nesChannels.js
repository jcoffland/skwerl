// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The 2A03's four tone channels, a voice's worth each, stepped on their own
// timers in CPU cycles, and the mix they go through.  What a channel reads is
// its registers, set once a frame by whatever plays it (see algo/nesFx.js);
// what it gives is its level, at the fractional sample it changed.
// See docs/NES_Instrument.md.

import Blip from './Blip.js'
import {HALF_FRAME, DUTY, TRIANGLE, NOISE_PERIODS, DMC_RATES}
  from './apu.js'
import {stepLevel} from './dpcm.js'


// Where each channel's level sits in a voice's five
export const SLOT = {pulse: 0, triangle: 2, noise: 3, dmc: 4}


// --- The mix -----------------------------------------------------------------
// The chip's DAC is two nonlinear groups: the pulses together, and triangle,
// noise and DMC together.  So two pulses compress each other and the DMC ducks
// the triangle, as on the console.  Scaled so one pulse at 15 swings 1.
const pulseOut = n => n ? 95.88 / (8128 / n + 100) : 0
const tndOut = (t, n, d) => t + n + d
  ? 159.79 / (1 / (t / 8227 + n / 12241 + d / 22638) + 100) : 0
const LEVEL = 1 / pulseOut(15)

const PULSE_MIX = new Float64Array(31).map((_, i) => pulseOut(i) * LEVEL)
const TND_MIX = new Float64Array(16 * 16 * 128)
for (let t = 0; t < 16; t++)
  for (let n = 0; n < 16; n++)
    for (let d = 0; d < 128; d++)
      TND_MIX[(t * 16 + n) * 128 + d] = tndOut(t, n, d) * LEVEL


// A voice's five levels into one band-limited output, then the console's
// output stage -- high-pass at 90Hz and 440Hz, low-pass at 14kHz -- or, `flat`,
// only the DC the unipolar DAC leaves
export class NesMix {
  constructor(n, rate) {
    const pole = fc => Math.exp(-2 * Math.PI * fc / rate)

    this.blip   = new Blip(n)
    this.levels = new Uint8Array(n * 5)
    this.out    = new Float64Array(n)
    this.buf    = new Float64Array(_BLOCK_)
    this.state  = new Float64Array(n * 5)
    this.hp90   = pole(90)
    this.hp440  = pole(440)
    this.dc     = pole(5)
    this.lp     = 1 - pole(14000)
  }


  // Channel `slot`'s level becomes `level` at `t` samples into the block
  set(vo, t, slot, level) {
    const L = this.levels, i = vo * 5
    if (L[i + slot] == level) return
    L[i + slot] = level

    const x = PULSE_MIX[L[i] + L[i + 1]] +
      TND_MIX[(L[i + 2] * 16 + L[i + 3]) * 128 + L[i + 4]]
    const d = x - this.out[vo]
    if (!d) return

    this.blip.add(vo, t, d)
    this.out[vo] = x
  }


  // The block onto every channel of `audio`
  write(vo, filter, audio) {
    const buf = this.buf
    const st  = this.state
    const i   = vo * 5
    const nes = filter != 'flat'
    const a   = nes ? this.hp90 : this.dc

    this.blip.read(vo, buf)

    let x0 = st[i], y0 = st[i + 1], x1 = st[i + 2], y1 = st[i + 3]
    let y2 = st[i + 4]

    for (let s = 0; s < _BLOCK_; s++) {
      const x = buf[s]
      y0 = a * (y0 + x - x0)
      x0 = x
      let y = y0

      if (nes) {
        y1 = this.hp440 * (y1 + y - x1)
        x1 = y
        y2 += this.lp * (y1 - y2)
        y  = y2
      }

      for (let ch = 0; ch < _CHS_; ch++) audio[ch][s] = y
    }

    st[i]     = x0
    st[i + 1] = y0
    st[i + 2] = x1
    st[i + 3] = y1
    st[i + 4] = y2
  }
}


// --- Pulse -------------------------------------------------------------------
// Registers: `period` (11 bits), `vol` (0-15), `duty` (0-3), and the sweep:
// `shift` (0 off), `div`, `up`.  A period the player writes resets the swept
// one; a new note (`trigger`) restarts the sequencer and the sweep divider.
export class Pulse {
  constructor(nv) {
    this.next   = new Float64Array(nv)    // cycles to the timer's clock
    this.step   = new Uint8Array(nv)      // duty sequencer position
    this.period = new Uint16Array(nv)     // as swept
    this.from   = new Int32Array(nv).fill(-1)  // the period last written
    this.half   = new Float64Array(nv)    // cycles to the next half frame
    this.count  = new Uint8Array(nv)      // sweep divider
  }


  trigger(vo, r) {
    this.step[vo]  = 0
    this.from[vo]  = -1
    this.count[vo] = r.div
  }


  // One sample of voice `vo` into `slot` of the mix
  run(vo, s, cps, mix, slot, r) {
    const shift = r.shift
    const sweep = p => r.up ? p - (p >> shift) : p + (p >> shift)
    let period = this.period[vo]

    if (r.period != this.from[vo]) period = this.from[vo] = r.period

    // The sweep, on the half frame
    let half = this.half[vo] - cps
    if (half <= 0) {
      half += HALF_FRAME
      if (this.count[vo]) this.count[vo]--
      else {
        this.count[vo] = r.div
        const to = sweep(period)
        if (shift && 8 <= period && to <= 0x7ff) period = to
      }
    }
    this.half[vo] = half

    const mute = period < 8 || (shift && 0x7ff < sweep(period))
    const vol  = mute || !r.on ? 0 : r.vol
    const duty = (r.duty & 3) << 3
    let step = this.step[vo]
    let next = this.next[vo]

    mix.set(vo, s, slot, DUTY[duty + step] * vol)

    // The sequencer steps every 2 (period + 1) cycles
    for (; next < cps; next += 2 * (period + 1)) {
      step = (step + 1) & 7
      mix.set(vo, s + next / cps, slot, DUTY[duty + step] * vol)
    }

    this.next[vo]   = next - cps
    this.step[vo]   = step
    this.period[vo] = period
  }
}


// --- Triangle ----------------------------------------------------------------
// Registers: `period`, and `on`: off, the staircase HOLDS the step it was on,
// as the chip's linear counter does.  It powers up at the step that is 0, so
// a voice with no triangle in it adds nothing.
export class Triangle {
  constructor(nv) {
    this.next = new Float64Array(nv)
    this.step = new Uint8Array(nv).fill(15)
  }


  trigger() {}


  run(vo, s, cps, mix, slot, r) {
    let next = this.next[vo]
    let step = this.step[vo]

    if (r.on)
      for (; next < cps; next += r.period + 1) {
        step = (step + 1) & 31
        mix.set(vo, s + next / cps, slot, TRIANGLE[step])
      }

    this.next[vo] = Math.max(0, next - cps)
    this.step[vo] = step
  }
}


// --- Noise -------------------------------------------------------------------
// Registers: `rate` (0-15, an index into the periods), `mode` (bit 6 tapped:
// the 93-step loop), `vol`.  The register is not restarted by a note.
export class Noise {
  constructor(nv) {
    this.next = new Float64Array(nv)
    this.lfsr = new Uint16Array(nv).fill(1)     // as the chip powers up
  }


  trigger() {}


  run(vo, s, cps, mix, slot, r) {
    const tap = r.mode ? 6 : 1
    const vol = r.on ? r.vol : 0
    let next = this.next[vo]
    let lfsr = this.lfsr[vo]

    mix.set(vo, s, slot, (lfsr & 1) ? 0 : vol)

    for (; next < cps; next += NOISE_PERIODS[r.rate & 15]) {
      lfsr = (lfsr >> 1) | (((lfsr ^ (lfsr >> tap)) & 1) << 14)
      mix.set(vo, s + next / cps, slot, (lfsr & 1) ? 0 : vol)
    }

    this.next[vo] = next - cps
    this.lfsr[vo] = lfsr
  }
}


// --- DMC ---------------------------------------------------------------------
// A key map's sample, at its rate, from its starting level: `trigger` with the
// key's entry and the sample's bytes, `stop` to end it.  It plays to its end,
// or round again where it loops; stopped, the level holds.
export class Dmc {
  constructor(nv) {
    this.next  = new Float64Array(nv)
    this.level = new Uint8Array(nv)
    this.data  = new Array(nv).fill(null)
    this.bit   = new Int32Array(nv)
    this.rate  = new Uint8Array(nv)
    this.loop  = new Uint8Array(nv)
  }


  trigger(vo, key, bytes, mix, s, slot) {
    this.data[vo] = bytes?.length ? bytes : null
    this.bit[vo]  = 0
    this.rate[vo] = key.rate & 15
    this.loop[vo] = key.loop ? 1 : 0
    if (0 <= key.delta) {
      this.level[vo] = key.delta & 127
      mix.set(vo, s, slot, this.level[vo])
    }
  }


  stop(vo) {this.data[vo] = null}
  playing(vo) {return !!this.data[vo]}


  run(vo, s, cps, mix, slot) {
    const data = this.data[vo]
    let next = this.next[vo]

    if (!data) {
      this.next[vo] = Math.max(0, next - cps)
      return
    }

    let bit   = this.bit[vo]
    let level = this.level[vo]

    for (; next < cps; next += DMC_RATES[this.rate[vo]]) {
      if (data.length * 8 <= bit) {
        if (!this.loop[vo]) {
          this.data[vo] = null
          break
        }
        bit = 0
      }

      level = stepLevel(level, (data[bit >> 3] >> (bit & 7)) & 1)
      bit++
      mix.set(vo, s + next / cps, slot, level)
    }

    this.next[vo]  = next - cps
    this.bit[vo]   = bit
    this.level[vo] = level
  }
}

