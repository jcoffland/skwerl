import {channelInput, GATE, FREQ, VEL} from '../engine/note.js'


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
      polySource: 'midi',

      inputs: {
        channel: channelInput(true),

        // Structural: it decides how wide everything downstream is, and so what
        // all of it allocates.  A face value that re-analyzes the graph rather
        // than a wired input that could be modulated.
        voices: {
          type: 'scalar', port: false, structural: true, format: 'uint',
          min: 1, max: 16, step: 1, default: 8,
        },
      },
      // A keyboard sends no aftertouch here, so `pres` rests at 0.
      outputs: {note: {type: 'note'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = ctx.voices[vo]
      const note  = outputs.note[vo]

      note[GATE].set(voice.gate)
      note[FREQ].set(voice.freq)
      note[VEL].set(voice.vel)
    }
  }
}
