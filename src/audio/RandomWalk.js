// Random walk: a bounded "drunk" random signal.  On each rising edge of `gate`
// the value takes a random step of up to +/-`mag` and is reflected back into
// [-1, 1] (so 0.9 + 0.15 -> 0.95), so it wanders the full range without
// sticking at the rails.  `mag` is the STEP SIZE -- it changes the walk's
// character, not just its amplitude.  Feed it into a SampleHold (clocked by the
// same gate) to snapshot/glide it into a tempo-synced random LFO.
export default class RandomWalk {
  constructor(ctx) {
    this.value    = new Float32Array(ctx.voices.length)  // Walk position
    this.lastGate = new Float32Array(ctx.voices.length)
    this.seeds    = new Uint32Array(ctx.voices.length)
    for (let i = 0; i < this.seeds.length; i++)
      this.seeds[i] = (ctx.seed * 0x100000000 + i * 2654435761) >>> 0
  }


  static get config() {
    return {
      name:   'Random Walk',
      cat:    'random',
      width:  1,
      height: 1,
      inputs: {
        gate: {type: 'signal'},
        mag: {
          type: 'scalar', scale: 'linear', min: 0, max: 1, default: 0.3,
          format: 'percent', help: 'Step size',
        },
      },
      outputs: {signal: {type: 'signal'}},
      ui: [{input: 'mag', ui: 'knob', format: 'percent'}],
    }
  }


  reset() {
    this.value.fill(0)
    this.lastGate.fill(0)
  }


  _rand(vo) {
    // LCG, same generator as Noise; returns [-1, 1)
    this.seeds[vo] = (this.seeds[vo] * 1664525 + 1013904223) >>> 0
    return this.seeds[vo] / 0xFFFFFFFF * 2 - 1
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const gate = inputs.gate[vo]
      const out  = outputs.signal[vo]
      const mag  = inputs.mag[vo]

      let v  = this.value[vo]
      let lt = this.lastGate[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        if (0 < gate[s] && lt <= 0) {
          v += this._rand(vo) * mag

          // Reflect back into [-1, 1]
          while (1 < v || v < -1) {
            if (1 < v) v = 2 - v
            else v = -2 - v
          }
        }
        lt     = gate[s]
        out[s] = v
      }

      this.value[vo]    = v
      this.lastGate[vo] = lt
    }
  }
}
