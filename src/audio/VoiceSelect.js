export default class VoiceSelect {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        audio: {type: 'audio'},
        voice: {type: 'scalar', default: 0, min: 0, max: 32, step: 1},
      },
      outputs: {audio: {type: 'audio'}},
      ui: [{ui: 'knob', input: 'voice', format: 'uint'}]
    }
  }


  process(inputs, outputs, ctx) {
    const voice = inputs.voice[0] % ctx.voices.length

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++)
        if (vo == voice) outputs.audio[vo][ch].set(inputs.audio[vo][ch])
        else outputs.audio[vo][ch].set(0)
    }
  }
}
