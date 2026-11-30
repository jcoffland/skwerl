// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Ladder, {ladderType, K_MAX} from '../algo/Ladder.js'
import {SMOOTH} from '../algo/SVF.js'
import {trim} from '../algo/gainStage.js'


// Moog ladder filter — a feedback cascade, with the saturator INSIDE the
// resonance.  That is the one thing FilterSVF cannot be given from outside: a
// shaper after a filter colors what came out of it, where this one limits the
// resonant peak as it is being made, so the top of the travel rings instead of
// running away.  It is a filter with a character rather than a transparent one,
// and the two are separate components for that reason and not only because the
// topology differs.
//
// Two ports say what it is, and they are orthogonal: `type` is the SHAPE mixed
// out of the cascade -- low, high or band, at a slope -- and `mode` the CIRCUIT
// it is mixed out of.  A highpass is not a different filter here: the same four
// stages with the same feedback, summed with different weights.
//
// `res` is the feedback gain k, 0..4, and NOT a Q: a ladder has none, and the
// two filters' resonance knobs would otherwise mean different things at the
// same number.  4 is where the loop inverts, and a mode whose poles are spread
// reaches that a little later, so nothing here clamps per mode.  The maths is
// in algo/Ladder.js.
export default class FilterMoog {
  constructor(ctx) {
    this.lad = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) this.lad[vo] = new Ladder
    this.trm = new Float32Array(ctx.voices.length)
    this.started = false
    // Refilled each block rather than rebuilt: allocating here runs on the
    // audio thread, and this is the only thing process() would allocate
    this.constIn = {freq: false, res: false, drive: false}
  }


  static get config() {
    return {
      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type: 'signal', min: 20, max: 20000, scale: 'log', default: 1000,
          format: 'freq',
        },
        res:   {type: 'signal', min: 0, max: K_MAX, default: 0},
        drive: {type: 'signal', min: 0, max: 36, default: 0, format: 'db'},
        trim:  {type: 'signal', min: -24, max: 34, default: 0, format: 'db'},
        type:  {type: 'enum', choices: ['<ladder>'], default: 'lp24'},
        mode:  {type: 'enum', choices: ['<ladderMode>'], default: 'norm'},
      },

      outputs: {audio: {type: 'audio'}},

      // The curve is a view of the ports around it and holds nothing itself; it
      // is named all the same, as every element is
      state: {response: {}},
    }
  }


  process(inputs, outputs, ctx) {
    const [mix, model] = ladderType(inputs.type, inputs.mode)
    const tCfg = inputs.trim
    const sm   = 1 - Math.exp(-1 / (ctx.rate * SMOOTH))

    // Which coefficient terms hold for the whole block.  Reported per port
    // rather than as one flag, because each follows its own parameter -- see
    // Ladder.process
    const constIn = this.constIn
    constIn.freq  = inputs.freq.constant
    constIn.res   = inputs.res.constant
    constIn.drive = inputs.drive.constant

    // The trim smoother starts where its port is, not at 0dB, or a patch loads
    // with a level ramp nobody asked for
    if (!this.started) {
      this.started = true
      for (let vo = 0; vo < ctx.voices.length; vo++)
        this.trm[vo] = tCfg[vo][0]
    }

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      this.lad[vo].process(inputs.audio[vo], outputs.audio[vo], mix, model,
        inputs.freq[vo], inputs.res[vo], inputs.drive[vo], ctx.rate, constIn)

      this.trm[vo] = trim(outputs.audio[vo], this.trm[vo], tCfg[vo],
        !!tCfg.constant, sm)
    }
  }
}
