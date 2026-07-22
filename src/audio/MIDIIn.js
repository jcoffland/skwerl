export default class MIDIIn {
  static get config() {
    return {
      name:    'MIDI In',
      cat:     'i/o',
      width:   1,
      height:  1,
      outputs: {
        gate: {type: 'signal'},
        freq: {type: 'signal'},
        vel:  {type: 'signal'},
      },
      ui: [
        {ui: 'icon', name: 'midi'},
        {ui: 'group', output: 'note', ports: ['gate', 'freq', 'vel']},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = ctx.voices[vo]

      outputs.gate[vo].set(voice.gate)
      outputs.freq[vo].set(voice.freq)
      outputs.vel[vo].set(voice.vel)
    }
  }
}
