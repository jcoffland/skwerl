export default class Mixer {
  constructor(config) {
    config.width   = 1
    config.height  = 1
    config.inputs  = {audio: {kind: 'audio', mix: true}}
    config.outputs = {audio: {kind: 'audio'}}
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < inputs.audio.length; i++)
      outputs.audio[i].set(inputs.audio[i])
  }
}
