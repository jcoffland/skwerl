import FDN              from '../algo/FDN.js'
import FracDelay        from '../algo/FracDelay.js'
import SchroederAllpass from '../algo/SchroederAllpass.js'

const MAX_SIZE = 2       // What the delay lines are allocated for
const MAX_PRE  = 0.2     // Seconds
const SLEW     = 1e-3    // Delay-time one-pole, ~7.6Hz at 48k
const IN_GAIN  = 0.35

// Input diffusion: coprime allpass times in samples at 44.1kHz, 2.3 to 4.8ms.
// Smearing the input before it reaches the network is what gives an attack a
// texture instead of a click, and no comb-and-allpass reverb has it -- there
// the allpasses sit AFTER the combs and only diffuse what those emit.
const DIFF = [211, 167, 127, 101]

// Early reflections: taps off the pre-delay line at incommensurate times with
// alternating signs.  This is the stage whose absence makes a plain Schroeder
// reverb sound detached from its source -- it has nothing between the dry
// signal and the tail's first arrival.
const ER = [
  {t: 0.0043, g:  0.84, ch: 0},
  {t: 0.0079, g: -0.72, ch: 1},
  {t: 0.0131, g:  0.62, ch: 0},
  {t: 0.0197, g:  0.51, ch: 1},
  {t: 0.0283, g: -0.42, ch: 0},
  {t: 0.0397, g:  0.34, ch: 1},
  {t: 0.0533, g: -0.27, ch: 1},
  {t: 0.0691, g:  0.22, ch: 0},
]

const MAX_ER   = 0.07    // Longest tap above, for the pre-delay allocation
const REF_RATE = 44100


