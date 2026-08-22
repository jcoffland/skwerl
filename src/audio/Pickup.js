import FracDelay      from '../algo/FracDelay.js'
import {onePoleCoef}  from '../algo/util.js'

const MIN_FREQ = 20      // What the comb line is allocated for
const REF_HZ   = 1000    // Where the differentiator is unity
const APER_TOP = 18000   // Aperture one-pole at coil 0
const APER_BOT = 400     // ... and at coil 1
const DEN_MIN  = 0.6     // The field cannot invert; also caps the law's gain

// The nonlinearity is a function of displacement over GAP -- a ratio -- and a
// signal here is not in millimetres, so the knob is the scale between the two
// and its effect is LINEAR IN HOW HOT THE INPUT IS.  Measured on a 500Hz sine,
// the same knob sweep was worth 0.9%-3.7% of second harmonic at 0.02 in and
// 23%-97% at 0.5 in, so no one scale serves every level.
//
// Squared, so the taper is usable at the bottom, and 16 so that a string
// arriving at a tenth of full scale -- what `StringModel` delivers -- has its
// whole knob inside the region where the law behaves.  Above about a*x = 1 the
// inverse square is into its own divergence, and there the level jumps while
// the wave flat-tops toward a square, which THROWS AWAY the even harmonics that
// are the point.  Bounding that was tried both ways, a higher DEN_MIN and a
// saturator on the output, and both only flatten it sooner.  A real pickup is
// worth a few percent anyway: heavy distortion is an amplifier, which is a
// `Shaper` downstream and not this component's business.
const DRIVE_MAX = 16
const SLEW     = 0.02    // Comb-position one-pole, ~150Hz at 48k


// A magnetic pickup, which is most of what makes an electric guitar sound like
// one.  Four things, none of them the string and none of them the amplifier:
//
//  - WHERE it sits along the string, which is a comb -- the partial whose node
//    is over the coil is not there at all
//  - how wide the coil is, so it averages a span of string rather than a point
//  - that a coil senses flux CHANGING, so it differentiates
//  - its own inductance against the cable capacitance, a resonance at 2-5kHz
//    that is the single most recognizable thing about the sound
//
// Plus the nonlinearity: the field falls off with distance, so the string's own
// motion modulates its own sensitivity.  All feedforward, so this is a node of
// its own rather than something the string has to contain -- and it works on
// anything, not only on a `String`.
export default class Pickup {
  constructor(ctx) {
    const max = ctx.rate / MIN_FREQ + 8

    this.diff   = 1 / (2 * Math.sin(Math.PI * REF_HZ / ctx.rate))
    this.voices = Array.from({length: ctx.voices.length}, () => ({
      combs: Array.from({length: _CHS_}, () => new FracDelay(max)),
      ap:    new Float32Array(_CHS_),   // Aperture one-pole
      x1:    new Float32Array(_CHS_),   // Differentiator
      ic1:   new Float32Array(_CHS_),   // Coil resonance
      ic2:   new Float32Array(_CHS_),
    }))
  }


