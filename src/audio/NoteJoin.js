// Joins individual note signals into a note bundle -- the inverse of NoteSplit:
// member signal inputs on the left, one `note` group output on the right.
const NOTE = ['gate', 'freq', 'key', 'vel', 'pressure']

export default class NoteJoin {
  static get config() {
    return {
      name:    'Note Join',
      cat:     'note',
      width:   1,
      height:  2,
      inputs:  Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      outputs: Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      ui: [{ui: 'group', output: 'note', ports: NOTE}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      for (const m of NOTE) outputs[m][vo].set(inputs[m][vo])
    }
  }
}
