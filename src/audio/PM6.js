// Six PM operators on the DX7's 32 algorithms, playing DX7 presets
// (docs/PM6.md).  A preset is a document, not ports, held in BANKS as a
// Wavetable holds its tables: `data.banks[i]` names a file by `src` and which
// of its presets it plays by `preset`, and MediaResolve pushes each file's
// presets as `_banks[i]._presets`.  A bank with no file plays INIT VOICE.
// `data.bank` is the one on show, which plays unless the `bank` input picks
// another per note.  `_presets` on the bag itself is an audition, or the
// editor's edit, of the bank on show: its first preset plays there until the
// next resolve clears it.
//
// The arithmetic is msfa's (algo/dx7.js).  As in msfa each operator renders a
// run of samples before the next, in the DX7's order from OP6 down, so an
// operator modulates the next with the SAME sample -- only feedback closes on
// the previous one.  The EGs, the pitch EG and the LFO tick every N samples and
// each operator's gain ramps linearly between ticks.  A note starts on its own
// sample: the voice's tick count restarts there.

import {FREQ, GATE, VEL} from '../engine/note.js'
import {initPreset}      from '../algo/SyxFile.js'
import {bankAt}          from '../algo/util.js'
import {N, ALGORITHMS, OUT_ADD, isCarrier, scaleOut, scaleVelocity, scaleRate,
  scaleLevel, opPitch, Env, PitchEnv, Lfo, PITCH_SENS, AMP_SENS, lfoDepth}
  from '../algo/dx7.js'

// The sine msfa reads: 1024 points, interpolated
const SIN = Float64Array.from({length: 1025}, (_, i) =>
  Math.sin(2 * Math.PI * i / 1024))

// Below this an operator is not rendered at all, as in msfa: -84dB of full
const THRESH = 1120 / (1 << 24)

// A carrier at full level is a gain of 2 (an index of 4 pi as a modulator), and
// carriers sum as they do on the DX7, with nothing normalized by their count.
// This puts one full carrier at -12dB.
const OUT = 1 / 8

// How long a released note takes to die when its document changes under it
const FADE = 0.01

const LOG2_440 = Math.log2(440)


export default class PM6 {
  constructor(ctx) {
    const nv = ctx.voices.length
    this.rate = ctx.rate

    // Per voice, per operator in document order (OP1 first)
    this.env   = Array.from({length: nv * 6}, () => new Env(ctx.rate))
    this.phase = new Float64Array(nv * 6)   // cycles
    this.inc   = new Float64Array(nv * 6)   // cycles a sample, as of the tick
    this.gain  = new Float64Array(nv * 6)
    this.dgain = new Float64Array(nv * 6)   // a sample's step toward the tick's
    this.pitch = new Float64Array(nv * 6)   // octaves over the key, or absolute
    this.ams   = new Float64Array(nv * 6)
    this.mod   = new Uint8Array(nv * 6)     // a modulator, which `bright` moves

    // Per voice
    this.penv  = Array.from({length: nv}, () => new PitchEnv(ctx.rate))
    this.fb    = new Float64Array(nv * 2)   // the feedback operator's last two
    this.plays = new Array(nv).fill(null)   // the preset document it plays
    this.pIdx  = new Int32Array(nv)         // ...and the bank it came from
    this.key   = new Float64Array(nv)       // log2 Hz of the note at its start
    this.vel   = new Int32Array(nv)         // MIDI velocity
    this.pmd   = new Float64Array(nv)       // LFO pitch depth x sensitivity
    this.amd   = new Float64Array(nv)
    this.tick  = new Int32Array(nv)         // samples into the current tick
    this.gate  = new Float32Array(nv)
    this.fade  = new Float64Array(nv)       // a dying note's gain, 0 for none
    this.fadeStep = 1 / (FADE * ctx.rate)

    // One LFO for the component, as on the DX7, ticked ahead for the block
    this.lfo      = new Lfo(ctx.rate)
    this.lfoVal   = new Float64Array(_BLOCK_ / N)
    this.lfoDelay = new Float64Array(_BLOCK_ / N)

    // The newest note's bank, for the face, and whether anything picks it
    this.last     = -1
    this.wired    = false
    this.msg      = new Float32Array(1)
    this.msgBytes = new Uint8Array(this.msg.buffer)

    this.bus = [null, new Float64Array(N), new Float64Array(N)]
    this.mix = new Float64Array(N)

    this.presets = [initPreset()]
    this.shown   = 0
    this.lfo.set(this.presets[0].lfo)
  }


