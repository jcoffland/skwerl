export default class Mixer {
  static get config() {
    return {
      cat:     'mix',
      // Its inputs are added to each other, so a mono one is added once rather
      // than once per voice (see VoicePool.voiceMap)
      mix:     true,
      width:   1,
      height:  1,
      inputs:  {
        audio0: {type: 'audio', bypass: 'audio'},
        audio1: {type: 'audio'},
        audio2: {type: 'audio'},
        audio3: {type: 'audio'},
      },
      outputs: {audio: {type: 'audio'}},
      ui: [{ui: 'icon', name: 'Mix4', size: 58}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const output = outputs.audio[vo]

      for (let ch = 0; ch < _CHS_; ch++)
        output[ch].fill(0)

      let count = 0
      for (let i = 0; i < 4; i++) {
        const input = inputs[`audio${i}`]
        if (!input.connected) continue
        count++

        for (let ch = 0; ch < _CHS_; ch++)
          for (let s = 0; s < _BLOCK_; s++)
            output[ch][s] += input[vo][ch][s]
      }

      if (1 < count) {
        let scale = 1 / Math.sqrt(count)
        for (let ch = 0; ch < _CHS_; ch++)
          for (let s = 0; s < _BLOCK_; s++)
            output[ch][s] *= scale
      }
    }
  }
}
