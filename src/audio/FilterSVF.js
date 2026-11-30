// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SVF, {svfType, SMOOTH} from '../algo/SVF.js'
import {trim} from '../algo/gainStage.js'


// State-variable (TPT) filter — transparent by default, Butterworth lp/hp
// slopes, and linear throughout: it adds nothing the settings do not ask for.
// The only filter of its kind here, the biquad one it was the transparent
// sibling of having been retired into it (see engine/upgrade.js).  `trim` is an
// output level and not a drive -- put a Shaper after this for saturation.
export default class FilterSVF {
  constructor(ctx) {
    this.svf = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) this.svf[vo] = new SVF
    this.trm = new Float32Array(ctx.voices.length)
    this.started = false
    // Refilled each block rather than rebuilt: allocating here runs on the
    // audio thread, and this is the only thing process() would allocate
    this.constIn = {freq: false, res: false, gain: false}
  }


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type: 'signal', min: 20, max: 20000, scale: 'log', default: 1000,
          format: 'freq',
        },
        res:  {
          type: 'signal', scale: 'log', min: 0.1, max: 10, default: 1,
        },
        gain:  {type: 'signal', min: -24, max: 24, default: 0, format: 'db'},
        trim:  {type: 'signal', min: -24, max: 34, default: 0, format: 'db'},
        type: {type: 'enum', choices: ['<svf>'], default: 'lp12'},
      },

      outputs: {audio: {type: 'audio'}},

      // The curve is a view of the ports around it and holds nothing itself; it
      // is named all the same, as every element is
      state: {response: {}},

    }
  }


  process(inputs, outputs, ctx) {
    const [base, order] = svfType(inputs.type)
    const tCfg = inputs.trim
    const sm   = 1 - Math.exp(-1 / (ctx.rate * SMOOTH))

    // Which coefficient terms hold for the whole block.  Reported per port
    // rather than as one flag, because each term follows its own parameter --
    // see SVF.process
    const constIn = this.constIn
    constIn.freq  = inputs.freq.constant
    constIn.res   = inputs.res.constant
    constIn.gain  = inputs.gain.constant

    // The trim smoother starts where its port is, not at 0dB, or a patch loads
    // with a level ramp nobody asked for
    if (!this.started) {
      this.started = true
      for (let vo = 0; vo < ctx.voices.length; vo++)
        this.trm[vo] = tCfg[vo][0]
    }

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      this.svf[vo].process(inputs.audio[vo], outputs.audio[vo], base, order,
        inputs.freq[vo], inputs.res[vo], inputs.gain[vo], ctx.rate, constIn)

      this.trm[vo] = trim(outputs.audio[vo], this.trm[vo], tCfg[vo],
        !!tCfg.constant, sm)
    }
  }
}
