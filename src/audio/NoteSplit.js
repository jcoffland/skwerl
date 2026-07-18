// Splits a note bundle into its individual signals.  Mainly a UI convenience:
// the `note` group input is one dot/wire, fanned out to the member signals so
// they can be routed independently (e.g. freq -> Oscillator, gate -> ADSR).
const NOTE = ['gate', 'freq', 'key', 'vel', 'pressure']

export default class NoteSplit {
  static get config() {
    return {
      name:    'Note Split',
      cat:     'note',
      width:   1,
      height:  2,
      inputs:  Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      outputs: Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      ui: [{ui: 'group', input: 'note', ports: NOTE}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      for (const m of NOTE) outputs[m][vo].set(inputs[m][vo])
    }
  }
}
