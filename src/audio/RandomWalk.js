// Random walk: a bounded "drunk" random signal.  On each rising edge of `gate`
// the value takes a random step and is reflected back into [-1, 1] (so
// 0.9 + 0.15 -> 0.95), so it wanders the full range without sticking at the
// rails.  Feed it into a SampleHold (clocked by the same gate) to snapshot/glide
// it into a tempo-synced random LFO.
//
// `mag` is the STEP SIZE, in output units: at 100% one step may travel a full
// unit either way.  It sets the walk's character, not its amplitude -- the
// output spans [-1, 1] at any setting, because the reflection above leaves the
// walk uniform over the range -- so a small `mag` drifts and a large one jumps.
//
// Each voice starts at a random point, not at 0.  Reaching that same uniform
// spread from a standing start takes on the order of (2/step)^2 steps, so
// voices that begin together stay together for thousands of them, and what you
// see meanwhile is a wiggle whose width is `mag` -- a step knob behaving like a
// depth knob, over exactly the window anyone actually watches.
export default class RandomWalk {
  constructor(ctx) {
    this.value    = new Float32Array(0)  // Walk position
    this.lastGate = new Float32Array(0)
    this.seeds    = new Uint32Array(0)
    this.setVoices(ctx)
  }


  // The domain's width changed.  Every voice that already has a walk keeps its
  // position and its stream: a width change comes from an edit somewhere else
  // in the patch -- the polyphony, a rewiring -- and the walk must not jump
  // because of one.  Only the new slots start somewhere fresh.
  setVoices(ctx) {
    const n   = ctx.voices.length
    const had = Math.min(this.seeds.length, n)
    const fit = a => {
      const b = new a.constructor(n)
      b.set(a.subarray(0, had))
      return b
    }

    this.value    = fit(this.value)
    this.lastGate = fit(this.lastGate)
    this.seeds    = fit(this.seeds)

    for (let vo = had; vo < n; vo++) {
      this.seeds[vo] = ctx.nextSeed()
      this.value[vo] = this._rand(vo)
    }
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
          format: 'percent',
        },
        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
      },
      outputs: {signal: {type: 'signal'}},
      ui: [
        {input: 'mag', ui: 'knob', l: 0, t: 0, w: 0.62, h: 1},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar', r: 0, t: 0.28,
          w: 0.36, h: 0.44},
      ],
    }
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
      const mag     = inputs.mag[vo]       // The step's half width, in units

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
