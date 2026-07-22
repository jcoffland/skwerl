// Routes a single note out of a note bundle, collapsed to one voice -- the
// drum-machine primitive.  Finds the most-recent active voice playing `match`
// and emits it on voice 0; `collapse: true` makes everything downstream mono
// (the triggered instrument + its effects run once, not per voice).
import {NOTE, freqToNote, NOTE_MATCH_DELTA} from '../engine/note.js'

export default class NoteGate {
  static get config() {
    return {
      name:     'Note Gate',
      cat:      'note',
      collapse: true,
      width:    1,
      height:   1,
      inputs: {
        ...Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
        match: {type: 'scalar', default: 60, min: 0, max: 127, step: 1},
      },
      outputs: Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      ui: [
        {ui: 'group', input: 'note',  ports: NOTE},
        {ui: 'group', output: 'note', ports: NOTE},
        {ui: 'number', input: 'match', format: 'note', align: 'center'},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    const match = Math.round(inputs.match[0])

    for (let s = 0; s < _BLOCK_; s++) {
      // Most-recent active voice playing `match` (retrigger from newer hits)
      let best = -1, bestCount = -Infinity
      for (let vo = 0; vo < ctx.voices.length; vo++) {
        const voice = ctx.voices[vo]
        if (!voice.active ||
          Math.abs(freqToNote(inputs.freq[vo][s]) - match) > NOTE_MATCH_DELTA)
          continue
        const count = voice.count ?? 0
        if (best < 0 || count >= bestCount) {best = vo; bestCount = count}
      }

      for (const m of NOTE)
        outputs[m][0][s] = best < 0 ? 0 : inputs[m][best][s]
    }
  }
}
