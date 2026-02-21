export default class Mixer {
  get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        audio0: {kind: 'audio'},
        audio1: {kind: 'audio'},
        audio2: {kind: 'audio'},
        audio3: {kind: 'audio'},
      },
      outputs: {audio: {kind: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < outputs.audio.length; ch++)
      outputs.audio[ch].fill(0)

    let count = 0
    for (let i = 0; i < 4; i++) {
      const input = inputs[`audio${i}`]
      if (!input) continue
      count++

      for (let ch = 0; ch < input.length; ch++)
        for (let s = 0; s < input[ch].length; s++)
          outputs.audio[ch][s] += input[ch][s]
    }

    if (1 < count)
      for (let ch = 0; ch < outputs.audio.length; ch++)
        for (let s = 0; s < outputs.audio[ch].length; s++)
          outputs.audio[ch][s] /= count
  }
}
