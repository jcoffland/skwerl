export default class GrooveOut {
  static get config() {
    return {
      name:   'Groove Out',
      cat:    'i/o',
      sink:   true,
      width:  1,
      height: 1,
      inputs: {phase: {type: 'signal'}},
      ui: [{ui: 'icon', name: 'PhaseIn'}],
    }
  }


  process(inputs, outputs, ctx) {
    if (inputs.phase.connected)
      ctx.grooveOut.set(inputs.phase[0])
  }
}
