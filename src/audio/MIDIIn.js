import {channelInput} from '../engine/note.js'


// Live MIDI notes as gate/freq/vel.  It owns a pool of `voices` voices and
// everything its width reaches runs that many times -- so a patch is polyphonic
// exactly where this reaches, and one voice wide everywhere else.
//
// Two of these no longer share anything: each has its own channel and its own
// voice budget, so a split keyboard is two of them, and two on one channel are
// duplicates that share their notes.
export default class MIDIIn {
  static get config() {
    return {
      name:    'MIDI In',
      cat:     'i/o',
      polySource: 'midi',
      width:   1,
      height:  1,
      inputs: {
        channel: channelInput(true),

        // Structural: it decides how wide everything downstream is, and so what
        // all of it allocates.  A face value that re-analyzes the graph rather
        // than a wired input that could be modulated.
        voices: {
          type: 'scalar', port: false, structural: true, format: 'uint',
          min: 1, max: 16, step: 1, default: 4,
          help: 'Notes this keyboard can hold at once',
        },
      },
      outputs: {
        gate: {type: 'signal'},
        freq: {type: 'signal'},
        vel:  {type: 'signal'},
      },
      ui: [{input: 'channel', ui: 'knob', format: 'uint'}],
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
