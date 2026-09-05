// Slew: how fast a signal is allowed to change.  Which is a glide when what is
// on it is a pitch, a lag when it is a control, and an envelope follower's
// attack and release when it is a level -- one operation, and the reason it is
// its own component rather than a knob on any of those.
//
// Nothing here knows about notes.  A slew is a pure signal operation, so a
// voice starting does not reset it and there is no retrigger: whatever arrives
// is chased at the rate the ports allow.  A patch wanting a jump asks for a
// rate of zero, and a MONO glide -- one voice, legato -- is what falls out of
// that with no special case anywhere.
//
// `log` is what makes it musical.  A frequency chased at a fixed number of Hz
// per second glides fast at the bottom of the keyboard and crawls at the top,
// which is not what a portamento is: the ear hears intervals, so the rate has
// to be constant in OCTAVES.  With it on the whole thing runs on log2 of the
// signal, and `up`/`down` are seconds per octave.

export default class Slew {
  constructor(ctx) {
    this.at   = new Float64Array(ctx.voices.length)
    this.on   = new Uint8Array(ctx.voices.length)
    this.prev = 0            // the last value produced, in the SIGNAL's units
    this.any  = false
  }


  static get config() {
    return {
      name:   'Slew',
      cat:    'utility',
      width:  2,
      height: 1,

      inputs: {
        signal: {type: 'signal', bypass: 'signal'},

        // Scalar: a glide time is not a per-sample quantity, and reading one
        // per sample would put an exp in the inner loop for `smooth` to use.
        //
        // Seconds to travel one unit -- one OCTAVE under `log` -- so bigger is
        // slower either way, and 0 is a jump.  In `smooth` they are the time
        // constant instead, which is the same "bigger is slower" and the same
        // seconds, so one format covers both.
        up: {
          type: 'scalar', scale: 'log', min: 0, max: 20, default: 0.1,
          format: 'duration',
        },
        down: {
          type: 'scalar', scale: 'log', min: 0, max: 20, default: 0.1,
          format: 'duration',
        },

        log:  {type: 'scalar', min: 0, max: 1, default: 0},
        mode: {type: 'enum', choices: ['rate', 'smooth'], default: 'rate'},
      },

      outputs: {signal: {type: 'signal'}},

      ui: [
        {input: 'up',   ui: 'knob', l: 0,    t: 0.05, w: 0.62, h: 0.9},
        {input: 'down', ui: 'knob', l: 0.64, t: 0.05, w: 0.62, h: 0.9},
        {input: 'log',  ui: 'button', label: 'oct',
          l: 1.3, t: 0.05, w: 0.68, h: 0.42},
        {input: 'mode', ui: 'select', l: 1.3, t: 0.53, w: 0.68, h: 0.42},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    const smooth = inputs.mode == 'smooth'
    const dt     = 1 / ctx.rate

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const log = 0 < inputs.log[vo]
      const sig = inputs.signal[vo]
      const out = outputs.signal[vo]

      // Both directions resolved once a block: in `rate` these are the units a
      // sample may move, in `smooth` the one-pole coefficients.  A time of 0
      // is a jump, which is a coefficient of 1 and a limit of Infinity -- and
      // the divide is guarded rather than left to produce that, since an
      // Infinity in an accumulator never comes back (see the NaN backstop).
      const ru = inputs.up[vo]
      const rd = inputs.down[vo]
      const cu = smooth ? (ru ? 1 - Math.exp(-dt / ru) : 1) :
        (ru ? dt / ru : Infinity)
      const cd = smooth ? (rd ? 1 - Math.exp(-dt / rd) : 1) :
        (rd ? dt / rd : Infinity)

      let at = this.at[vo]
      let on = this.on[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const x = sig[s]

        // In `log` a signal of zero is not a pitch at all, so there is nothing
        // to chase and nothing to seed from.  An idle voice slot carries 0 --
        // one block of a running transport before a note is played is enough
        // -- and seeding from that left the state twenty-odd octaves under the
        // first note, which then took `up` seconds an OCTAVE to crawl up to:
        // seconds of silence before anything sounded, since a frequency that
        // low never wraps a phase and so never strikes a grain.
        //
        // Held rather than snapped, so a gap between notes keeps the pitch the
        // last one reached and the next one glides from there.
        if (log && !(0 < x)) {
          out[s] = on ? Math.pow(2, at) : x
          continue
        }

        // Where a fresh voice departs from, and it depends on whether this is
        // a MONO patch.
        //
        // Mono: from `prev`, the last value this component produced.  Not the
        // voice's own signal, which is the obvious answer and gives no glide at
        // all -- a component carries twice its polyphony in slots, so even a
        // one-voice MIDI In answers a legato note on the OTHER slot while the
        // first is still releasing, and a fresh slot seeded from its own note
        // is seeded from where it was going.
        //
        // POLY: from its own signal.  A chord is not a glide: seeding one note
        // from another's pitch slides every new voice in from wherever the last
        // one happened to be, which is audible as a swoop per note and, on
        // anything reading the pitch as a period, as a click.
        //
        // Decided from `nVoices` rather than a setting, because it is not a
        // taste -- gliding between two notes that sound AT ONCE has no meaning.
        if (!on) {
          on = 1
          const mono = ctx.nVoices < 2
          const from = mono && this.any && (!log || 0 < this.prev)
            ? this.prev : x
          at = log ? Math.log2(from) : from
          this.any = true
        }

        const want = log ? Math.log2(x) : x
        const d    = want - at

        // Settled: pass the input through untouched rather than round-tripping
        // it through a log and a pow, which is both cheaper and exact -- a
        // settled glide has to be a wire, not an approximation of one
        if (!d) {out[s] = x; continue}

        const c = 0 < d ? cu : cd

        if (smooth) at += d * c
        else if (Math.abs(d) <= c) at = want
        else at += 0 < d ? c : -c

        out[s] = log ? Math.pow(2, at) : at
      }

      this.on[vo] = on

      this.at[vo] = at
      if (on) this.prev = log ? Math.pow(2, at) : at
    }
  }
}
