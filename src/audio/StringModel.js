import StringLoop, {loopDelay, STAGES} from '../algo/StringLoop.js'
import {onePoleCoef} from '../algo/util.js'

const MIN_FREQ = 20       // What the delay lines are allocated for
const LN1000   = Math.log(1000)
const SLEW     = 0.02     // Delay-time one-pole, ~150Hz at 48k
const GAIN_MAX = 0.9995   // Round-trip ceiling, whatever the decay asks for
const BRIGHT_MAX = 20000  // Where the brightness knob turns into a bypass
const STIFF_MAX = 0.35    // Share of the loop the dispersion holds at stiff 1
// Delay shortening at tension 1 and full level.  Level dependent, like the
// pickup's field: the envelope of a string picked at a tenth of full scale is a
// few hundredths, so 0.08 was worth 11 cents across the whole knob.
const TENS_MAX = 0.3
const TENS_MIN = 0.5      // ... and it may not shorten the loop past this
const LONG     = 2.2      // How much longer the second polarization rings
const BRIDGE   = 0.4      // Bridge one-pole: the coupling path is not flat
const ALIVE    = 1e-4     // Envelope under which the string has stopped


// A plucked or struck string as a filtered delay loop, twice: two polarizations
// per voice, weakly coupled, which is what gives a real string its beating and
// its double decay -- a fast fall onto a much longer tail.  The pickup faces
// one of them, so what the other holds is heard only through the coupling.
//
// The excitation is patched in rather than built in: a noise burst is a pluck, a
// short sample is a pick, an amplifier's output is feedback howl.  It arrives at
// a POINT on the string, so it also carries the pick-position comb.  A string is
// one dimension, so only the left channel of it is read and the output is the
// same in both -- stereo is a pickup's business, or a pan's.
//
// Every voice runs inside one sample loop rather than one after another, because
// sympathetic coupling is voices reaching each other through a shared bridge and
// there is nowhere else in the engine that could do it.
export default class StringModel {
  constructor(ctx) {
    const max = ctx.rate / MIN_FREQ * 1.02 + 32

    this.list   = new Int32Array(ctx.voices.length)  // Active voices, per block
    this.bridge = 0
    this.voices = Array.from({length: ctx.voices.length}, () => ({
      a: new StringLoop(max),   // The polarization the pickup faces
      b: new StringLoop(max),
      freq: 0, gate: false, held: false,
    }))
  }


