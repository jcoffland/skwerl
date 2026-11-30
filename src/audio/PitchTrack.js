// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PitchTracker from '../algo/PitchTracker.js'
import {GATE, FREQ, VEL} from '../engine/note.js'

// Pitch detection as a component: what note the audio is playing, as a freq
// signal a synth or a filter can follow, with a confidence and a voiced gate.
// Detection runs on the mono sum, one tracker per voice -- a stereo pair is
// one performance, not two.  `freq` is 0 while nothing is voiced, the same
// no-note convention Note Quantize passes through; `min`/`max` bound the
// search, and tightening them around the material is the cheapest way to rule
// octave errors out.
export default class PitchTrack {
  constructor(ctx) {
    this.trackers = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.trackers[vo] = new PitchTracker(ctx.rate, 20)   // the port's floor

    this.mono = new Float32Array(_BLOCK_)
  }


  static get config() {
    return {
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        min: {
          type:    'scalar',
          scale:   'log',
          min:     20,
          max:     2000,
          default: 60,
          format:  'freq',
        },
        max: {
          type:    'scalar',
          scale:   'log',
          min:     100,
          max:     4000,
          default: 1200,
          format:  'freq',
        },
      },

      // The bundle and its lanes are one buffer, so what `process` writes
      // to `freq` and `gate` is what leaves on `note`.  A tracked pitch
      // carries no dynamics of its own, so `vel` is held at full rather
      // than at the 0 an unwritten lane would rest at -- which is a note
      // that arrives silent.
      outputs: {
        audio: {type: 'audio'},
        conf:  {type: 'signal'},
        note:  {type: 'note'},
      },

    }
  }


  process(inputs, outputs, ctx) {
    const mono = this.mono

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const tracker = this.trackers[vo]
      const audio   = inputs.audio[vo]
      const lo      = inputs.min[vo]
      const hi      = inputs.max[vo]

      tracker.setRange(lo, Math.max(hi, lo * 1.1))

      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0
        for (let ch = 0; ch < _CHS_; ch++) {
          outputs.audio[vo][ch][s] = audio[ch][s]
          sum += audio[ch][s]
        }
        mono[s] = sum / _CHS_
      }

      tracker.push(mono)

      const note = outputs.note[vo]

      note[FREQ].fill(tracker.freq)
      note[GATE].fill(tracker.freq ? 1 : 0)
      note[VEL].fill(1)
      outputs.conf[vo].fill(tracker.conf)
    }
  }
}
