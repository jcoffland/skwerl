// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Tank, {REF_SPREAD, MAX_SPREAD} from '../algo/Freeverb.js'
import FracDelay     from '../algo/FracDelay.js'
import {onePoleCoef} from '../algo/util.js'

const MAX_SIZE  = 2       // What the delay lines are allocated for
const MAX_PRE   = 0.2     // Seconds
const DAMP_MAX  = 20000   // Where the damping knob turns into a bypass
const SLEW      = 1e-3    // Delay-time one-pole, ~7.6Hz at 48k
const FREEZE_FB = 0.9995  // -60dB in minutes, so: frozen
const IN_GAIN   = 0.015   // Freeverb's fixedgain, what keeps the tank in range
const WET_GAIN  = 3       // Its scalewet


export default class Freeverb {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        // Stock Freeverb sums the input to mono and feeds both tanks the same
        // thing.  A tank per channel keeps the source's stereo position, which
        // is the one place this deliberately departs from it.
        tanks: Array.from({length: _CHS_},
          (_, ch) => new Tank(ctx.rate, ch, MAX_SIZE)),
        pre:   Array.from({length: _CHS_},
          () => new FracDelay(MAX_PRE * ctx.rate)),
        wet:   new Float32Array(_CHS_),
        damp:  undefined,
      }
  }


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        size:  {
          type:    'signal',
          min:     0.25,
          max:     MAX_SIZE,
          default: 1,
        },
        decay: {
          type:    'signal',
          min:     0,
          max:     0.98,
          default: 0.84,
        },
        damp:  {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     DAMP_MAX,
          default: 8000,
          format:  'freq',
        },
        diff:  {
          type:    'signal',
          min:     0,
          max:     0.9,
          default: 0.5,
        },
        pre:   {
          type:    'signal',
          min:     0,
          max:     MAX_PRE,
          default: 0.01,
          format:  'duration',
        },
        spread: {
          type:    'signal',
          min:     0,
          max:     1,
          default: REF_SPREAD / MAX_SPREAD,
        },
        mod:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.15,
        },
        width: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
        },
        mix:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.3,
        },
        freeze: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {audio: {type: 'audio'}},

}
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = this.voices[vo]

      // A tail cannot outlive its voice: an inactive voice's output is not read
      // downstream, so keeping one running would only leak into the next note
      if (!ctx.voices[vo].active) {
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.tanks[ch].reset()
          voice.pre[ch].reset()
        }

        voice.damp = undefined
        continue
      }

      const freeze = 0.5 < inputs.freeze[vo]
      const damp   = freeze ? DAMP_MAX : inputs.damp[vo][0]

      if (voice.damp != damp) {
        voice.damp = damp
        voice.dF   = DAMP_MAX <= damp ? 1 : onePoleCoef(damp, ctx.rate)
      }

      const dF   = voice.dF
      const gain = freeze ? 0 : IN_GAIN

      for (let s = 0; s < _BLOCK_; s++) {
        const size   = inputs.size[vo][s]
        const fb     = freeze ? FREEZE_FB : inputs.decay[vo][s]
        const g      = inputs.diff[vo][s]
        const mod    = inputs.mod[vo][s]
        const spread = inputs.spread[vo][s] * MAX_SPREAD
        const delay  = inputs.pre[vo][s] * ctx.rate
        const width  = inputs.width[vo][s]
        const mix    = inputs.mix[vo][s]

        // Freeverb's wet mixing: full width keeps the tanks apart, none sums
        // them to the middle
        const same  = WET_GAIN * (width * 0.5 + 0.5)
        const cross = WET_GAIN * (1 - width) * 0.5

        for (let ch = 0; ch < _CHS_; ch++) {
          const pre = voice.pre[ch]
          const x   = pre.read(delay, SLEW)
          pre.write(inputs.audio[vo][ch][s] * gain)

          voice.wet[ch] =
            voice.tanks[ch].process(x, size, fb, dF, g, mod, spread, SLEW)
        }

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry = inputs.audio[vo][ch][s]
          const wet = voice.wet[ch] * same + voice.wet[ch ^ 1] * cross

          outputs.audio[vo][ch][s] = dry + (wet - dry) * mix
        }
      }
    }
  }
}
