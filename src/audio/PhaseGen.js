// PhaseGen: the phase-generation half of an oscillator.  Integrates a
// frequency signal (Hz) into a stereo phase bus (0..1 per voice/channel),
// with linear/exponential FM, tempo sync, gate reset and stereo phase offset.
// Feed its output into a Waveshaper.  (The osc's 1-sample sync crossfade is
// intentionally dropped -- it belongs to waveform readout, not phase.)
//
// `reset` pulses for one sample whenever the phase restarts, from a gate edge
// or a tempo sync.  A restart is invisible in the phase signal itself -- 0.9
// to 0.0 reads as a normal 0.1 increment -- so a reader that keeps its own
// accumulators (Wavetable's unison stack) needs to be told.

const pWrap = p => p - Math.floor(p)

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
      name:   'Phase Gen',
      cat:    'oscillator',
      width:  2,
      height: 2,
      inputs: {
        freq: {type: 'signal'},
        fm:   {type: 'signal'},
        gate: {type: 'signal'},

        sync: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          help:    'Tempo sync: 0 free-run, 1 hard sync, (0, 1) offset sync'
        },

        stereo: {
          type:    'scalar',
          scale:   'linear',
          min:     -1,
          max:     1,
          default: 0,
          help:    'L/R channel phase offset [-1, 1]',
          format:  'percent',
        },

        fmMode: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          help:    '0 = linear FM, 1 = exponential FM'
        },
      },

      outputs: {
        phase: {type: 'audio'},
        reset: {type: 'signal'},
      },

      ui: [
        {input: 'sync',   ui: 'knob', l: 0, t: 0, w: 1, h: 1},
        {input: 'stereo', ui: 'knob', l: 1, t: 0, w: 1, h: 1},
        {input: 'fmMode', ui: 'knob', label: 'lin/exp FM', l: 0.5, t: 1, w: 1, h: 1},
      ]
    }
  }


  reset() {
    this.phase.fill(0)
    this.lastGate.fill(0)
    this.lastSync.fill(0)
    this.smoothStereo.fill(0)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const freq   = inputs.freq[vo]
      const sync   = inputs.sync[vo]
      const stereo = inputs.stereo[vo] * 0.5   // Target stereo offset
      const fmMode = inputs.fmMode[vo]
      const out    = outputs.phase[vo]
      const rout   = outputs.reset[vo]

      let ph = this.phase[vo]
      let lt = this.lastGate[vo]
      let ls = this.lastSync[vo]
      let ss = this.smoothStereo[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const gate = inputs.gate[vo][s]
        let restart = 0

        // Edge detect
        if (0 < gate && lt <= 0) {
          ph      = 0
          restart = 1
        }
        lt = gate

        // Instantaneous frequency with FM
        const fmSig = inputs.fm[vo][s]
        const linFM = freq[s] + fmSig
        const expFM = freq[s] * Math.pow(2, fmSig)
        const instF = linFM + fmMode * (expFM - linFM)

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
