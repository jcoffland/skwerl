export default class Mixer {
  get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {audio: {kind: 'audio', mix: true}},
      outputs: {audio: {kind: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < inputs.audio.length; i++)
      outputs.audio[i].set(inputs.audio[i])
  }
}
