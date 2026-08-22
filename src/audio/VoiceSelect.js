// Passes one voice of its input and silences the rest, leaving the domain as
// wide as it was -- a solo, not a collapse.
export default class VoiceSelect {
  static get config() {
    return {
      name:    'Voice Select',
      cat:     'voice',
      width:   1,
      height:  1,
      inputs:  {
        audio: {type: 'audio'},
        voice: {type: 'scalar', default: 0, min: 0, max: 32, step: 1,
          format: 'uint'},
      },
      outputs: {audio: {type: 'audio'}},
      ui: [{ui: 'knob', input: 'voice'}]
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
