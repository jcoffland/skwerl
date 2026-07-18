export default class MIDIOut {
  static get config() {
    return {
      name:    'MIDI Out',
      sink:    true,
      cat:     'i/o',
      width:   1,
      height:  1,
      inputs:  {
        gate: {type: 'signal'},
        freq: {type: 'signal'},
        key:  {type: 'signal'},
        vel:  {type: 'signal'},
      },
      ui: [
        {ui: 'icon', name: 'midi'},
        {ui: 'group', input: 'note', ports: ['gate', 'freq', 'key', 'vel']},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = ctx.voicesOut[vo]

      if (inputs.gate.connected) voice.gate.set(inputs.gate[vo])
      else voice.gate.fill(0)

      if (inputs.freq.connected) voice.freq.set(inputs.freq[vo])
      else voice.freq.fill(0)

      if (inputs.key.connected) voice.note.set(inputs.key[vo])
      else voice.note.fill(0)

      if (inputs.vel.connected) voice.vel.set(inputs.vel[vo])
      else voice.vel.fill(0)
    }
  }
}
