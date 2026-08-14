// Random walk: a bounded "drunk" random signal.  On each rising edge of `gate`
// the value takes a random step and is reflected back into [-1, 1] (so
// 0.9 + 0.15 -> 0.95), so it wanders the full range without sticking at the
// rails.  Feed it into a SampleHold (clocked by the same gate) to snapshot/glide
// it into a tempo-synced random LFO.
//
// `mag` is the STEP SIZE as a fraction of the whole range -- it sets the walk's
// character, not its amplitude.  The output spans [-1, 1] at any setting; what
// changes is how far one step may travel, so a small `mag` drifts and a large
// one jumps.  At 100% the step is +/-2, a window of exactly one period of the
// reflection above (a period-4 triangle fold), which lands the new value
// uniformly anywhere in the range whatever the old one was -- so 100% is
// literally "pick at random", with no memory of where it had got to.
export default class RandomWalk {
  constructor(ctx) {
    this.value    = new Float32Array(ctx.voices.length)  // Walk position
    this.lastGate = new Float32Array(ctx.voices.length)
    this.seeds    = new Uint32Array(ctx.voices.length)
    for (let i = 0; i < this.seeds.length; i++)
      this.seeds[i] = ctx.nextSeed()
  }


  static get config() {
    return {
      name:   'Random Walk',
      cat:    'random',
      // Its own stream per voice (the seeds above), so it is worth running per
      // voice: it joins a voice domain it feeds.  See engine/VoiceDomains.js.
      perVoice: true,
      width:  1,
      height: 1,
      inputs: {
        gate: {type: 'signal'},
        mag: {
          type: 'scalar', scale: 'linear', min: 0, max: 1, default: 0.3,
          format: 'percent', help: 'Step size, as a fraction of the range',
        },
        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
      },
      outputs: {signal: {type: 'signal'}},
      ui: [
        {input: 'mag', ui: 'knob', format: 'percent', l: 0, t: 0, w: 0.62,
          h: 1},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar', r: 0, t: 0.28,
          w: 0.36, h: 0.44},
      ],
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

      const gate    = inputs.gate[vo]
      const out     = outputs.signal[vo]
      const bipolar = 0 < inputs.bipolar[vo]
      const mag     = inputs.mag[vo] * 2   // A fraction of the range's width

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
        out[s] = bipolar ? v : v * 0.5 + 0.5
      }

      this.value[vo]    = v
      this.lastGate[vo] = lt
    }
  }
}
