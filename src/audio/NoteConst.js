// A note as a constant, in both representations the graph uses: `freq` in Hz
// for the note bus and pitch-ratio math, `note` as a MIDI number for the
// note-valued controls (Sampler root, Note Gate match, Key Track root).
import {noteToFreq} from '../engine/note.js'


export default class NoteConst {
  static get config() {
    return {
      name:   'Note',
      cat:    'note',
      width:  1,
      height: 1,
      inputs: {note: {type: 'scalar', min: 0, max: 127, step: 1, default: 60,
        format: 'note'}},
      outputs: {
        freq: {type: 'signal'},
        note: {type: 'scalar'},
      },
      ui: [{ui: 'number', input: 'note', align: 'center'}],
    }
  }


  process(inputs, outputs, ctx) {
    // One frequency per voice, held for the block
    outputs.freq.constant = true

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const note = inputs.note[vo]
      outputs.note[vo] = note
      outputs.freq[vo].fill(noteToFreq(note))
    }
  }
}