  static get config() {
    return {
      name:   'String',
      cat:    'oscillator',
      width:  3,
      height: 2,

      inputs: {
        exc:  {type: 'audio', bypass: 'audio'},
        gate: {type: 'signal'},
        freq: {
          type:    'signal',
          scale:   'log',
          min:     MIN_FREQ,
          max:     4000,
          default: 110,
          format:  'freq',
        },
        decay: {
          type:    'signal',
          scale:   'log',
          min:     0.05,
          max:     120,
          default: 4,
          format:  'duration',
        },
        // A corner in Hz, as every damping control in the project is, rather
        // than the bare coefficient it sets: the top of the range is exactly a
        // bypass, the bottom leaves a string with almost nothing above its
        // fundamental, and it reads in units either way
        bright: {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     BRIGHT_MAX,
          default: 4000,
          format:  'freq',
        },
        stiff:   {type: 'signal', min: 0, max: 1, default: 0.25,
          format: 'percent'},
        // Log, because what is heard is WHICH partial the comb nulls -- 1/pos,
        // so the bottom of the range is where all the change is
        pos:     {type: 'signal', scale: 'log', min: 0.01, max: 0.5,
          default: 0.13, label: 'Pick', format: 'percent'},
        tension: {type: 'signal', min: 0, max: 1,   default: 0.2,
          format: 'percent'},
        // Ranges gridded rather than chosen.  `detune` is an on/off: 0 cents
        // cannot beat at any coupling, 2 already does, and it saturates by 16.
        detune:  {type: 'signal', min: 0, max: 50,  default: 8,
          format: 'cents'},
        // `couple` PEAKS at 0.04 -- 12.8 dB of beating against 0.4 uncoupled --
        // because past there the in-phase mode is damped so hard that only one
        // mode is left, and one mode cannot beat.  So the top of the range is a
        // shorter duller note rather than more shimmer.
        //
        // It runs to 0.2 all the same: the beating is still falling between 0.1
        // and 0.2 (3.2 dB to 1.5) and the decay is still opening out (-11.5 to
        // -10.2 dB/s), so 0.1 stopped before the control did.  Above 0.2 it is
        // flat to 0.8 on both, which is where it really ends.
        couple:  {type: 'signal', min: 0, max: 0.2, default: 0.04,
          format: 'percent'},
        // What this is for is a string held without being picked, and measured
        // that way -- a neighbour an octave up plucked, this one silent -- it
        // never stops climbing: the held string comes up to 9.5 dB under the
        // plucked one at 0.1, 6.7 at 0.2, 2.5 at 0.7 and 1.2 at 1.  So the
        // range runs the whole way.  The junction stays passive there by
        // construction: at 1 the in-phase mode loses the entire common sum,
        // which is an eigenvalue of zero, not of more than one.
        //
        // Still 0 by default.  The halo is paid for by every other string, and
        // in a patch where every voice is PICKED it is masked by the direct
        // sound while the cost is not.
        symp:    {type: 'signal', min: 0, max: 1, default: 0,
          format: 'percent'},
        // Under ~30ms a release is indistinguishable from instant, so the
        // decade below that was knob travel that did nothing
        mute: {
          type:    'signal',
          scale:   'log',
          min:     0.03,
          max:     8,
          default: 0.15,
          format:  'duration',
        },
      },

      outputs: {audio: {type: 'audio'}},

      // The string itself on the top row, what makes it an instrument under it
      ui: [
        {input: 'freq',    ui: 'knob', l: 0.03, t: 0.05, w: 0.58, h: 0.90},
        {input: 'decay',   ui: 'knob', l: 0.62, t: 0.05, w: 0.58, h: 0.90},
        {input: 'bright',  ui: 'knob', l: 1.21, t: 0.05, w: 0.58, h: 0.90},
        {input: 'stiff',   ui: 'knob', l: 1.80, t: 0.05, w: 0.58, h: 0.90},
        {input: 'pos',     ui: 'knob', l: 2.39, t: 0.05, w: 0.58, h: 0.90},
        {input: 'tension', ui: 'knob', l: 0.03, t: 1.00, w: 0.58, h: 0.90},
        {input: 'detune',  ui: 'knob', l: 0.62, t: 1.00, w: 0.58, h: 0.90},
        {input: 'couple',  ui: 'knob', l: 1.21, t: 1.00, w: 0.58, h: 0.90},
        {input: 'symp',    ui: 'knob', l: 1.80, t: 1.00, w: 0.58, h: 0.90},
        {input: 'mute',    ui: 'knob', l: 2.39, t: 1.00, w: 0.58, h: 0.90},
      ]
    }
  }


  reset() {
    this.bridge = 0

    for (const v of this.voices) {
      v.a.reset()
      v.b.reset()
      v.gate = v.held = false
      v.freq = 0
    }
  }


