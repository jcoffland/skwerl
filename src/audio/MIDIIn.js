// Live MIDI notes as gate/freq/vel.  It roots a voice domain, and the pool that
// domain gets is the global one the keyboard plays into -- so a patch is
// polyphonic exactly where this reaches, and mono everywhere else.
export default class MIDIIn {
  static get config() {
    return {
      name:    'MIDI In',
      cat:     'i/o',
      polySource: 'midi',
      width:   1,
      height:  1,
      outputs: {
        gate: {type: 'signal'},
        freq: {type: 'signal'},
        vel:  {type: 'signal'},
      },
      ui: [{ui: 'icon', name: 'midi'}],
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
