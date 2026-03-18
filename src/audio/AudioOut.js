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

    for (let vo = 0; vo < ctx.voices; vo++)
      for (let ch = 0; ch < _CHS_; ch++)
        for (let i = 0; i < _BLOCK_; i++)
          ctx.outputs[0][ch][i] += audio[vo][ch][i]

    const scale = 1 / Math.sqrt(ctx.voices)
    for (let ch = 0; ch < _CHS_; ch++)
      for (let i = 0; i < _BLOCK_; i++)
        ctx.outputs[0][ch][i] *= scale
  }
}
