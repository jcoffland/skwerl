// Sample & Hold: latches `signal` on each rising edge of `gate` and holds it
// until the next gate.  `smooth` ramps toward the held value for smooth vs
// stepped output.  Feed it a RandomWalk (clocked by the same gate) for a
// tempo-synced random LFO, or freeze any control signal.
//
// `smooth` is a fraction of the CLOCK'S OWN INTERVAL, not a time: the gate is
// measured, and the ramp spans `smooth` of the gap between edges, so at 100% the
// output arrives exactly as the next value lands.  That keeps the glide's shape
// at any rate.  A slew measured in seconds instead becomes a low-pass well below
// the gate rate once the clock is fast, and the output collapses to the mean of
// the sequence rather than following it -- a random LFO stuck in the middle.
//
// The interval is only known from the second edge on; before that it steps.
export default class SampleHold {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.held     = new Float32Array(voices)
    this.out      = new Float32Array(voices)
    this.lastGate = new Float32Array(voices)
    this.period   = new Float32Array(voices)  // Measured samples per gate
    this.since    = new Float32Array(voices)  // Samples since the last edge
    this.left     = new Int32Array(voices)    // Ramp samples still to go
    this.inc      = new Float32Array(voices)  // Ramp step
    this.primed   = new Uint8Array(voices)    // Seen an edge, so `since` is real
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
          type: 'scalar', scale: 'linear', min: 0, max: 1, default: 0,
          format: 'percent', help: 'Glide, as a fraction of the gate interval',
        },
      },
      outputs: {signal: {type: 'signal'}},
      ui: [{input: 'smooth', ui: 'knob', format: 'percent'}],
    }
  }


  reset() {
    this.held.fill(0)
    this.out.fill(0)
    this.lastGate.fill(0)
    this.period.fill(0)
    this.since.fill(0)
    this.left.fill(0)
    this.inc.fill(0)
    this.primed.fill(0)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const inp    = inputs.signal[vo]
      const gate   = inputs.gate[vo]
      const out    = outputs.signal[vo]
      const smooth = inputs.smooth[vo]

      let held  = this.held[vo]
      let o     = this.out[vo]
      let lt    = this.lastGate[vo]
      let per   = this.period[vo]
      let since = this.since[vo]
      let left  = this.left[vo]
      let inc   = this.inc[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        if (0 < gate[s] && lt <= 0) {
          if (this.primed[vo]) per = since        // The clock's own interval
          this.primed[vo] = 1
          since = 0

          held = inp[s]                           // Latch on rising edge
          left = Math.round(smooth * per)         // Ramp over that much of it
          if (left) inc = (held - o) / left
          else o = held
        }

        lt = gate[s]

        if (left) {
          o += inc
          if (!--left) o = held                   // Land exactly, whatever drift
        }

        out[s] = o
        since++
      }

      this.held[vo]     = held
      this.out[vo]      = o
      this.lastGate[vo] = lt
      this.period[vo]   = per
      this.since[vo]    = since
      this.left[vo]     = left
      this.inc[vo]      = inc
    }
  }
}
