// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// PhaseGen: the phase-generation half of an oscillator.  Integrates a
// frequency signal (Hz) into a stereo phase bus (0..1 per voice/channel),
// with linear/exponential FM, tempo sync, gate retrigger and stereo phase
// offset.
// Feed its output into a Waveshaper.  (The osc's 1-sample sync crossfade is
// intentionally dropped -- it belongs to waveform readout, not phase.)
//
// `retrig` restarts the phase on a rising gate; off, the phase free-runs
// across notes.  `reset` pulses for one sample whenever the phase restarts,
// from a gate edge or a tempo sync.  A restart is invisible in the phase signal itself -- 0.9
// to 0.0 reads as a normal 0.1 increment -- so a reader that keeps its own
// accumulators (Wavetable's unison stack) needs to be told.

const pWrap = p => p - Math.floor(p)

import {FREQ, GATE} from '../engine/note.js'


export default class PhaseGen {
  constructor(ctx) {
    this.phase        = new Float64Array(ctx.voices.length)  // Internal phase
    this.lastGate     = new Float32Array(ctx.voices.length)  // Prev gate
    this.lastSync     = new Float64Array(ctx.voices.length)  // Prev global phase
    this.smoothStereo = new Float64Array(ctx.voices.length)  // Smoothed offset

    // ~5ms smoothing time constant
    this.smoothCoef = 1 - Math.exp(-ctx.invRate / 0.005)
  }


  static get config() {
    return {
      inputs: {
        note: {type: 'note'},
        fm:   {type: 'signal'},

        sync: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
        },

        stereo: {
          type:    'scalar',
          scale:   'linear',
          min:     -1,
          max:     1,
          default: 0,
          format:  'percent',
        },

        fmMode: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
        },

        retrig: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {
        phase: {type: 'audio'},
        reset: {type: 'signal'},
      },

}
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const note   = inputs.note[vo]
      const freq   = note[FREQ]
      const sync   = inputs.sync[vo]
      const stereo = inputs.stereo[vo] * 0.5   // Target stereo offset
      const fmMode = inputs.fmMode[vo]
      const retrig = 0 < inputs.retrig[vo]
      const out    = outputs.phase[vo]
      const rout   = outputs.reset[vo]

      let ph = this.phase[vo]
      let lt = this.lastGate[vo]
      let ls = this.lastSync[vo]
      let ss = this.smoothStereo[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const gate = note[GATE][s]
        let restart = 0

        // Edge detect
        if (retrig && 0 < gate && lt <= 0) {
          ph      = 0
          restart = 1
        }
        lt = gate

        // Instantaneous frequency with FM.  The exponential half is only taken
        // where it is asked for: it overflows to Infinity a little past 2^1023,
        // and `0 * (Infinity - linFM)` is NaN -- which would drop a linear FM
        // that is perfectly answerable.  A kilohertz of deviation is ordinary.
        const fmSig = inputs.fm[vo][s]
        const linFM = freq[s] + fmSig
        const instF = fmMode
          ? linFM + fmMode * (freq[s] * Math.pow(2, fmSig) - linFM) : linFM

        // Phase increment, with tempo sync to the global transport phase.
        // `ph` is an accumulator, so a non-finite increment does not pass
        // through -- it stays, for every block after this one.  Dropped rather
        // than clamped: an unanswerable frequency is not a fast one.
        const dp = isFinite(instF) ? instF * ctx.invRate : 0
        if (0 < sync && ctx.phase[s] < ls) {
          ph      = sync
          restart = 1

        } else ph += dp
        ls = pWrap(ctx.phase[s])

        rout[s] = restart

        // Smooth stereo offset to avoid clicks
        ss += (stereo - ss) * this.smoothCoef

        for (let ch = 0; ch < _CHS_; ch++) {
          const chOff = (ch & 1) ? -ss : ss
          out[ch][s] = pWrap(ph + chOff)
        }
      }

      this.phase[vo]        = ph
      this.lastGate[vo]     = lt
      this.lastSync[vo]     = ls
      this.smoothStereo[vo] = ss
    }
  }
}
