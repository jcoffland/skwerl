import PitchShift from '../algo/PitchShift.js'


export default class PitchShifter {
  constructor(ctx) {
    const size = 4096

    this.voices = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch] = new PitchShift(size, 2)
    }
  }


  static get config() {
    return {
      cat:    'fx',
      width:  1,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        pitch: {
          type:    'signal',
          min:     -60,
          max:      60,
          default:  0,
          label:   'Pitch',
          format:  'semitones',
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'pitch',
          ui:     'knob',
          l: 0, t: 0
        },
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]
        voice.process(
          inputs.audio[vo][ch], outputs.audio[vo][ch], inputs.pitch[vo])
      }
    }
  }
}
