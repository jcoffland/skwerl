import PSOLA        from '../algo/PSOLA.js'
import STFTPitch    from '../algo/STFTPitch.js'
import PitchTracker from '../algo/PitchTracker.js'
import {freqToNote, noteToFreq, NOTE_NAMES} from '../engine/note.js'
import {SCALE_CHOICES, SCALE_LABELS, noteFlags, degreeList, snapOffset}
  from '../algo/quantize.js'

// Inspector choices: pitch classes by number
const ROOTS = Object.fromEntries(NOTE_NAMES.map((n, i) => [i, n]))

// The pitch trace: one column per tracker hop, so the window is
// POINTS * HOP / rate seconds (~1.4s at 48k).  Like the Scope's, the window
// is swept in place on ONE clock for all voices, and a column nothing has
// written holds NaN -- a gap, not a value.
const POINTS = 256
const HOP    = 256


// Pitch correction: track what the audio is singing, decide where it should
// be, and shift it there.  The decision is Note Quantize's -- a scale held as
// degrees against a root, `amount` blending raw to snapped -- but applied to
// a DETECTED note rather than a wired one, and executed on the audio itself.
// Wiring `target` bypasses the scale entirely: the audio is pulled to that
// frequency, which is how a melody line hard-tunes a vocal.
//
// `retune` is the correction speed, and it is the character knob: 0 snaps
// hard (the T-Pain), slow leaves vibrato and drift alone and corrects only
// the note's centre.  The pitch is detected ONCE, on the mono sum, and both
// channels are shifted by the same ratio -- per-channel detection would let
// the sides of a stereo vocal drift apart.
//
// `mode` picks the shifter: `psola` is right for one voice and takes the
// tracker's period straight into its grain marks; the STFT pair handle what
// PSOLA cannot -- polyphony, pads -- at more latency and smear.  Unvoiced
// audio (consonants, breath) passes through unshifted in every mode.
export default class AutoTune {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.trackers = new Array(voices)
    this.engines  = new Array(voices)
    this.state    = Array.from({length: voices},
      () => ({note: NaN, root: NaN, off: 0, cur: 0, on: false}))