  static get config() {
    return {
      inputs: {
        note:  {type: 'note'},
        bank:  {type: 'signal'},          // [0, 1] across the banks

        // Every modulator's output level moved by this many DX7 steps, ~0.75dB
        // each: the one knob that opens or darkens any preset
        bright: {
          type: 'scalar', min: -32, max: 32, default: 0, step: 1,
          format: 'int', label: 'Bright',
        },
      },

      outputs: {audio: {type: 'audio'}},

      // What the face's view is named by.  Not `bank`, which would collide
      // with the input: a compound face resolves a ref against inputs first.
      state: {preset: {}},

      data: {banks: [{src: null, name: 'INIT'}], bank: 0},
    }
  }


  // A HELD note keeps the preset it started with: another one takes over at
  // the next note, since switching under a sounding note is a lurch into a
  // different sound halfway through it.  Unless the change is an EDIT of the
  // preset it plays, which the editor marks with a fresh `_edit` stamp so a
  // held key hears it (see components/Pm6Editor.hear): then it moves onto the
  // edited preset at once -- pitches, algorithm, feedback and depths -- and
  // its EGs carry on where they are.  A stamp counts once: the config is not
  // written here, since it rides back to the UI whole (the add-comp echo).
  //
  // A released note takes neither.  Its EGs hold the old document's levels, and
  // its modulators need not be done when its carriers are -- one holding a
  // level waits out a long hold in its release -- so a new algorithm that
  // makes one of them a carrier sounds it, and keeps the voice live, with no
  // key down.  Still sounding, it fades out on the old document; silent, it
  // is dropped.  Either way the voice is quiet until its next note.
  onEdit(config) {
    const data   = config.data || {}
    const banks  = data.banks?.length ? data.banks : [{}]
    const edit   = data._edit != null && data._edit !== this.edited
    this.edited  = data._edit

    // A preset per bank, the one it names in its file
    this.presets = banks.map((b, i) =>
      data._banks?.[i]?._presets?.[b.preset | 0] ?? initPreset())
    this.shown   = Math.min(banks.length - 1, Math.max(0, data.bank | 0))
    if (data._presets?.length) this.presets[this.shown] = data._presets[0]

    for (let vo = 0; vo < this.plays.length; vo++) {
      if (this.fade[vo]) continue

      if (!this.sounding(vo)) this.plays[vo] = null
      else if (this.gate[vo] <= 0) this.fade[vo] = 1
      else if (edit) {
        this.plays[vo] = this.presets[Math.min(this.pIdx[vo],
          this.presets.length - 1)]
        this.prepare(vo)
      }
    }
  }


  // Whether a voice is still sounding: any carrier's EG is, which a release
  // level above nothing makes forever, as on the DX7
  sounding(vo) {
    const p = this.plays[vo]
    if (!p) return false

    for (let op = 0; op < 6; op++)
      if (isCarrier(p.algorithm, op) && this.env[vo * 6 + op].active)
        return true

    return false
  }


