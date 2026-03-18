export default class BPMOut {
  static get config() {
    return {
      name:   'BPM Out',
      cat:    'i/o',
      sink:   true,
      width:  1,
      height: 1,
      inputs: {
        bpm: {
          type:    'signal',
          scale:   'log',
          min:     1,
          max:     1e6,
          default: 120,
        }
      },
      ui: [{ui: 'knob', input: 'bpm'}]
    }
  }


  process(inputs, outputs, ctx) {ctx.bpmOut.set(inputs.bpm[0])}
}
