export default class MIDIIn {
  static get config() {
    return {
      name:    'MIDI In',
      cat:     'i/o',
      width:   1,
      height:  1,
      outputs: {
        gate: {type: 'signal'},
        freq: {type: 'scalar'},
        note: {type: 'scalar'},
        vel:  {type: 'scalar'},
      },
      ui: [{ui: 'icon', name: 'midi'}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = ctx.voices[vo]

      outputs.gate[vo].set(voice.gate)
      outputs.freq[vo] = voice.freq
      outputs.note[vo] = voice.note
      outputs.vel[vo]  = voice.vel
    }
  }
}
