// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {readLut, derive, xAt, LUT}  from '../algo/Chebyshev.js'
import {docOf, blankFrame, renderFrame, posOf, DEF_SRC}
  from '../engine/frameDoc.js'
import Oversampler, {FACTORS} from '../algo/Oversampler.js'
import Hysteresis, {kOf}      from '../algo/Hysteresis.js'
import VoicePlot              from '../engine/VoicePlot.js'
import {dbToLevel, smooth, onePoleCoef, bankAt} from '../algo/util.js'

// Plot points per sweep direction, and what a voice's payload comes to: both
// sweeps, plus the two that carry the level band.  A curve per voice at 30Hz, so
// the size is what a wide instance costs to look at -- 2KB a frame for the one
// or two voices a distortion usually runs, and 66KB for a 32 voice one.
const PTS    = 256
const CURVE  = PTS * 2 + 2
const KEY    = 5          // what a voice's composite was built from
// The dry delay ring.  A block wide plus the deepest oversampler's 23 samples,
// rounded to a power of two: the read for the first samples of a block wants
// what went in during the PREVIOUS one, so a ring the size of the delay alone
// would already have been written over.
const DRY    = 256
const MINENV = 1e-3       // -60dB, the floor `norm` will divide by
const FADE   = 0.008      // how long an edit takes to arrive, in seconds
const MODE   = {scan: 0, series: 1}

const clamp01 = x => x < 0 ? 0 : (1 < x ? 1 : x)

// Block scratch, shared by every instance: one process() runs at a time and
// none of this outlives the call (see EQ.js, which does the same)
const PRE  = new Float32Array(_BLOCK_)   // what reaches the curve
const SUR  = new Float32Array(_BLOCK_)   // the surge's overshoot envelope
const FAD  = new Float32Array(_BLOCK_)   // how far an edit has arrived
const WET  = new Float32Array(_BLOCK_)   // the shaped block, before the mix
// The block through the curve, and through the curve an edit replaced.
// Oversampled, so as wide as the deepest factor.
const OS   = _BLOCK_ * FACTORS[FACTORS.length - 1]
const NEW  = new Float32Array(OS)
const WAS  = new Float32Array(OS)