    for (let vo = 0; vo < voices; vo++) {
      this.trackers[vo] = new PitchTracker(ctx.rate)

      const psola = new Array(_CHS_)
      const stft  = new Array(_CHS_)
      const pvdr  = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++) {
        psola[ch] = new PSOLA()
        stft[ch]  = new STFTPitch(8192, 16, 'ipl',  'zerophase', ctx.nextSeed())
        pvdr[ch]  = new STFTPitch(8192, 16, 'pvdr', 'zerophase', ctx.nextSeed())
      }
      this.engines[vo] = {psola, stft, pvdr}
    }

    this.mono  = new Float32Array(_BLOCK_)
    this.shift = new Float32Array(_BLOCK_)
    this.notes = null

    // Trace payload (f32): [current voice, points, cursor] then, per voice,
    // [live, ...detected notes, ...corrected notes].  The rings are views
    // into it, so update() only stamps the header and the flags.
    const stride = 1 + 2 * POINTS
    this.out    = new Float32Array(3 + voices * stride)
    this.outBuf = new Uint8Array(this.out.buffer)
    this.rings  = new Array(voices)
    for (let vo = 0; vo < voices; vo++) {
      const base = 3 + vo * stride + 1
      this.rings[vo] = {
        det: this.out.subarray(base, base + POINTS),
        cor: this.out.subarray(base + POINTS, base + 2 * POINTS),
      }
    }
    this.cursor = 0

    this.reset()
  }


  static get config() {
    return {
      name:   'Auto Tune',
      cat:    'fx',
      width:  3,
      height: 3,
      resize: {minX: 3, minY: 3, maxX: 16, maxY: 16},
      expand: true,        // the trace opens in the bottom panel (PanelFace)

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        // Wired, this replaces the scale: tune to what it says
        target: {type: 'signal'},

        scale: {type: 'enum', choices: SCALE_CHOICES, default: 'Chromatic'},
        root: {
          type: 'scalar', min: 0, max: 11, step: 1, default: 0,
          help: 'The key the scale is measured from',
        },
        amount: {
          type: 'signal', min: 0, max: 1, default: 1,
          help: 'How far a note moves towards the scale',
          format: 'percent',
        },
        retune: {
          type: 'scalar', min: 0, max: 1, default: 0.02, scale: 'log',
          format: 'duration',
          help: 'Correction speed: 0 snaps hard, slow spares vibrato',
        },
        mix: {
          type: 'signal', min: 0, max: 1, default: 1,
          format: 'percent',
        },
        // Hz on the wire, notes on the face: a range is set by ear against the
        // part being tuned, and B1..D5 says more about a vocal than 60..587.
        // 60Hz floor: PSOLA's grain ring cannot hold a longer period.
        min: {
          type:    'scalar',
          scale:   'log',
          min:     60,
          max:     2000,
          default: 60,
          format:  'pitch',
          help:    'Lowest pitch searched for',
        },
        max: {
          type:    'scalar',
          scale:   'log',
          min:     100,
          max:     4000,
          default: 1200,
          format:  'pitch',
          help:    'Highest pitch searched for',
        },
        mode: {type: 'enum', choices: ['psola', 'stft', 'pvdr'],
          default: 'psola'},
      },

      outputs: {
        audio:  {type: 'audio'},
        freq:   {type: 'signal'},   // where the note was put
        detect: {type: 'signal'},   // where it was found
        conf:   {type: 'signal'},
      },

      // The `Custom` set, exactly as on Note Quantize
      data: {notes: null},

      state: {trace: {points: POINTS}},

      // The trace stretches between the top and the bottom stack, so a resize
      // -- or the panel -- gives it the slack; everything else keeps its size
      // on the bottom edge.  The controls are anchored left, all of them, so
      // that stack stays one block at any width instead of the row spreading
      // to both edges of a wide panel.
      //
      // The keys are square, at one size wherever they are shown -- a keyboard
      // given a whole row to stretch across is not.  The size is a trade the
      // face makes against the trace: two key rows, so a taller key costs the
      // trace twice what it gains.  In the panel the stack is one row instead
      // of three (`panel`, see PanelFace) -- the width is there, and every
      // cell the controls give back is trace.
      ui: [
        {state: 'trace', ui: 'pitchtrace', l: 0, r: 0, t: 0, b: 1.76,
          panel: {l: 0, r: 0, t: 0, b: 0.75}},
        {ui: 'notemask', l: 0, b: 1.02, w: 3, h: 0.68, fontSize: '7pt',
          panel: {l: 5.80, b: 0.03, w: 2.19, h: 0.68}},
        {input: 'scale',  ui: 'select', l: 0.02, b: 0.65, w: 1.25, h: 0.3,
          labels: SCALE_LABELS, panel: {l: 3.02, b: 0.15, w: 1.25, h: 0.3}},
        {input: 'root',   ui: 'select', l: 1.4,  b: 0.65, w: 0.5, h: 0.3,
          choices: NOTE_NAMES.map((_, i) => i), labels: ROOTS,
          panel: {l: 4.30, b: 0.15, w: 0.5, h: 0.3}},
        {input: 'mode',   ui: 'select', l: 2.06, b: 0.65, w: 0.9, h: 0.3,
          panel: {l: 4.83, b: 0.15, w: 0.9, h: 0.3}},
        {input: 'min',    ui: 'knob', l: 0.03, b: 0.03, w: 0.58, h: 0.55},
        {input: 'max',    ui: 'knob', l: 0.62, b: 0.03, w: 0.58, h: 0.55},
        {input: 'amount', ui: 'knob', l: 1.21, b: 0.03, w: 0.58, h: 0.55},
        {input: 'retune', ui: 'knob', l: 1.80, b: 0.03, w: 0.58, h: 0.55},
        {input: 'mix',    ui: 'knob', l: 2.39, b: 0.03, w: 0.58, h: 0.55},
      ],
    }
  }


  reset() {
    this.scale = null              // forces the degree list on the next block
    this.degs  = []

    for (const t of this.trackers) t.reset()
    for (const e of this.engines) {
      for (const p of e.psola) p.reset()
      for (const s of e.stft)  s.reset()
      for (const s of e.pvdr)  s.reset()
    }
    for (const st of this.state) {
      st.note = NaN
      st.on   = false
    }
    for (const r of this.rings) {
      r.det.fill(NaN)
      r.cor.fill(NaN)
    }
  }


  update(config, ctx) {
    const out    = this.out
    const stride = 1 + 2 * POINTS

    out[0] = ctx.lastVoice
    out[1] = POINTS
    out[2] = this.cursor

    for (let vo = 0; vo < this.rings.length; vo++)
      out[3 + vo * stride] =
        vo < ctx.voices.length && ctx.voices[vo].active ? 1 : 0

    ctx.update(config.state.trace._index, this.outBuf)
  }


  onEdit(config) {
    this.notes = config.data?.notes
    this.scale = null
  }


  process(inputs, outputs, ctx) {
    // The scale is a port, so it moves with a wire and not just with an edit
    if (inputs.scale != this.scale) {
      this.scale = inputs.scale
      this.degs  = degreeList(noteFlags(this.scale, this.notes))
    }

    const mode     = inputs.mode || 'psola'
    const wired    = !!inputs.target.connected
    const mono     = this.mono
    const shift    = this.shift
    const degs     = this.degs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const tracker = this.trackers[vo]
      const engines = this.engines[vo]
      const st      = this.state[vo]
      const audio   = inputs.audio[vo]
      const amount  = inputs.amount[vo]
      const target  = inputs.target[vo]
      const mix     = inputs.mix[vo]
      const root    = inputs.root[vo]
      const lo      = inputs.min[vo]

      // A fresh note has no history: the tracker's, the shifters' and the
      // correction's all belong to the note before it
      if (ctx.voices[vo].isNew) {
        tracker.reset()
        for (const p of engines.psola) p.reset()
        for (const s of engines.stft)  s.reset()
        for (const s of engines.pvdr)  s.reset()
        st.on = false
        this.rings[vo].det.fill(NaN)
        this.rings[vo].cor.fill(NaN)
      }

      tracker.setRange(lo, Math.max(inputs.max[vo], lo * 1.1))

      // Detect once, on the mono sum
      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0
        for (let ch = 0; ch < _CHS_; ch++) sum += audio[ch][s]
        mono[s] = sum / _CHS_
      }
      tracker.push(mono)

      const found = tracker.freq

      // exp(-1/0) is 0, so no retune lands on the target with no branch
      const coef = Math.exp(-1 / (inputs.retune[vo] * ctx.rate))

      if (!found) st.on = false
      else {
        // The snap holds for as long as the detected note and the root do
        const n = freqToNote(found)
        if (n != st.note || root != st.root) {
          st.note = n
          st.root = root
          st.off  = snapOffset(n, root, degs)
        }
      }

      for (let s = 0; s < _BLOCK_; s++) {
        if (!found) {shift[s] = 0; continue}

        // Where this sample should sit: the wired target, or the scale
        const off = wired && 0 < target[s]
          ? freqToNote(target[s]) - st.note : st.off
        const t   = amount[s] * off

        if (st.on) st.cur = t + (st.cur - t) * coef
        else {
          st.cur = t
          st.on  = true
        }

        shift[s] = st.cur
      }

      for (let ch = 0; ch < _CHS_; ch++) {
        const out = outputs.audio[vo][ch]

        if (mode == 'psola')
          engines.psola[ch].process(audio[ch], out, shift, tracker.period)
        else
          engines[mode][ch].process(audio[ch], out, shift[_BLOCK_ - 1])

        for (let s = 0; s < _BLOCK_; s++)
          out[s] = out[s] * mix[s] + audio[ch][s] * (1 - mix[s])
      }

      const corrected = found ? noteToFreq(st.note + st.cur) : 0
      outputs.freq[vo].fill(corrected)
      outputs.detect[vo].fill(found)
      outputs.conf[vo].fill(tracker.conf)

      // The trace: where the note was found and where it was put, in note
      // numbers, on the shared column clock
      const col = (ctx.frame / HOP | 0) % POINTS
      this.rings[vo].det[col] = found ? st.note : NaN
      this.rings[vo].cor[col] = found ? st.note + st.cur : NaN
      this.cursor = col
    }
  }
}