  process(inputs, outputs, ctx) {
    const list = this.list
    let n = 0

    // Everything a filter coefficient is derived from is read once a block: the
    // exp, the atan2s and the pow would otherwise run 128 times for an answer
    // that moves by nothing.  The fundamental itself stays per sample, because
    // a bend and a vibrato are the whole point of it.
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const v    = this.voices[vo]
      const f0   = Math.max(MIN_FREQ, inputs.freq[vo][0])
      const gate = 0 < inputs.gate[vo][0]

      // A voice is reused, and its lines still hold the last note.  A new pitch
      // on one is a new string, so it starts clean; the SAME pitch again is a
      // second pluck of a string that is still ringing, which is a sound of its
      // own and the reason this is not just "reset on every note".
      if (gate && !v.gate && 0.005 < Math.abs(f0 - v.freq) / f0) {
        v.a.reset()
        v.b.reset()
        v.held = false
      }

      if (gate) v.held = true

      // Lifting a finger damps the string.  Nothing has ever gated this voice
      // -- an excitation patched in with no gate -- so there is no release to
      // damp and it rings for its decay time.
      const rel  = v.held && !gate
      const t60  = Math.max(0.01,
        rel ? inputs.mute[vo][0] : inputs.decay[vo][0])
      const hz   = inputs.bright[vo][0]
      const damp = BRIGHT_MAX <= hz ? 1
        : Math.min(1, onePoleCoef(hz, ctx.rate))

      // What has to hold across the range is the dispersion's share of the
      // LOOP, not its coefficient.  These allpasses only bend the band where
      // their own delay is comparable to a period, so a fixed coefficient
      // stretches nothing at all on a low string and swamps a high one; sized
      // against the loop, the same setting is the same inharmonicity anywhere.
      // Square root because the stretch goes as the square of that share, so
      // without it nine tenths of the knob does nothing and the last tenth does
      // all of it
      const tau  = Math.max(1, STIFF_MAX *
        Math.sqrt(inputs.stiff[vo][0]) * ctx.rate / f0 / STAGES)
      const disp = (1 - tau) / (1 + tau)

      // Coupling is per SAMPLE, so its strength is also what it adds to the
      // round trip: a gain of 0.9995 plus a coupling of anything, added to the
      // other loop's input, is an oscillator -- 59x over 20s at 0.05, measured.
      //
      // What a bridge really is is a JUNCTION, and that is both the stable form
      // and the interesting one.  Everything arriving at it is summed, and each
      // loop gets its own return less a share of that sum, so the IN-PHASE part
      // -- the only part that actually moves a bridge -- loses (1 - 2*couple)
      // while the anti-phase part keeps all of it.  Two modes with two decay
      // rates from one control, which is the double decay a real plucked string
      // has, and beating once `detune` puts them at two frequencies.
      //
      // Stability comes free: the junction's own matrix has eigenvalues 1 and
      // 1 - 2*couple, so it can never make energy, and the loop gains are all
      // under 1.  A rotation is stable too, and it is what I tried first, but a
      // rotation preserves the norm exactly -- both modes then decay at the same
      // rate and the pair does not beat at all.
      v.mu     = inputs.couple[vo][0]
      v.symp   = inputs.symp[vo][0]
      v.gain   = Math.min(GAIN_MAX, Math.exp(-LN1000 / (t60 * f0)))
      v.gainB  = Math.min(GAIN_MAX, Math.exp(-LN1000 / (t60 * LONG * f0)))
      v.damp   = damp
      v.disp   = disp
      v.comp   = loopDelay(2 * Math.PI * f0 / ctx.rate, damp, disp)
      v.ratio  = Math.pow(2, inputs.detune[vo][0] / 1200)
      v.tens   = inputs.tension[vo][0] * TENS_MAX
      v.pos    = inputs.pos[vo][0]
      v.freq   = f0
      v.gate   = gate

      list[n++] = vo
    }

    const rate = ctx.rate
    // The sum is normalized by how many strings are on the bridge.  A real one
    // moves more the more it carries, so the coupling should grow with the
    // count -- but then a chord is mush and an eighth voice can push the
    // junction past passive, and neither is worth having.
    const share = n ? 1 / n : 0

    for (let s = 0; s < _BLOCK_; s++) {
      let common = 0

      // Every string's return before any of them is written: one junction, and
      // what it takes from each depends on what all of them brought to it.  The
      // bridge is driven by the plane the pickup faces, which is the one the
      // pick put the energy into.
      for (let i = 0; i < n; i++) {
        const vo  = list[i]
        const v   = this.voices[vo]

        v.len = rate / Math.max(MIN_FREQ, inputs.freq[vo][s])
        // Pulling the string harder raises its average tension, so a hard pluck
        // starts sharp and settles as it decays
        v.la  = v.len * Math.max(TENS_MIN, 1 - v.tens * v.a.env) - v.comp
        v.fa  = v.a.step(v.la, v.gain, v.damp, v.disp, SLEW)
        v.fb  = v.b.step(v.la * v.ratio, v.gainB, v.damp, v.disp, SLEW)

        common += v.fa
      }

      this.bridge += (common * share - this.bridge) * BRIDGE
      const bridge = this.bridge

      for (let i = 0; i < n; i++) {
        const vo  = list[i]
        const v   = this.voices[vo]
        const exc = inputs.exc[vo][0][s]
        const taken = v.mu * (v.fa + v.fb) + v.symp * bridge

        // Plucked `pos` of the way along, the wave heading for the near end is
        // back a round trip of THAT much later, so the comb nulls every
        // 1/pos'th partial -- pluck at the middle and the even ones are gone
        if (exc) v.a.inject(-exc,
          Math.max(1, Math.min(v.la - 3, v.pos * v.len)))

        // The pick drives one polarization; the other hears it only through the
        // junction, which is also what a directional pickup sees
        v.a.write(exc + v.fa - taken)
        v.b.write(v.fb - taken)

        outputs.audio[vo][0][s] = v.a.out
        outputs.audio[vo][1][s] = v.a.out
      }
    }

    // The string knows exactly what it still holds, and it rings for seconds
    // past the gate -- without this the voice is taken while it is sounding
    for (let i = 0; i < n; i++) {
      const vo = list[i]
      if (ALIVE < this.voices[vo].a.env) ctx.voices[vo].live = true
    }
  }
}