  // What a voice's note takes from its document, apart from the EGs
  prepare(vo) {
    const p   = this.plays[vo]
    const key = this.key[vo] + p.transpose / 12

    p.ops.forEach((o, op) => {
      const i = vo * 6 + op
      this.pitch[i] = o.fixed ? opPitch(o) : opPitch(o, key) - this.key[vo]
      this.ams[i]   = AMP_SENS[o.ampSens]
      this.mod[i]   = isCarrier(p.algorithm, op) ? 0 : 1
    })

    this.pmd[vo] = lfoDepth(p.lfo.pmd) * PITCH_SENS[p.lfo.pms]
    this.amd[vo] = lfoDepth(p.lfo.amd)
  }


  noteOn(vo, freq, vel, inputs) {
    const idx = bankAt(inputs.bank, vo, this.presets.length, this.shown)
    const p   = this.plays[vo] = this.presets[idx]
    this.pIdx[vo] = this.last = idx
    this.key[vo]  = Math.log2(Math.max(1, freq))
    this.vel[vo]  = Math.round(vel * 127)
    this.prepare(vo)

    const key = Math.round(69 + 12 * (this.key[vo] - LOG2_440)) + p.transpose

    p.ops.forEach((o, op) => {
      const level = Math.min(127, scaleOut(o.level) + scaleLevel(key, o.scale))
      const out   = Math.max(0, (level << 5) + scaleVelocity(this.vel[vo],
        o.velSens))
      this.env[vo * 6 + op].init(o.eg.rates, o.eg.levels, out,
        scaleRate(key, o.rateScale))
    })

    this.penv[vo].set(p.pitchEG)
    this.lfo.set(p.lfo)
    this.lfo.keydown()

    // Key sync starts every oscillator from nothing, as msfa does
    if (p.keySync) {
      this.phase.fill(0, vo * 6, vo * 6 + 6)
      this.gain.fill(0, vo * 6, vo * 6 + 6)
      this.fb[vo * 2] = this.fb[vo * 2 + 1] = 0
    }

    this.tick[vo] = 0
    this.fade[vo] = 0
  }


  noteOff(vo) {
    for (let op = 0; op < 6; op++) this.env[vo * 6 + op].keydown(false)
    this.penv[vo].keydown(false)
  }


  // Once per N samples: the EGs and the LFO become each operator's frequency
  // and the gain it ramps to over the next N
  tickVoice(vo, freq, bright, t) {
    const lfo  = this.lfoVal[t]
    const dly  = this.lfoDelay[t]
    const pm   = this.penv[vo].tick() + this.pmd[vo] * dly * (2 * lfo - 1)
    const am   = this.amd[vo] * dly * (1 - lfo)
    const bend = freq / 2 ** this.key[vo]

    for (let op = 0; op < 6; op++) {
      const i = vo * 6 + op
      let level = this.env[i].tick()

      // msfa's amplitude modulation, by its own admission untuned: it takes a
      // share of the log level, a little of it even with the LFO at rest
      if (this.ams[i])
        level -= level * Math.exp(12.2 + 4.48 * am * this.ams[i]) / (1 << 24)

      if (this.mod[i]) level += bright * (32 << 16)

      this.dgain[i] = (2 ** (level / (1 << 24) - 14) - this.gain[i]) / N
      const hz = this.plays[vo].ops[op].fixed ? 2 ** this.pitch[i] * bend
        : freq * 2 ** (this.pitch[i] + pm)
      this.inc[i] = hz / this.rate
    }
  }


