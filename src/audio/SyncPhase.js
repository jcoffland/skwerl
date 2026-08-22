import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'


// SyncPhase: a transport-locked phase producer for LFOs.  A note-division
// select + rate knob map the global beat position (ctx.beat) to a stereo phase
// bus (0..1), so the cycle stays aligned to the transport regardless of when
// it started.  `gate` pulses for one sample at each cycle wrap.  Feed `phase`
// into a Waveshaper for an LFO; use `gate` to clock a SampleHold.
//
// Rate multiplies the cycle frequency; it is meant to be a static ratio.  For
// a freely-modulated rate use PhaseGen (free-running integration) instead.

const pWrap = p => p - Math.floor(p)

export default class SyncPhase {
  constructor(ctx) {
    this.lastFrac = new Float32Array(ctx.voices.length) // Prev cycle phase
  }


  static get config() {
    return {
      name:   'Sync Phase',
      cat:    'oscillator',
      width:  2,
      height: 1,
      inputs: {
        div: {type: 'enum', choices: DIVISIONS, default: '1/4'},

        rate: {
          type:    'signal',
          scale:   'ratio',
          min:     1 / 32,
          max:     32,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
          help:    'Cycle rate multiplier',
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
      },

      outputs: {
        phase: {type: 'audio'},
        gate:  {type: 'signal'},
      },

      ui: [
        {input: 'rate',   ui: 'knob', l: 0, t: 0, w: 0.5, h: 1},
        {input: 'stereo', ui: 'knob', r: 0, t: 0, w: 0.5, h: 1},
        {input: 'div',    ui: 'select', l: 0.5, b: 0.1, w: 1, h: 1},
      ]
    }
  }


  reset() {this.lastFrac.fill(0)}


  process(inputs, outputs, ctx) {
    const bpc = beatsFor(inputs.div)
    if (!bpc) return

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const rate   = inputs.rate[vo]
      const stereo = inputs.stereo[vo] * 0.5
      const out    = outputs.phase[vo]
      const gate   = outputs.gate[vo]
      let beat     = ctx.beat
      let last     = this.lastFrac[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const frac = pWrap(beat * rate[s] / bpc)
        gate[s]    = frac < last ? 1 : 0   // Cycle wrap
        last       = frac

        for (let ch = 0; ch < _CHS_; ch++) {
          const chOff = (ch & 1) ? -stereo : stereo
          out[ch][s]  = pWrap(frac + chOff)
        }

        beat += ctx.bps[s]
      }

      this.lastFrac[vo] = last
    }
  }
}
