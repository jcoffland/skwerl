class Mixer {
  constructor() {
    this.inputs  = {audio: {kind: 'audio', mix: true}}
    this.outputs = {audio: {kind: 'audio'}}
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < inputs.audio.length; i++)
      outputs.audio[i].set(inputs.audio[i])
  }
}


export default Mixer