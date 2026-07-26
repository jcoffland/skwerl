// Sample & Hold: latches `signal` on each rising edge of `gate` and holds it
// until the next gate.  `smooth` glides toward the held value (a one-pole slew
// time) for smooth vs stepped output.  Feed it a RandomWalk (clocked by the
// same gate) for a tempo-synced random LFO, or freeze any control signal.
export default class SampleHold {
  constructor(ctx) {
    this.held     = new Float32Array(ctx.voices.length)
    this.out      = new Float32Array(ctx.voices.length)
    this.lastGate = new Float32Array(ctx.voices.length)
    this.invRate  = ctx.invRate
  }


  static get config() {
    return {
      name:    'S&H',
      cat:     'utility',
      width:   1,
      height:  1,
      inputs:  {
        signal: {type: 'signal'},
        gate:   {type: 'signal'},
        smooth: {
          type: 'scalar', scale: 'log', min: 0, max: 1, default: 0,
          format: 'duration', help: 'Glide time',
        },
      },
      outputs: {signal: {type: 'signal'}},
      ui: [{input: 'smooth', ui: 'knob'}],
    }
  }


  reset() {
    this.held.fill(0)
    this.out.fill(0)
    this.lastGate.fill(0)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const inp  = inputs.signal[vo]
      const gate = inputs.gate[vo]
      const out  = outputs.signal[vo]
      const tau  = inputs.smooth[vo]
      const coef = 0 < tau ? 1 - Math.exp(-this.invRate / tau) : 1

      let held = this.held[vo]
      let o    = this.out[vo]
      let lt   = this.lastGate[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        if (0 < gate[s] && lt <= 0) held = inp[s]   // Latch on rising edge
        lt     = gate[s]
        o     += (held - o) * coef                  // Glide toward held
        out[s] = o
      }

      this.held[vo]     = held
      this.out[vo]      = o
      this.lastGate[vo] = lt
    }
  }
}