// Harmonic Distortion: a frame document read as a transfer curve.
//
// The document is N shapes and says nothing about how they are read (see
// engine/frameDoc.js and docs/Wavetable_Editor.md); this component reads them as
// curves over the signal's own amplitude, -1..1.  `index` sweeps them the way an
// oscillator's index sweeps a wavetable -- which is the same port, on purpose --
// and `series` chains them instead, one into the next.
//
// A frame is most often authored as harmonics, and bar k is harmonic k for a 0 dB
// sine in, because `T_k(cos t) = cos kt` (see algo/Chebyshev.js).  Under that
// substitution a transfer curve IS a single-cycle waveform, which is why the same
// document serves a wavetable.
//
// Scan costs one table read per sample whatever the frame count, because a
// weighted sum of curves is a weighted sum of coefficients.  Series is a
// composition and has no such shortcut, so it reads once per frame -- and the
// composition of two 32-harmonic curves reaches 1024 harmonics, which no single
// frame could hold.  That is the whole reason series exists.
//
// The character controls are what makes it more than a table: `bias` shifts the
// operating point (even harmonics, asymmetry), `surge` lets a transient overshoot
// before the clamp catches it, and `hyst` runs the curve through a
// Jiles-Atherton hysteresis model so the output depends on where the signal has
// BEEN (see algo/Hysteresis.js).  Hysteresis needs one curve and its slope, so it
// has nothing to work on in series mode and does not run there.
//
// What is deliberately NOT here is everything the patch already does better: the
// tone stages either side (Filter SVF, EQ), and the modulation (Env Follower,
// LFO, Map).  There are no per-frame levels either: rendering is LINEAR in the
// coefficients, so any parallel mix of frames is itself one point in the same
// space and reachable by editing one frame's bars.
export default class Distortion {
  constructor(ctx) {
    const n = ctx.voices.length
    this.rate   = ctx.rate
    this.gen    = 0          // bumped by an edit; invalidates every table
    this.frames = [blankFrame()]
    this.nWas   = 1          // ...and how many there were before the last edit

    // A document a bank, one of them playing: the bank on show, or what a
    // wired `bank` says on the first voice
    this.docs     = [{frames: this.frames}]
    this.edited   = 0
    this.bank     = 0
    this.wired    = false
    this.msg      = new Float32Array(1)
    this.msgBytes = new Uint8Array(this.msg.buffer)

    // One rendered table per frame, made on demand: a document may hold 256 of
    // them and a patch usually sounds two, so rendering all of them on every
    // edit would be 8M multiplies for nothing (see _lutFor)
    this.tab      = []
    this.chain    = []       // the tables a series chain reads, this block
    this.chainWas = []       // ...and the ones it read before the edit

    this.keyBuf = new Float32Array(KEY)

    // Per voice: the composite curve in force, and what it was built from
    this.mix = Array.from({length: n}, () => ({
      key:  new Float32Array(KEY).fill(NaN),
      lut:  new Float32Array(LUT),
      dlut: new Float32Array(LUT),
      cur:  null,          // the table being read
      dcur: null,          // ...and its slope, for hysteresis
      was:  ramp(),        // the composite the last edit replaced
      lo:   0,             // where the signal sat on the curve, last block
      hi:   0,
    }))

    // Per voice and channel: everything with a history
    this.ch = Array.from({length: n}, () =>
      Array.from({length: _CHS_}, () => ({
        os:   new Oversampler(_BLOCK_),
        hys:  new Hysteresis,
        drv:  0, trm: 0, bia: 0,             // smoothed controls
        pk:   0, hold: 0, sur: 0,            // the level, and the surge's lag
        dcX:  0, dcY: 0,                     // DC blocker state
        fade: 0,                             // samples of an edit left to arrive
        // The delays that make oversampling invisible: the dry path of the mix,
        // and the level `norm` took out, both read back where the wet arrives
        dry:  new Float32Array(DRY),
        ng:   new Float32Array(DRY).fill(1),
        at:   0,
      })))

    this.r   = Math.exp(-1 / (0.01 * ctx.rate))   // 10ms gain smoothing
    this.dc  = 1 - onePoleCoef(10, ctx.rate)      // 10Hz DC blocker pole
    // The level follower: held for 30ms -- past the period of anything down to
    // 33Hz -- then released over 30ms (see _chan)
    this.pkR   = onePoleCoef(1 / (2 * Math.PI * 0.03), ctx.rate)
    this.hold  = Math.round(0.03 * ctx.rate)
    this.fadeN = Math.max(1, Math.round(FADE * ctx.rate))

    this.plot    = new VoicePlot(n, CURVE, KEY + 4)
    this.plotHys = new Hysteresis
    this.pars    = new Float32Array(KEY + 4)
  }


