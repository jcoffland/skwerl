import SVF          from '../algo/SVF.js'
import Decorrelate  from '../algo/Decorrelate.js'
import {smooth}     from '../algo/util.js'

// Everything here happens to the SIDE signal, and nothing at all to the mid.
//
// That is the whole design.  A widener that trades mid for side -- which this
// one used to do -- changes the centre of the image to move its edges, and its
// mono sum is neither the input nor anything predictable.  Leaving the mid
// alone makes the mono sum EXACTLY the input, at every setting of every knob:
// there is no reconstruction error to speak of, because nothing is
// reconstructed.  The three controls then compose instead of excluding each
// other, so there are no modes.
//
//   freq    a highpass on the side, so the bottom end is mono.  The single
//           biggest reason a mix sounds big: decorrelated lows smear, waste
//           headroom and collapse on a mono sum, and width is read against
//           whatever the ear takes as the centre.
//   decorr  frequency-dependent phase scatter (see algo/Decorrelate.js), which
//           widens without touching the spectrum.
//   width   what is left of the side, scaled.  0 is mono, 1 is untouched.
//
// The one thing it cannot do follows from the same design: with no side
// content there is nothing to work on, so it does not widen a mono source.
// Independent chains on L and R would, at the cost of the mono guarantee
// above; that is a different component and this is not it.
//
// The highpass is an ordinary SVF so that ui/WidthView.vue can draw it from
// algo/svfMag.js and have the picture be the filter that runs.  It costs one
// wasted 2-pole section a sample -- the side is one signal and an SVF is two
// channels wide -- which is worth rather less than a second copy of the house
// filter.
const MID  = new Float32Array(_BLOCK_)
const SIDE = [new Float32Array(_BLOCK_), new Float32Array(_BLOCK_)]
const HP   = [new Float32Array(_BLOCK_), new Float32Array(_BLOCK_)]

// A Butterworth highpass has no resonance and no gain of its own, and both are
// block constants, so the filter settles on them immediately
const RES  = new Float32Array(_BLOCK_).fill(1)
const GAIN = new Float32Array(_BLOCK_)
const CIN  = {freq: false, res: true, gain: true}


export default class StereoWidener {
  constructor(ctx) {
    this.voices = Array.from({length: ctx.voices.length}, () => ({
      svf: new SVF(),
      dec: new Decorrelate(),
    }))
  }


  static get config() {
    return {
      name:   'Stereo Widener',
      cat:    'fx',
      width:  3,
      height: 2,
      resize: {minX: 2, minY: 1, maxX: 16, maxY: 10},

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        width: {
          type:    'signal',
          scale:   'linear',
          min:     0,
          max:     2,
          default: 1,
          format:  'percent',
        },

        decorr: {
          type:    'signal',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          format:  'percent',
        },

        // Down at 20Hz the side is untouched for anything anyone can hear,
        // which is the transparent end of the knob -- the same way a delay's
        // `damp` is transparent at the top of its range rather than switched
        // off.  Up at 2kHz only the air is wide.
        freq: {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     2000,
          default: 120,
          format:  'freq',
        },
      },

      outputs: {audio: {type: 'audio'}},

      // Not `width`: an element's name resolves against inputs before state,
      // so a view named after a port it draws would shadow it on a compound's
      // face (see Wavetable, whose table view is `wave` and not `index`)
      state: {field: {}},

      // The plot takes what the knob row leaves, and the row is anchored to the
      // bottom edge, so a resize grows the picture rather than the controls
      ui: [
        {state: 'field', ui: 'widthview', l: 0, r: 0, t: 0, b: 0.85},

        {input: 'width',  ui: 'knob', l: 0, b: 0, w: 1, h: 0.8},
        {input: 'decorr', ui: 'knob', l: 1, b: 0, w: 1, h: 0.8},
        {input: 'freq',   ui: 'knob', l: 2, b: 0, w: 1, h: 0.8},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    CIN.freq = !!inputs.freq.constant

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]
      const audio = inputs.audio[vo]
      const out   = outputs.audio[vo]
      const wIn   = inputs.width[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const L = audio[0][s]
        const R = audio[1][s]

        MID[s] = (L + R) * 0.5
        SIDE[0][s] = SIDE[1][s] = (L - R) * 0.5
      }

      voice.svf.process(SIDE, HP, 'hp', 2, inputs.freq[vo], RES, GAIN,
        ctx.rate, CIN)

      voice.dec.setDepth(inputs.decorr[vo][0], ctx.rate)
      voice.dec.process(HP[0])

      if (voice.width == undefined) voice.width = wIn[0]

      for (let s = 0; s < _BLOCK_; s++) {
        voice.width = smooth(voice.width, wIn[s])

        const mid  = MID[s]
        const side = HP[0][s] * voice.width

        out[0][s] = mid + side
        out[1][s] = mid - side
      }
    }
  }
}
