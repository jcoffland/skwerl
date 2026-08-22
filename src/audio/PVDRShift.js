import STFTPitch from '../algo/STFTPitch.js'


export default class STFTShift {
  constructor(ctx) {
    const size    = 8192
    const overlap = 16
    const pv      = 'pvdr'
    const win     = 'zerophase'

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++) {
        const seed = ctx.nextSeed()
        channels[ch] = new STFTPitch(size, overlap, pv, win, seed)
      }

      this.voices[vo] = channels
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

      ui: [{input: 'pitch', ui: 'knob', l: 0, t: 0}]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const stft = this.voices[vo][ch]
        if (ctx.voices[vo].isNew) stft.reset()
        stft.process(inputs.audio[vo][ch], outputs.audio[vo][ch],
          inputs.pitch[vo][0])
      }
    }
  }
}
