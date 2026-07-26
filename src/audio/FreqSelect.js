import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'


export default class FreqSelect {
  static get config() {
    return {
      width:  2,
      height: 1,
      inputs: {
        mode: {
          type:    'enum',
          choices: ['Hz', 'kHz', 'bar', ...DIVISIONS],
          default: '1/4',
        },
        rate: {
          type: 'signal',
          min: 0,
          max: 32,
          default: 1,
        },
      },
      outputs: {freq: {}},
      ui: [
        {input: 'mode', ui: 'select', l: 0, t: 0},
        {input: 'rate', ui: 'knob',   l: 1, t: 0},
      ],
    }
  }


  getHz(mode, bpm, sigTop) {
    if (mode == 'Hz')  return 1
    if (mode == 'kHz') return 1000
    if (mode == 'bar') return bpm / (sigTop * 60)

    const beats = beatsFor(mode)
    return beats ? bpm / (60 * beats) : 1
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        for (let i = 0; i < _BLOCK_; i++) {
          const hz = this.getHz(inputs.mode, ctx.bpm[i], ctx.sigTop)
          outputs.freq[vo][i] = hz * inputs.rate[vo][i]
        }
  }
}
