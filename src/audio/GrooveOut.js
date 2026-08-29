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


  // Claimed only while something is wired.  An unwired Groove Out is not asking
  // for an offset of zero, it is not asking for anything -- so it does not hold
  // the bus, and the engine puts it back rather than leaving the last offset in
  // force for the session (see AudioProcessor.computeBlockCtx).
  process(inputs, outputs, ctx) {
    if (!inputs.phase.connected) return

    ctx.grooveOut.set(inputs.phase[0])
    ctx.grooveHeld = true
  }
}
