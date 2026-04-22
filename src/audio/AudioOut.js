import {fastSqrt} from '../algo/util.js'


export default class AudioOut {
  static get config() {
    return {
      name:   'Audio Out',
      cat:    'i/o',
      sink:   true,
      width:  1,
      height: 1,
      inputs: {audio: {type: 'audio'}},
      ui: [{ui: 'icon', name: 'Volume2'}],
    }
  }


  process(inputs, outputs, ctx) {
    const audio = inputs.audio

    let active = 0
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      active++

      let sum = 0
      for (let ch = 0; ch < _CHS_; ch++)
        for (let i = 0; i < _BLOCK_; i++) {
          const s = audio[vo][ch][i]
          ctx.outputs[0][ch][i] += s
          sum += s * s * 0.707
        }

      // Keep voice alive if RMS output is high enough
      const rms = fastSqrt(sum / _BLOCK_)
      if (1 / 60 < rms) ctx.voices[vo].live = true
    }

    const scale = 1 / fastSqrt(ctx.voices.length)
    for (let ch = 0; ch < _CHS_; ch++)
      for (let i = 0; i < _BLOCK_; i++)
        ctx.outputs[0][ch][i] *= scale
  }
}
