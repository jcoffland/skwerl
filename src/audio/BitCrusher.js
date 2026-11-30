// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import VoicePlot from '../engine/VoicePlot.js'

const POINTS = 512    // points of the drawn cycle, per voice
const REF    = 12     // Hz, the drawn cycle: the lowest `freq` is still 2 holds

// Quantizer steps per unit: 2^bits steps across -1..1, as an N-bit word has
const stepsOf = bits => 2 ** (bits - 1)


export default class BitCrusher {
  constructor(ctx) {
    this.state = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.state[vo] = {
        last:  new Float32Array(_CHS_), // Sample-and-hold buffer per channel
        phase: 0
      }
    }

    this.invRate = 1 / ctx.rate

    // One cycle of a full-scale cosine through the crusher, per voice: bits,
    // freq and mix are signals, so voices need not agree (see VoicePlot)
    this.plot = new VoicePlot(ctx.voices.length, POINTS, 3)
    this.pars = new Float32Array(3)
  }


  static get config() {
    return {
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        bits:  {
          type:    'signal',
          min:     1,
          max:     16,
          default: 8,
        },
        freq: {
          type:    'signal',
          min:     20,
          max:     48000,
          scale:   'log',
          default: 48000,
          rest:    48000,   // the top is off, so a fill shows the crushing
          format:  'freq',
        },
        mix: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
          format:  'percent',
        }
      },

      outputs: {audio: {type: 'audio'}},
      state:   {signal: {}},

}
  }


  update(config, ctx) {
    const ins = this.ins
    if (!ins) return

    const pars = this.pars

    this.plot.update(config, ctx, 'signal',
      vo => {
        pars[0] = ins.bits[vo][0]
        pars[1] = ins.freq[vo][0]
        pars[2] = ins.mix[vo][0]
        return pars
      },

      (curve, vo) => {
        const steps  = stepsOf(pars[0])
        const inc    = Math.max(0, Math.min(1, pars[1] * this.invRate))
        const mix    = pars[2]
        const period = ctx.rate / REF
        // From the peak, so a hold of half the cycle draws a square, not a zero
        const cycle  = n => Math.cos(2 * Math.PI * n / period)

        for (let i = 0; i < POINTS; i++) {
          const n = Math.floor(i * period / POINTS)

          // The last sample process() would have taken by n: the phase wraps
          // for the k-th time on sample ceil(k / inc) - 1
          const k    = Math.floor((n + 1) * inc)
          const x    = cycle(n)
          const h    = inc ? cycle(Math.ceil(k / inc) - 1) : 1
          const held = Math.round(h * steps) / steps
          curve[i] = x + (held - x) * mix
        }
      })
  }


  process(inputs, outputs, ctx) {
    // What update() draws from; see Waveshaper for why holding it is safe
    this.ins = inputs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]
      let bits, steps

      for (let s = 0; s < _BLOCK_; s++) {
        const inc = inputs.freq[vo][s] * this.invRate
        const mix = inputs.mix[vo][s]

        // A pow() only when bits moves, which it almost never does per sample
        if (inputs.bits[vo][s] !== bits) {
          bits  = inputs.bits[vo][s]
          steps = stepsOf(bits)
        }

        // Sample rate reduction: take a sample each time the phase wraps
        state.phase += Math.max(0, Math.min(1, inc))
        const update = 1 <= state.phase
        if (update) state.phase -= 1

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]

          // Update held sample if the phase wrapped
          if (update) state.last[ch] = Math.round(input * steps) / steps

          // Final Wet/Dry Mix
          outputs.audio[vo][ch][s] = input + (state.last[ch] - input) * mix
        }
      }
    }
  }
}