  static get config() {
    return {
      cat:    'fx',
      width:  2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        freq: {
          type:    'signal',
          scale:   'log',
          min:     MIN_FREQ,
          max:     4000,
          default: 110,
          format:  'freq',
        },
        // Log, because what is heard is WHICH partial sits over the coil
        pos:  {type: 'signal', scale: 'log', min: 0.01, max: 0.5,
          default: 0.09, format: 'percent'},
        coil: {type: 'signal', min: 0, max: 1, default: 0.3,
          format: 'percent'},
        tone: {
          type:    'signal',
          scale:   'log',
          min:     200,
          max:     18000,
          default: 3000,
          format:  'freq',
        },
        // A Q, so geometric.  It boosts at the resonance, as every resonance
        // does -- there is no output trim here because a gain multiply is what
        // `Gain Pan` and `Math` are for.
        // To 40, not 12.  The peak keeps sharpening the whole way -- 29 dB over
        // its own skirt at Q 4, 38.6 at 12, 45 at 25, 51 at 50 -- so 12 stopped
        // in the middle of a live control.  Up there a coil is a whistle rather
        // than a pickup, which is the point of having it.
        res:   {type: 'signal', scale: 'log', min: 0.4, max: 40,
          default: 2.5, label: 'Q', format: 'float'},
        // Squared on the way in, so this is a scale rather than the ratio
        // itself -- how hot what feeds it is decides where on the knob the
        // useful part sits, which is what a drive control is
        drive: {type: 'signal', min: 0, max: 1, default: 0.25,
          format: 'percent'},
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'freq',  ui: 'knob', l: 0.02, t: 0.05, w: 0.64, h: 0.90},
        {input: 'pos',   ui: 'knob', l: 0.68, t: 0.05, w: 0.64, h: 0.90},
        {input: 'coil',  ui: 'knob', l: 1.34, t: 0.05, w: 0.64, h: 0.90},
        {input: 'tone',  ui: 'knob', l: 0.02, t: 1.00, w: 0.64, h: 0.90},
        {input: 'res',   ui: 'knob', l: 0.68, t: 1.00, w: 0.64, h: 0.90},
        {input: 'drive', ui: 'knob', l: 1.34, t: 1.00, w: 0.64, h: 0.90},
      ]
    }
  }


  reset() {
    for (const v of this.voices) {
      for (const comb of v.combs) comb.reset()
      v.ap.fill(0)
      v.x1.fill(0)
      v.ic1.fill(0)
      v.ic2.fill(0)
    }
  }


  process(inputs, outputs, ctx) {
    const diff = this.diff

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const v = this.voices[vo]

      // Filter coefficients once a block; the comb's position stays per sample,
      // since it follows the fundamental and so follows a bend
      const aper = APER_TOP *
        Math.pow(APER_BOT / APER_TOP, inputs.coil[vo][0])
      const ac = Math.min(1, onePoleCoef(aper, ctx.rate))
      const tone = Math.min(inputs.tone[vo][0], ctx.rate * 0.49)
      const res  = Math.max(0.1, inputs.res[vo][0])
      const g  = Math.tan(Math.PI * tone / ctx.rate)
      const k  = 1 / res
      const a1 = 1 / (1 + g * (g + k))
      const a2 = g * a1
      const a3 = g * a2

      // Nothing normalizes the resonance.  Dividing its peak back out to bound
      // the output cost 1/Q of the level everywhere, and a resonance IS a boost
      // -- the same one FilterSVF's `res` gives.  What the output stage is for.
      const knob  = inputs.drive[vo][0]
      const drive = knob * knob * DRIVE_MAX

      for (let s = 0; s < _BLOCK_; s++) {
        // A coil `pos` of the way along sees the string through a comb that
        // nulls every 1/pos'th partial: at 0.25, the fourth and every fourth
        const back = inputs.pos[vo][s] *
          ctx.rate / Math.max(MIN_FREQ, inputs.freq[vo][s])

        for (let ch = 0; ch < _CHS_; ch++) {
          const comb = v.combs[ch]
          let x = inputs.audio[vo][ch][s]

          // Halved, so the comb's peaks are unity rather than +6dB
          const d = comb.read(back, SLEW)
          comb.write(x)
          x = (x - d) * 0.5

          v.ap[ch] += (x - v.ap[ch]) * ac
          x = v.ap[ch]

          // Asymmetric and level dependent: the same displacement gives more
          // output toward the pole than away from it, which is where a hard
          // picked note's even harmonics come from.  The amplifier gets the
          // credit for those and almost none of it is the amplifier's.
          if (knob) {
            const den = Math.max(DEN_MIN, 1 - drive * x)
            x = (1 / (den * den) - 1) / (2 * drive)
          }

          // The zero at DC is also what takes back out what the nonlinearity's
          // squared term just added
          const dx = (x - v.x1[ch]) * diff
          v.x1[ch] = x

          // TPT state-variable low pass: the coil against the cable
          const v3 = dx - v.ic2[ch]
          const v1 = a1 * v.ic1[ch] + a2 * v3
          const v2 = v.ic2[ch] + a2 * v.ic1[ch] + a3 * v3

          v.ic1[ch] = 2 * v1 - v.ic1[ch]
          v.ic2[ch] = 2 * v2 - v.ic2[ch]

          outputs.audio[vo][ch][s] = v2
        }
      }
    }
  }
}