  // `n` samples of voice `vo` from `s`, operators from OP6 down, as
  // msfa's FmCore::render
  render(vo, s, n, out) {
    const p   = this.plays[vo]
    const alg = ALGORITHMS[p.algorithm - 1]
    const mix = this.mix
    const has = [true, false, false]     // which buses hold this run's samples
    const fbShift = 2 ** -(8 - p.feedback + 1)

    mix.fill(0, 0, n)

    for (let k = 0; k < 6; k++) {
      const flags = alg[k]
      const i     = vo * 6 + 5 - k
      const inb   = flags >> 4 & 3
      const outb  = flags & 3
      const inc   = this.inc[i]
      const dg    = this.dgain[i]
      let g  = this.gain[i]
      let ph = this.phase[i]
      let add = flags & OUT_ADD

      if (THRESH <= g || THRESH <= g + dg * n) {
        if (!has[outb]) add = 0
        const dst = outb ? this.bus[outb] : mix
        const src = inb && has[inb] ? this.bus[inb] : null
        const fb  = !src && (flags & 0xc0) == 0xc0 && p.feedback

        let y0 = this.fb[vo * 2], y = this.fb[vo * 2 + 1]

        for (let j = 0; j < n; j++) {
          g += dg

          // The modulation is in cycles: a modulator at gain 1 swings the
          // carrier's phase a whole cycle either way
          const m = src ? src[j] : fb ? (y0 + y) * fbShift : 0
          const x = ph + m
          const t = (x - Math.floor(x)) * 1024
          const a = t | 0
          const v = (SIN[a] + (SIN[a + 1] - SIN[a]) * (t - a)) * g

          if (fb) {y0 = y; y = v}
          dst[j] = add ? dst[j] + v : v
          ph += inc
        }

        if (fb) {this.fb[vo * 2] = y0; this.fb[vo * 2 + 1] = y}
        has[outb] = true

      } else {
        g  += dg * n
        ph += inc * n
        if (!add) has[outb] = false
      }

      this.gain[i]  = g
      this.phase[i] = ph - Math.floor(ph)
    }

    // A note dying under a new document, faded to nothing and then dropped
    if (this.fade[vo]) {
      let f = this.fade[vo]
      for (let j = 0; j < n; j++) {
        mix[j] *= f
        f = Math.max(0, f - this.fadeStep)
      }
      this.fade[vo] = f
      if (!f) this.plays[vo] = null
    }

    for (let ch = 0; ch < _CHS_; ch++)
      for (let j = 0; j < n; j++) out[ch][s + j] = mix[j] * OUT
  }


  // Which bank the newest note is playing -- -1 where nothing is wired to
  // `bank`, which is the one on show (see PianoRoll.update)
  update(config, ctx) {
    this.msg[0] = this.wired ? this.last : -1
    ctx.update(config.state.preset._index, this.msgBytes)
  }


  process(inputs, outputs, ctx) {
    this.wired = !!inputs.bank?.connected
    for (let t = 0; t < this.lfoVal.length; t++) {
      this.lfo.tick()
      this.lfoVal[t]   = this.lfo.value
      this.lfoDelay[t] = this.lfo.delay
    }

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const note   = inputs.note[vo]
      const gate   = note[GATE]
      const out    = outputs.audio[vo]
      const bright = inputs.bright[vo]
      let lg = this.gate[vo]
      let s  = 0

      while (s < _BLOCK_) {
        const g = gate[s]
        if (0 < g && lg <= 0)
          this.noteOn(vo, note[FREQ][s], note[VEL][s], inputs)
        else if (g <= 0 && 0 < lg) this.noteOff(vo)
        lg = g

        // A voice the engine runs before it has ever had a note: silent up to
        // the gate's next rise
        if (!this.plays[vo]) {
          let e = s + 1
          while (e < _BLOCK_ && gate[e] <= 0) e++
          for (let ch = 0; ch < _CHS_; ch++) out[ch].fill(0, s, e)
          lg = gate[e - 1]
          s  = e
          continue
        }

        if (!this.tick[vo])
          this.tickVoice(vo, note[FREQ][s], bright, s / N | 0)

        // To the next tick, or the next gate edge if that comes first
        let n = Math.min(N - this.tick[vo], _BLOCK_ - s)
        for (let e = 1; e < n; e++)
          if (0 < gate[s + e] != 0 < gate[s + e - 1]) {n = e; break}

        this.render(vo, s, n, out)
        this.tick[vo] = (this.tick[vo] + n) % N
        s += n
      }

      this.gate[vo] = lg
      if (this.sounding(vo)) ctx.voices[vo].live = true
    }
  }
}
