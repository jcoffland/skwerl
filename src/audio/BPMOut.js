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
          format:  'number',
          min:     1,
          max:     1e6,
          default: 120,
        }
      },
      ui: [{
        ui:     'knob',
        input:  'bpm',
        label:  'BPM',
      }]
    }
  }


  // Holding the bus is what keeps the override alive: the block after the last
  // one this ran, the transport goes back to the project's own tempo (see
  // AudioProcessor.computeBlockCtx).
  process(inputs, outputs, ctx) {
    ctx.bpmOut.set(inputs.bpm[0])
    ctx.bpmHeld = true
  }
}