  static get config() {
    return {
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        // The drive.  The curve's domain is -1..1 and holds past it, so this is
        // the only control deciding how far into the bend the signal sits.
        drive: {type: 'signal', min: -24, max: 48, default: 0, format: 'db'},
        trim:  {type: 'signal', min: -36, max: 36, default: 0, format: 'db'},
        mix:   {type: 'signal', min: 0, max: 1, default: 1, format: 'percent'},

        // Which frame is read, across the whole document.  The same port an
        // oscillator's wavetable has, and the same 0..1: one document, two
        // readings of it, and the port that picks a shape is not one of the
        // differences (see Wavetable.js).
        index: {type: 'signal', min: 0, max: 1, default: 0, format: 'percent'},

        bias:  {type: 'signal', min: -1, max: 1, default: 0},
        surge: {type: 'signal', min: 0, max: 0.05, default: 0,
          format: 'millis'},
        hyst:  {type: 'signal', min: 0, max: 1, default: 0, format: 'percent'},
        coerce: {type: 'signal', min: 0, max: 1, default: 0.3,
          format: 'percent'},

        norm: {type: 'scalar', min: 0, max: 1, default: 0},
        dc:   {type: 'scalar', min: 0, max: 1, default: 1},
        link: {type: 'scalar', min: 0, max: 1, default: 0},

        mode: {type: 'enum', choices: ['scan', 'series'], default: 'scan'},
        // `labels` on the PORT and not on a face entry: how a value READS is
        // the port's business, and an entry that says it is one a face file can
        // drop -- which is what left the panel showing bare numbers (see
        // ui/PanelCtrl.fallback)
        os:   {type: 'enum', choices: FACTORS.map(String), default: '2',
          labels: Object.fromEntries(FACTORS.map(f => [f, `${f}x`]))},

        // One document for the component, so its first voice picks: its
        // tables are shared by every voice
        bank: {type: 'signal'},        // [0, 1] across the banks
      },

      outputs: {audio: {type: 'audio'}},

      // `curve` is the composite as the DSP computes it, per voice.  `harm` has
      // no message -- it names the bar editor, which reads the document out of
      // `data` -- and it is declared so that the editor has a name to be
      // addressed by on a compound's face (see ui/panels/Distortion.vue).
      state: {curve: {}, harm: {}, bank: {}},

      // A document a bank, each with which frame is being EDITED -- which is
      // not the `index` port and must not be: automating the index would
      // otherwise drag the selection around under the user's hands.  `bank` is
      // the one on show.
      data: {
        banks: [{
          name:   null,
          frames: [blankFrame()],
          frame:  0,
          eq:     DEF_SRC,      // what a new equation frame starts from
        }],
        bank: 0,
      },

    }
  }


  // The document changed.  Nothing is rendered here: what the tables hold is
  // still what the audio path is reading, and rendering the frames nobody sounds
  // would be the whole document's worth of work on every drag (see _lutFor).
  //
  // What DOES happen here is the crossfade being armed.  A table is a transfer
  // function, so replacing one steps the output by however much the shape moved
  // at the level the signal is at -- and a drag lands about thirty of those a
  // second, each up to a thirtieth of the total change.  That is -30dB of click,
  // thirty times a second: a zipper.  So the vintage being replaced is kept and
  // faded out of over FADE, which costs a second table read for those 8ms and
  // nothing at all afterwards.
  //
  // A document a bank, and a bag of the old shape -- one document -- is one.
  // The one playing is swapped whatever bank was edited: a fade between two
  // identical tables is nothing to hear.
  onEdit(config) {
    const data  = config.data ?? {}
    const banks = data.banks?.length ? data.banks : [data]

    this.edited = Math.min(banks.length - 1, Math.max(0, data.bank | 0))
    this.docs   = banks.map(b => docOf(b))
    this.bank   = Math.min(this.wired ? this.bank : this.edited,
      this.docs.length - 1)
    this.swap(this.docs[this.bank])
  }


  // The document playing, with the crossfade from the one it replaces
  swap(doc) {
    if (this.ready) {
      for (const e of this.tab) if (e && e.gen == this.gen) e.was.set(e.lut)
      for (const st of this.mix) if (st.cur) st.was.set(st.cur)
      for (const chs of this.ch) for (const c of chs) c.fade = this.fadeN
    }

    this.nWas   = this.frames.length
    this.frames = doc.frames
    this.ready  = true
    this.gen++

    // A frame the document no longer holds is still read while the fade runs
    this.tab.length = Math.max(this.frames.length, this.nWas)
    this.plot.reset()
  }


  // --- the tables -------------------------------------------------------------
  // Frame `i`, rendered.  32 multiply-adds a point and only here, which is what
  // lets the audio path be a table read.  A frame nobody sounds is never
  // rendered at all.
  //
  // `was` is the same frame as the last edit left it.  Never rendered means never
  // heard, so its vintage is the identity: a pass-through, which is what a fade
  // reading it should find.
  _lutFor(i, was) {
    let e = this.tab[i]

    if (!e) e = this.tab[i] = {gen: -1, lut: new Float32Array(LUT), was: ramp()}

    // Never a render: the vintage being faded OUT of is whatever was last heard,
    // and a frame the document has since dropped has nothing to render from
    if (was) return e.was

    if (e.gen != this.gen) {
      renderFrame(this.frames[i], posOf(i, this.frames.length), e.lut, i)
      e.gen = this.gen
    }

    return e.lut
  }


  // The tables a series chain reads, gathered once a block: the chain is the same
  // every sample, and a lookup per frame per sample is not.
  _links(was) {
    const out = was ? this.chainWas : this.chain
    const n   = was ? this.nWas : this.frames.length

    out.length = 0
    for (let i = 0; i < n; i++) out.push(this._lutFor(i, was))

    return out
  }


  // --- the composite ----------------------------------------------------------
  // One table per voice, rebuilt only when what it is made of moves.  A voice
  // whose index lands exactly on a frame points straight at that frame's own
  // table, so the ordinary patch copies nothing at all.
  _compose(vo, mode, ins) {
    const st  = this.mix[vo]
    const n   = this.frames.length
    const key = this.keyBuf
    const hy  = 0 < ins.hyst[vo][0] ? 1 : 0

    key[0] = this.gen
    key[1] = MODE[mode]
    key[2] = ins.index[vo][0]
    key[3] = hy
    key[4] = n

    let same = true
    for (let i = 0; i < KEY; i++) if (key[i] !== st.key[i]) {same = false; break}
    if (same) return

    st.key.set(key)

    // Series composes rather than mixes, so there is nothing to build: the
    // frames are chained per sample.
    if (mode == 'series') {
      st.cur = st.dcur = null
      return
    }

    st.cur = this._scan(st, n, key[2])

    // Only hysteresis needs the slope, and only of the table in force
    st.dcur = hy ? derive(st.cur, st.dlut) : null
  }


  // `index` across the frames, like a wavetable position.  Two tables at most,
  // whatever the frame count -- and one where it lands exactly on a frame.
  //
  // A moving index is not an edit and does not fade: the lerp is continuous
  // across a frame boundary, so there is nothing to step.
  _scan(st, n, index) {
    const p = clamp01(index) * (n - 1)
    const i = Math.min(n - 1, Math.floor(p))
    const f = p - i

    if (f < 1e-6) return this._lutFor(i, false)

    const a   = this._lutFor(i, false)
    const b   = this._lutFor(Math.min(n - 1, i + 1), false)
    const out = st.lut

    for (let j = 0; j < LUT; j++) out[j] = a[j] + (b[j] - a[j]) * f

    return out
  }


  // --- the drawn curve -------------------------------------------------------
  // The chain with no signal in it: what a static x comes out as.  Bias is left
  // out -- the view marks where it sits rather than baking it in -- and so is
  // surge, which only a moving signal can show.
  _static(x, vo, mode) {
    const st = this.mix[vo]

    if (mode == 'series') {
      let y = x
      for (let i = 0; i < this.frames.length; i++)
        y = readLut(this._lutFor(i, false), y)

      return y
    }

    return st.cur ? readLut(st.cur, x) : x
  }


  // Both sweep directions, so a hysteresis loop draws as the loop it is and a
  // memoryless curve draws the same line twice.  The sweep rate stands in for a
  // signal of a few dozen Hz; a loop's width does depend on it, so this is
  // representative rather than exact.
  _sweep(curve, vo, mode) {
    const ins = this.ins
    const st  = this.mix[vo]
    const hy  = ins.hyst[vo][0]
    const on  = 0 < hy && st.dcur
    const k   = kOf(ins.coerce[vo][0])
    const T   = 1 / this.rate
    const hys = this.plotHys

    if (on) hys.reset()

    // Two passes to settle the memory into its loop, one to record.  With no
    // memory there is nothing to settle.
    for (let pass = on ? 0 : 2; pass < 3; pass++)
      for (let i = 0; i < PTS * 2; i++) {
        const x = xAt(i < PTS ? i : PTS * 2 - 1 - i, PTS)
        let y   = this._static(x, vo, mode)

        if (on) y += hy * (hys.step(x, T, k, st.cur, st.dcur) - y)
        if (pass == 2) curve[i] = y
      }

    // Where the signal actually sat, which is what says whether the curve is
    // being used or merely displayed
    curve[PTS * 2]     = st.lo
    curve[PTS * 2 + 1] = st.hi
  }


  update(config, ctx) {
    // Which bank is playing -- -1 where nothing is wired to `bank`, which is
    // the one on show (see PianoRoll.update)
    this.msg[0] = this.wired ? this.bank : -1
    if (config.state.bank) ctx.update(config.state.bank._index, this.msgBytes)

    const ins = this.ins
    if (!ins) return

    const mode = ins.mode
    const pars = this.pars

    this.plot.update(config, ctx, 'curve',
      // The composite's own key, plus what only the DRAWING depends on.  The
      // key holds hysteresis as a flag alone -- how wide the loop opens does
      // not change the table -- so the two dials that shape it are added here
      // rather than made to rebuild a composite that would come out identical.
      // Bias is in neither: the view marks where it sits (see XferView).
      vo => {
        const st = this.mix[vo]
        pars.set(st.key)
        pars[KEY]     = ins.hyst[vo][0]
        pars[KEY + 1] = ins.coerce[vo][0]
        // Quantized: the level band moves constantly, and every step of it
        // costs a re-render.  1/128 of the domain is a pixel or two.
        pars[KEY + 2] = Math.round(st.lo * 128)
        pars[KEY + 3] = Math.round(st.hi * 128)
        return pars
      },

      (curve, vo) => this._sweep(curve, vo, mode), this.ref ?? 0)
  }


  // --- audio -----------------------------------------------------------------
  process(inputs, outputs, ctx) {
    this.wired = !!inputs.bank?.connected
    const bank = bankAt(inputs.bank, 0, this.docs.length, this.edited)
    if (bank != this.bank) this.swap(this.docs[this.bank = bank])

    const mode = inputs.mode

    // What update() draws from.  The buffers are this component's own, so
    // holding them costs nothing and they read current (see Waveshaper).
    this.ins = inputs

    if (mode != this.lastMode) {
      this.lastMode = mode
      this.plot.reset()
    }

    const os = Math.max(1, Math.min(16, +inputs.os || 1))

    // The chains, before the voices: the tables are shared, so gathering them
    // once is one lazy render rather than one per voice
    if (mode == 'series') {
      this._links(false)
      this._links(true)
    }

    // The reference voice, composed whether or not anything is sounding: a
    // stopped patch still has a shape, and a view that goes blank when the
    // transport stops is a view nobody can author against.  Free where that
    // voice is active anyway -- the key cache makes the second call a no-op.
    this.ref = Math.max(0, Math.min(ctx.voices.length - 1, ctx.lastVoice | 0))
    this._compose(this.ref, mode, inputs)

    // The gain smoothers start WHERE THEIR PORTS ARE rather than at zero: from
    // zero the first block is a 10ms fade-in every time the graph is built,
    // which a transport stop and play is (see EQ.js, which does the same).
    const start = !this.started
    this.started = true

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      this._compose(vo, mode, inputs)

      const st = this.mix[vo]
      st.lo = 1
      st.hi = -1

      for (let ch = 0; ch < _CHS_; ch++) {
        if (start) {
          const c = this.ch[vo][ch]
          c.drv = dbToLevel(inputs.drive[vo][0])
          c.trm = dbToLevel(inputs.trim[vo][0] -
            (0.5 < inputs.link[vo] ? inputs.drive[vo][0] : 0))
          c.bia = inputs.bias[vo][0]
        }

        this._chan(vo, ch, mode, os, inputs, outputs, ctx)
      }

      // Nothing sounded: the band would otherwise stay wherever it was left
      if (st.hi < st.lo) st.lo = st.hi = 0
    }
  }


  // The memoryless curve over an oversampled block, through one vintage of the
  // tables.  Split out so that the pass an edit is fading OUT of costs a loop
  // rather than a branch per sample -- and so that the chain length, which
  // differs between the vintages, is read once.
  _shape(out, inp, n, mode, st, was) {
    if (mode == 'series') {
      const link = was ? this.chainWas : this.chain
      const nf   = link.length

      for (let i = 0; i < n; i++) {
        let y = inp[i]
        for (let f = 0; f < nf; f++) y = readLut(link[f], y)
        out[i] = y
      }

      return
    }

    const cur = was ? st.was : st.cur

    for (let i = 0; i < n; i++) out[i] = readLut(cur, inp[i])
  }


  _chan(vo, ch, mode, osF, inputs, outputs, ctx) {
    const c   = this.ch[vo][ch]
    const st  = this.mix[vo]
    const src = inputs.audio[vo][ch]
    const out = outputs.audio[vo][ch]
    const nrm = 0.5 < inputs.norm[vo]
    const lnk = 0.5 < inputs.link[vo]
    const blk = 0.5 < inputs.dc[vo]
    const sur = inputs.surge[vo][0]
    const bias = inputs.bias[vo]

    c.os.set(osF)
    const lat = c.os.latency
    const at0 = c.at
    const fad = 0 < c.fade

    // The base-rate half: everything with a per-sample value of its own, so the
    // oversampled loop below reads one buffer and a few block constants.
    const kSur = sur ? onePoleCoef(1 / (2 * Math.PI * sur), this.rate) : 1

    for (let s = 0; s < _BLOCK_; s++) {
      const raw = src[s]
      const w   = (at0 + s) & (DRY - 1)

      // The dry path, delayed to match what oversampling costs -- which is what
      // makes a partial `mix` a blend rather than a comb
      c.dry[w] = raw

      c.drv = smooth(c.drv, dbToLevel(inputs.drive[vo][s]), this.r)
      let x = raw * c.drv

      // The LEVEL, which both `norm` and `surge` need.  Neither can use |x|
      // itself: that swings to zero every half cycle, so a steady tone would
      // read as a level collapsing and recovering a hundred times a second.
      //
      // Instant up, HELD, then down -- and the hold is what makes it a level
      // rather than a rectified waveform.  A one-pole release alone still sags
      // between peaks (11% of it at 220Hz over 20ms), and `surge` reads a RISE,
      // so that sag came back as a surge firing twice a cycle on a steady tone.
      // Holding past the longest period anyone will send leaves it flat -- to
      // within a fraction of a thousandth, since which sample a cycle's peak
      // lands on drifts, and that residual is -60dB where the sag was -15dB.
      const a = x < 0 ? -x : x
      if (a > c.pk) {
        c.pk   = a
        c.hold = this.hold

      } else if (0 < c.hold) c.hold--
      else c.pk += (a - c.pk) * this.pkR

      const pk = c.pk < MINENV ? MINENV : c.pk

      // `norm`: squash the input to a consistent level so the curve is hit the
      // same way whatever the dynamics, and put the level back afterwards.
      // Floored -- x/0 is Infinity, not NaN, and an accumulator latches it.
      //
      // Delayed like the dry path, and for the same reason: the level put back
      // has to be the one taken out of the sample that is arriving, not of the
      // one that went in twenty samples ago.  On a transient the follower jumps
      // in one sample, so getting this wrong is audible.
      if (nrm) {
        c.ng[w] = pk
        x /= pk

      } else c.ng[w] = 1

      // `surge`: the clamp LAGS the level, so a rise in it is the part the
      // circuit has not caught up with yet.  While that lasts the curve is
      // relaxed back toward linear and the transient goes through.
      if (sur) {
        c.sur += (c.pk - c.sur) * kSur
        const rise = c.pk - c.sur
        SUR[s] = rise <= 0 ? 0 : Math.min(1, rise / pk)

      } else {
        c.sur = c.pk        // ...so switching it on does not see a stale lag
        SUR[s] = 0
      }

      // How far the edit has arrived, sample by sample: 0 is the tables it
      // replaced, 1 the ones it left
      if (fad) FAD[s] = c.fade <= s ? 1 : 1 - (c.fade - s) / this.fadeN

      // Smoothed like the gains, and for a sharper reason: bias moves the
      // OPERATING POINT, so a step in it is a step through the curve at
      // whatever slope the signal is sitting on.  A port with nothing wired
      // into it is filled with a constant, not a ramp, so a preset, a typed
      // value or a mapped control arrives as that step -- measured, 0 to 0.3 is
      // three times the steepest slope the waveform itself reaches.
      c.bia  = smooth(c.bia, bias[s], this.r)
      PRE[s] = x + c.bia

      // Where the signal sits on the curve, for the view's level band
      const u = PRE[s] < -1 ? -1 : (1 < PRE[s] ? 1 : PRE[s])
      if (u < st.lo) st.lo = u
      if (st.hi < u) st.hi = u
    }

    // The curve, at whatever multiple of the rate was asked for
    const n   = c.os.up(PRE, _BLOCK_)
    const buf = c.os.buf
    const sh  = Math.round(Math.log2(n / _BLOCK_))
    const hy  = inputs.hyst[vo][0]
    const on  = 0 < hy && st.dcur
    const k   = kOf(inputs.coerce[vo][0])
    const T   = 1 / (this.rate * (n / _BLOCK_))

    // Both vintages of the curve before anything is mixed, because `buf` is the
    // INPUT and hysteresis and surge both need it after the shaping
    this._shape(NEW, buf, n, mode, st, false)
    if (fad) this._shape(WAS, buf, n, mode, st, true)

    for (let i = 0; i < n; i++) {
      const x = buf[i]
      let y   = NEW[i]

      if (fad) y = WAS[i] + (y - WAS[i]) * FAD[i >> sh]

      // Hysteresis reads the tables in force and is NOT crossfaded, because it
      // does not need to be: the model's state IS its own output, and replacing
      // the anhysteretic curve changes dM/dt rather than M.  So the loop bends
      // toward the new shape instead of stepping to it.
      if (on) y += hy * (c.hys.step(x, T, k, st.cur, st.dcur) - y)

      const o = SUR[i >> sh]
      buf[i] = o ? y + o * (x - y) : y
    }

    if (fad) c.fade = Math.max(0, c.fade - _BLOCK_)

    c.os.down(WET, _BLOCK_)

    for (let s = 0; s < _BLOCK_; s++) {
      const r = (at0 + s + DRY - lat) & (DRY - 1)
      let y = WET[s] * c.ng[r]

      // The offset `bias` and every asymmetric curve leaves behind
      if (blk) {
        const pre = y
        y = y - c.dcX + this.dc * c.dcY
        c.dcX = pre
        c.dcY = y
      }

      // The make-up.  Linked, it walks down as the drive goes up, so pushing
      // the curve harder does not also make it louder.
      const db = inputs.trim[vo][s] - (lnk ? inputs.drive[vo][s] : 0)
      c.trm = smooth(c.trm, dbToLevel(db), this.r)
      y *= c.trm

      const dry = c.dry[r]
      out[s] = dry + (y - dry) * inputs.mix[vo][s]
    }

    c.at = (at0 + _BLOCK_) & (DRY - 1)
  }
}


// y = x, as a table.  What a vintage that was never heard through should read as.
function ramp() {
  const out = new Float32Array(LUT)
  for (let i = 0; i < LUT; i++) out[i] = xAt(i, LUT)
  return out
}