export default class FDNReverb {
  constructor(ctx) {
    const scale = ctx.rate / REF_RATE

    this.diffLen = DIFF.map(n => n * scale)
    this.er      = ER.map(t => ({...t, s: t.t * ctx.rate}))
    this.voices  = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        fdn:  new FDN(ctx.rate, MAX_SIZE),
        pre:  Array.from({length: _CHS_},
          () => new FracDelay((MAX_PRE + MAX_ER) * ctx.rate)),
        diff: Array.from({length: _CHS_}, () =>
          this.diffLen.map(len => new SchroederAllpass(len))),
        wet:   new Float32Array(2),
        early: new Float32Array(_CHS_),
      }
  }


  static get config() {
    return {
      cat:    'fx',
      width:  3,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        size:  {
          type:    'signal',
          min:     0.25,
          max:     MAX_SIZE,
          default: 1,
        },
        // A time, not a feedback amount: the per-line gains are derived from it
        // and each line's own length, so this reads in seconds and means it
        decay: {
          type:    'signal',
          scale:   'log',
          min:     0.1,
          max:     30,
          default: 2,
          format:  'duration',
        },
        // The high band's SHARE of the decay time, not a cutoff -- 0.3 means the
        // top above 3kHz rings for a third as long as the middle.  A frequency
        // here could not also promise an accurate decay time, because a
        // one-pole's corner and its depth are one parameter, not two.
        damp:  {
          type:    'signal',
          scale:   'log',
          min:     0.05,
          max:     1,
          default: 0.3,
          format:  'freq',
        },
        // And the low band's multiple of it.  Over 1 is a bass bloom, under 1 a
        // tight tail -- a real room is never flat across the spectrum.
        bass:  {
          type:    'signal',
          min:     0.25,
          max:     4,
          default: 1.3,
        },
        diff:  {
          type:    'signal',
          min:     0,
          max:     0.85,
          default: 0.62,
        },
        pre:   {
          type:    'signal',
          min:     0,
          max:     MAX_PRE,
          default: 0.02,
          format:  'duration',
        },
        early: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.35,
        },
        mod:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.2,
        },
        width: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
        },
        mix:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.3,
        },
        freeze: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {audio: {type: 'audio'}},

      // Two rows of six: the tail's shape on top, what feeds and places it
      // underneath
      ui: [
        {input: 'size',  ui: 'knob', l: 0.02, t: 0.05, w: 0.48, h: 0.85},
        {
          input:  'decay',
          ui:     'knob',
          l: 0.51, t: 0.05, w: 0.48, h: 0.85
        },
        {
          input:  'damp',
          ui:     'knob',
          l: 1.00, t: 0.05, w: 0.48, h: 0.85
        },
        {input: 'bass',  ui: 'knob', l: 1.49, t: 0.05, w: 0.48, h: 0.85},
        {input: 'diff',  ui: 'knob', l: 1.98, t: 0.05, w: 0.48, h: 0.85},
        {input: 'mix',   ui: 'knob', l: 2.47, t: 0.05, w: 0.48, h: 0.85},

        {
          input:  'pre',
          ui:     'knob',
          l: 0.02, t: 1.00, w: 0.48, h: 0.85
        },
        {input: 'early', ui: 'knob', l: 0.51, t: 1.00, w: 0.48, h: 0.85},
        {input: 'mod',   ui: 'knob', l: 1.00, t: 1.00, w: 0.48, h: 0.85},
        {input: 'width', ui: 'knob', l: 1.49, t: 1.00, w: 0.48, h: 0.85},
        {
          input: 'freeze',
          ui:    'button',
          icon:  'Snowflake',
          l: 2.02, t: 1.15, w: 0.48, h: 0.45
        },
      ]
    }
  }


  reset() {
    for (const voice of this.voices) {
      voice.fdn.reset()
      for (const pre of voice.pre) pre.reset()
      for (const chain of voice.diff) for (const ap of chain) ap.reset()
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = this.voices[vo]

      // A tail cannot outlive its voice: an inactive voice's output is not read
      // downstream, so keeping one running would only leak into the next note
      if (!ctx.voices[vo].active) {
        voice.fdn.reset()
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.pre[ch].reset()
          for (const ap of voice.diff[ch]) ap.reset()
        }

        continue
      }

      const freeze = 0.5 < inputs.freeze[vo]
      const gain   = freeze ? 0 : IN_GAIN
      const fdn    = voice.fdn
      const wet    = voice.wet

      // The per-line gains need three exps each, so they are set once a block
      // off the first sample.  These are all smooth controls; a step this small
      // in a feedback gain is inaudible, where a step in a delay time would not
      // be.  Freeze asks for a decay no control can reach, and flat with it.
      fdn.setDecay(freeze ? 1e9 : inputs.decay[vo][0],
        freeze ? 1 : inputs.damp[vo][0],
        freeze ? 1 : inputs.bass[vo][0], inputs.size[vo][0])

      for (let s = 0; s < _BLOCK_; s++) {
        const size  = inputs.size[vo][s]
        const g     = inputs.diff[vo][s]
        // A frozen loop has no decay to outrun the allpass interpolator's own
        // small contribution, so its heads have to hold still.  See FDN.process
        const mod   = freeze ? 0 : inputs.mod[vo][s]
        const delay = inputs.pre[vo][s] * ctx.rate
        const early = inputs.early[vo][s]
        const width = inputs.width[vo][s]
        const mix   = inputs.mix[vo][s]

        const same  = width * 0.5 + 0.5
        const cross = (1 - width) * 0.5

        voice.early[0] = voice.early[1] = 0

        for (let ch = 0; ch < _CHS_; ch++) {
          const pre = voice.pre[ch]
          let x     = pre.read(delay, SLEW)
          pre.write(inputs.audio[vo][ch][s] * gain)

          // Diffuse what reaches the network, and take the early pattern from
          // the same line at its own fixed times
          const chain = voice.diff[ch]
          for (let i = 0; i < chain.length; i++)
            x = chain[i].process(x, this.diffLen[i], g, SLEW)

          wet[ch] = x
        }

        for (const tap of this.er)
          voice.early[tap.ch] +=
            voice.pre[tap.ch].tap(delay + tap.s) * tap.g

        fdn.process(wet[0], wet[1], size, mod, SLEW, wet)

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry  = inputs.audio[vo][ch][s]
          const tail = wet[ch] + voice.early[ch] * early
          const out  = tail * same + (wet[ch ^ 1] +
            voice.early[ch ^ 1] * early) * cross

          outputs.audio[vo][ch][s] = dry + (out - dry) * mix
        }
      }
    }
  }
}
