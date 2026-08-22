import SchroederAllpass from '../algo/SchroederAllpass.js'

const MAX_TIME = 200   // Milliseconds
const SLEW     = 1e-3  // Delay-time one-pole, ~7.6Hz at 48k


// One Schroeder allpass: a delay whose magnitude response is flat, so it
// smears an impulse into a burst without colouring it.  Chain a few with
// mutually prime times to build a diffuser.
export default class Allpass {
  constructor(ctx) {
    const max = MAX_TIME * 0.001 * ctx.rate
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = Array.from({length: _CHS_},
        () => new SchroederAllpass(max))
  }


  static get config() {
    return {
      cat:    'fx',
      width:  2,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        time:  {
          type:    'signal',
          scale:   'log',
          min:     0.1,
          max:     MAX_TIME,
          default: 20,
        },
        feed:  {
          type:    'signal',
          min:     -0.9,
          max:     0.9,
          default: 0.5,
        },
        mix:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'time', ui: 'knob', l: 0.00, t: 0, w: 0.66},
        {input: 'feed', ui: 'knob', l: 0.66, t: 0, w: 0.66},
        {input: 'mix',  ui: 'knob', l: 1.33, t: 0, w: 0.66},
      ]
    }
  }


  reset() {
    for (const voice of this.voices)
      for (const ap of voice) ap.reset()
  }


  process(inputs, outputs, ctx) {
    const msToSamples = ctx.rate * 0.001

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = this.voices[vo]

      if (!ctx.voices[vo].active) {
        for (const ap of voice) ap.reset()
        continue
      }

      for (let s = 0; s < _BLOCK_; s++) {
        const delay = inputs.time[vo][s] * msToSamples
        const g     = inputs.feed[vo][s]
        const mix   = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]
          const wet   = voice[ch].process(input, delay, g, SLEW)

          outputs.audio[vo][ch][s] = input + (wet - input) * mix
        }
      }
    }
  }
}
