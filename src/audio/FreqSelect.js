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


  // `bar` is the same question a note division asks -- how many beats does a
  // cycle last -- so it takes the same path, with the project's own bar
  // length.  That is `ctx.barBeats`: `ctx.sigTop` was a literal 4 that no
  // time signature ever reached, so `bar` used to be 4/4 whatever the song.
  getHz(mode, bpm, barBeats) {
    if (mode == 'Hz')  return 1
    if (mode == 'kHz') return 1000

    const beats = mode == 'bar' ? barBeats : beatsFor(mode)
    return beats ? bpm / (60 * beats) : 1
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        for (let i = 0; i < _BLOCK_; i++) {
          const hz = this.getHz(inputs.mode, ctx.bpm[i], ctx.barBeats)
          outputs.freq[vo][i] = hz * inputs.rate[vo][i]
        }
  }
}
