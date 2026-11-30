// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SVF, {SMOOTH, svfType, isEQType} from '../algo/SVF.js'
import {ramp, trim} from '../algo/gainStage.js'
import FFT      from '../algo/FFT.js'
import {BANDS, bandColor, spread} from '../algo/eqBands.js'

const FSIZE = 4096            // analysis window
const BINS  = FSIZE / 2       // ...and what one spectrum of it is

// Block scratch, shared by every instance: the audio thread runs one process()
// at a time and none of this outlives the call
const SHIFT = new Float32Array(_BLOCK_)   // one band's shifted cutoff
const RATIO = new Float32Array(_BLOCK_)   // 2^(shift/12), which all bands share
const MIX   = new Float32Array(_BLOCK_)   // smoothed wet/dry

// Face geometry, in grid cells: the graph, the gutter of global knobs beside it,
// and a row per band control under both
const GRAPH  = 3.15
const GUTTER = 1.1
// Five rows now rather than four, so each is a little shorter than it was:
// `dom` is a per-band control and belongs in the band's own column, not in a
// gutter that would only be able to say one thing for every band
const ROWS   = {type: [3.19, 0.30], dom: [3.52, 0.28], freq: [3.83, 0.36],
  res: [4.22, 0.36], gain: [4.61, 0.36]}

// A console EQ's layout, and transparent as it stands: shelves at the ends,
// bells between them, every gain at 0dB.  The frequencies have to differ or the
// dots land on top of each other.
//
// Written for BANDS of them and sampled for however many the class has, the way
// the colors are (see eqBands.spread): a band's frequency is a place in the
// audible range, so fewer bands means a wider stride and not a lower top end.
const DEF_FREQ = [60, 150, 350, 800, 1600, 3200, 6400, 12000]
const DEF_TYPE = ['ls', 'bell', 'bell', 'bell', 'bell', 'bell', 'bell', 'hs']

const defFreq = (i, n) => Math.round(
  spread(DEF_FREQ, i, n, (a, b, f) => a * Math.pow(b / a, f)))

const defType = (i, n) => spread(DEF_TYPE, i, n, (a, b, f) => f < 0.5 ? a : b)

// Short enough for a column one grid cell wide, which is what a band gets
const LABELS = {
  off: 'Off', lp6: 'LP 6', lp12: 'LP 12', lp18: 'LP 18', lp24: 'LP 24',
  hp6: 'HP 6', hp12: 'HP 12', hp18: 'HP 18', hp24: 'HP 24', bp: 'Band',
  notch: 'Notch', ls: 'Lo Shf', hs: 'Hi Shf', bell: 'Bell',
}

// Short enough for the gutter, which is a cell and a tenth wide
const BASIS = {lr: 'L/R', ms: 'M/S'}

// What a band's `dom` is CALLED depends on the basis, so the two label sets
// travel on the port and the control picks between them by reading `basis`
// beside it (see `labelsBy` in ui/SelectCtrl.vue).  The values themselves are
// neutral -- `a` is the left channel or the mid, `b` the right or the side --
// because a stored patch must not change meaning when the switch moves.
const DOM = {
  lr: {both: 'Both', a: 'Left', b: 'Right'},
  ms: {both: 'Both', a: 'Mid',  b: 'Side'},
}

const clampF = f => f < 1 ? 1 : (20000 < f ? 20000 : f)


// The last two samples of what fed band `at`, per channel.  A skipped band is
// at unity, where a biquad's output is its input and so its history is the
// input's -- so keeping this is keeping the band's state warm, at two stores
// instead of the 128 iterations running it would take (see SVF.resume).
function keep(tail, at, buf) {
  for (let ch = 0; ch < _CHS_; ch++) {
    tail[at + ch * 2]     = buf[ch][_BLOCK_ - 1]
    tail[at + ch * 2 + 1] = buf[ch][_BLOCK_ - 2]
  }
}


// Eight SVF bands in series, drawn and dragged as one curve.
//
// Each band is a full Filter SVF -- any of its types, at any of its slopes -- so
// what the EQ is depends entirely on what its bands are set to: a pair of
// shelves, eight bells, a steep pass filter at each end.  `shift` moves every
// band's cutoff together, in semitones, which is also the one control that
// modulates the whole curve from a single wire.
//
// Linear throughout, like the bands it is made of: `trim` is an output level in
// dB and nothing here saturates.  Put a Shaper after it for that.
//
// Idle bands cost nothing.  A band set to `off`, or a gain mode sitting at
// exactly 0dB, is skipped outright -- so the component as it arrives on the grid
// is a row of bands doing nothing at all.  The bands that do run are chained in
// place on the output, which every SVF pass supports: each reads and writes one
// sample at the same index.
//
// How many bands is the CLASS's, not this file's: the config below and the DSP
// alike read it off `this`, so a variant is this code with a different number of
// them and nothing else (see EQ4.js).  Nothing outside the class may assume the
// number -- what a component has is counted off its ports (see
// eqBands.bandCount).
export default class EQ {
  static BANDS = BANDS


  constructor(ctx) {
    const n = ctx.voices.length
    const BANDS = this.bands = this.constructor.BANDS

    this.svf = Array.from({length: n},
      () => Array.from({length: BANDS}, () => new SVF))
    this.idle = Array.from({length: n}, () => new Uint8Array(BANDS))
    this.tail = Array.from({length: n},
      () => new Float32Array(BANDS * _CHS_ * 2))
    this.trm  = new Float32Array(n)
    this.mix  = new Float32Array(n)
    this.started = false      // the smoothers have been put where their ports are

    // Port names, built once: `inputs[`freq${i}`]` inside the loop would be a
    // fresh string per band per voice per block, on the audio thread
    this.names = Array.from({length: BANDS}, (_, i) =>
      ({type: `type${i}`, freq: `freq${i}`, res: `res${i}`, gain: `gain${i}`,
        dom: `dom${i}`}))

    // Which channels each band runs over this block, as [ch0, nch]
    this.chans = Array.from({length: BANDS}, () => [0, _CHS_])

    this.shape = new Array(BANDS)      // each band's [base, order], per block

    this.pre   = new FFT(FSIZE, BINS, 0.85, -100, 0)
    this.post  = new FFT(FSIZE, BINS, 0.85, -100, 0)
    this.mono  = new Float32Array(_BLOCK_)
    this.spec  = new Float32Array(BINS * 2)
    this.bytes = new Uint8Array(this.spec.buffer)
    this.spectrum = true

    // Refilled per band rather than rebuilt, for the same reason as `names`
    this.constIn = {freq: false, res: false, gain: false}
  }


  static get config() {
    const BANDS  = this.BANDS
    const inputs = {
      audio: {type: 'audio', bypass: 'audio'},
      trim:  {type: 'signal', min: -24, max: 34, default: 0, format: 'db'},
      mix:   {type: 'signal', min: 0, max: 1, default: 1, format: 'percent'},
      shift: {
        type: 'signal', min: -24, max: 24, default: 0, format: 'semitones',
      },
      // Which pair the bands are assigned WITHIN.  One switch for the whole
      // EQ, not one per band, because the two are different bases and they do
      // not commute: a left-only filter seen in mid/side moves both of them
      // and couples them, so a chain mixing the two is a 2x2 with crosstalk
      // rather than two independent gains.  Held to one basis, every band is
      // diagonal in it, they all commute, and the response really is two
      // curves (see process, and ui/EQView.vue which draws them).
      basis: {type: 'enum', choices: ['lr', 'ms'], default: 'lr'},
    }

    const ui = [
      {state: 'curve', ui: 'eq', media: ['eq'],
        l: 0, t: 0, r: GUTTER, h: GRAPH},
      {input: 'trim',  ui: 'knob', r: 0.05, t: 0.05, w: 1, h: 1},
      {input: 'mix',   ui: 'knob', r: 0.05, t: 1.10, w: 1, h: 1},
      {input: 'shift', ui: 'knob', r: 0.05, t: 2.15, w: 1, h: 1},
      {input: 'basis', ui: 'select', labels: BASIS,
        r: 0.05, t: 2.80, w: 1, h: 0.3},
    ]

    // A column each, in the band's own color.  Every one of these elements is a
    // wire endpoint as it stands -- anything bound to an input is (see
    // UIView.isIn) -- so 32 wireable band parameters add no ports to the edge.
    for (let i = 0; i < BANDS; i++) {
      const color = bandColor(i, BANDS)
      const col   = {l: i + 0.03, w: 0.94, color}
      const num   = {ui: 'number', align: 'center', fontSize: '10pt'}

      // `base` is what the family is called, so one section of the help
      // documents every band rather than one paragraph per band
      // (see engine/helpRef.js)
      inputs[`type${i}`] = {
        type: 'enum', base: 'type', default: defType(i, BANDS),
        choices: ['off', '<svf>'],
      }
      // Which component of the pair this band works on.  `labelsBy` names the
      // port whose value picks the label set, so one control reads Left/Right
      // or Mid/Side without the stored value ever changing meaning.
      inputs[`dom${i}`] = {
        type: 'enum', base: 'dom', default: 'both',
        choices: ['both', 'a', 'b'],
        labelsBy: 'basis', labelSets: DOM,
      }
      inputs[`freq${i}`] = {
        type: 'signal', base: 'freq', min: 20, max: 20000, scale: 'log',
        format: 'freq', default: defFreq(i, BANDS),
      }
      inputs[`res${i}`] = {
        type: 'signal', base: 'res', min: 0.1, max: 10, scale: 'log',
        default: 1,
      }
      inputs[`gain${i}`] = {
        type: 'signal', base: 'gain', min: -24, max: 24, default: 0,
        format: 'db',
      }

      ui.push({...col, input: `type${i}`, ui: 'select', labels: LABELS,
        t: ROWS.type[0], h: ROWS.type[1]})

      // No `labels` of its own: the port carries both sets and the control
      // picks between them from `basis` (see SelectCtrl)
      ui.push({...col, input: `dom${i}`, ui: 'select',
        t: ROWS.dom[0], h: ROWS.dom[1]})

      for (const row of ['freq', 'res', 'gain'])
        ui.push({...col, ...num, input: `${row}${i}`,
          t: ROWS[row][0], h: ROWS[row][1]})
    }

    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      // a band is a column a cell wide

      inputs,
      outputs: {audio: {type: 'audio'}},

      // The graph is a view of the ports around it and of the spectra this
      // component sends; it holds nothing itself, and is named all the same
      state: {curve: {}},

      data:     {spectrum: true},

      ui,
    }
  }


  onEdit(config) {this.spectrum = config.data?.spectrum ?? true}


  update(config, ctx) {
    if (!this.spectrum) return

    this.spec.set(this.pre.bins, 0)
    this.spec.set(this.post.bins, BINS)
    ctx.update(config.state.curve._index, this.bytes)
  }


  // The wet/dry crossfade, in place on `out` against the audio that arrived.
  // Shaped like `trim` (see algo/gainStage.js), and skipped on the same terms:
  //
  //  - settled at fully wet and being asked for it, which is the DEFAULT, so
  //    there is not even a ramp to run
  //  - or the ramp came out flat at 1, which is the block or two after it got
  //    there.  `dry + (wet - dry)` is not `wet` in floating point, so an EQ at
  //    100% would round every sample it was asked to leave alone.
  blend(out, dry, was, cfg, vo, sm) {
    const mixA = cfg[vo]
    if (cfg.constant && was == 1 && mixA[0] == 1) return was

    was = ramp(MIX, was, mixA, !!cfg.constant, sm)

    for (let s = 0; s < _BLOCK_; s++)
      if (MIX[s] != 1) {
        for (let ch = 0; ch < _CHS_; ch++) {
          const d = dry[ch]
          const o = out[ch]

          for (let i = 0; i < _BLOCK_; i++)
            o[i] = d[i] + (o[i] - d[i]) * MIX[i]
        }

        break
      }

    return was
  }


  // The dry pair rotated into `basis`, straight into the buffer the chain runs
  // in.  In `lr` the components ARE the channels, so it is a copy; in `ms` it
  // is the mid/side encode.
  //
  // A copy even when there is nothing to rotate, because from here the whole
  // chain runs IN PLACE: a band assigned to one component must leave the other
  // exactly as it arrived, and it can only do that if the other is already
  // sitting in the buffer it is not writing to.
  rotate(dry, out, ms) {
    for (let s = 0; s < _BLOCK_; s++) {
      const l = dry[0][s]
      const r = dry[1][s]

      out[0][s] = ms ? (l + r) * 0.5 : l
      out[1][s] = ms ? (l - r) * 0.5 : r
    }
  }


  // ...and back to a pair, in place.  Every band idle rotates and unrotates
  // the same samples, which is the identity, so the idle path needs nothing
  // said about it.
  unrotate(out) {
    for (let s = 0; s < _BLOCK_; s++) {
      const mid  = out[0][s]
      const side = out[1][s]

      out[0][s] = mid + side
      out[1][s] = mid - side
    }
  }


  // Every voice and channel down to one trace, as the Analyzer does it.  Both
  // spectra are scaled the same way, so the difference between them -- the only
  // thing an EQ display is about -- is exact whatever this is.
  sum(bufs, ctx) {
    const mono = this.mono
    mono.fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const buf = bufs[vo]

      for (let ch = 0; ch < _CHS_; ch++)
        for (let s = 0; s < _BLOCK_; s++) mono[s] += buf[ch][s]
    }

    const k = 1 / Math.sqrt(_CHS_ * ctx.voices.length)
    for (let s = 0; s < _BLOCK_; s++) mono[s] *= k
  }


  process(inputs, outputs, ctx) {
    const BANDS = this.bands
    const rate  = ctx.rate
    const sm    = 1 - Math.exp(-1 / (rate * SMOOTH))
    const tCfg  = inputs.trim
    const mCfg  = inputs.mix
    const sCfg  = inputs.shift
    const names = this.names
    const shape = this.shape
    const cIn   = this.constIn

    // An enum belongs to the component, not to a voice, so these are read once
    // for the block
    const ms = inputs.basis == 'ms'
    const chans = this.chans
    let split = false

    // The types and the domains belong to the component rather than to a voice
    for (let i = 0; i < BANDS; i++) {
      const type = inputs[names[i].type]
      shape[i]   = type == 'off' ? null : svfType(type)

      // A band on one component of the pair is a MONO filter: half the
      // channels, and so half the work of the stereo band it would otherwise
      // have been with one channel's result thrown away
      const dom = inputs[names[i].dom]
      chans[i][0] = dom == 'b' ? 1 : 0
      chans[i][1] = dom == 'both' || dom == undefined ? _CHS_ : 1
      if (chans[i][1] != _CHS_) split = true
    }

    // With every band on the pair there is nothing to rotate INTO: filtering
    // the mid and the side by the same curve is filtering L and R by it, so
    // `ms` with no split is exactly the plain chain and pays nothing for the
    // switch being set.
    const rot = split && ms

    // The smoothers start where their ports are, not at zero: the alternative is
    // every project opening with a level sweep nobody asked for
    if (!this.started) {
      this.started = true
      for (let vo = 0; vo < ctx.voices.length; vo++) {
        this.trm[vo] = tCfg[vo][0]
        this.mix[vo] = mCfg[vo][0]
      }
    }

    const shConst = !!sCfg.constant

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const dry  = inputs.audio[vo]
      const out  = outputs.audio[vo]
      const svfs = this.svf[vo]
      const idle = this.idle[vo]
      const tail = this.tail[vo]
      let src    = dry

      // A split chain runs in place on the output from the first band on, so
      // whatever a band does not write is already there to be left alone
      if (split) {
        this.rotate(dry, out, ms)
        src = out
      }

      // The shift ratio once for the voice, since every band shares it
      const sh    = sCfg[vo]
      const ratio = shConst ? Math.pow(2, sh[0] / 12) : 1
      if (!shConst)
        for (let s = 0; s < _BLOCK_; s++) RATIO[s] = Math.pow(2, sh[s] / 12)

      for (let i = 0; i < BANDS; i++) {
        const nm   = names[i]
        const sp   = shape[i]
        const gCfg = inputs[nm.gain]
        const gv   = gCfg[vo]
        const svf  = svfs[i]
        const bin  = src               // what feeds this band
        const at   = i * _CHS_ * 2

        // A band with nothing to do: `off`, or a gain mode sitting at exactly
        // 0dB, where the biquad is unity.  Nothing is reset on the way in --
        // resetting would clear the smoother, and that is what has to ramp on
        // the way out.
        //
        // The tail is kept only while the band is IDLE, which is the only state
        // it can be resumed from: `idle[i]` is set here and nowhere else, so a
        // resume always follows a block that came through here and the tail is
        // always the one before it.  Keeping it on the active path too was a
        // band's worth of stores a block that nothing ever read.
        if (!sp || (isEQType(sp[0]) && gCfg.constant && !gv[0])) {
          idle[i] = 1
          keep(tail, at, bin)
          continue
        }

        // Shifted cutoff.  With shift at rest the port's own buffer goes
        // straight through, so the default costs nothing; otherwise the whole
        // block is filled, because a band whose smoother has not settled reads
        // every sample of it (see SVF.process).
        const fCfg = inputs[nm.freq]
        const fv   = fCfg[vo]
        let fA     = fv
        let fConst = !!fCfg.constant

        if (!shConst || ratio != 1) {
          if (shConst && fConst) SHIFT.fill(clampF(fv[0] * ratio))
          else for (let s = 0; s < _BLOCK_; s++)
            SHIFT[s] = clampF(fv[s] * (shConst ? ratio : RATIO[s]))

          fA     = SHIFT
          fConst = fConst && shConst
        }

        const rCfg = inputs[nm.res]

        // Switched back in: the gain ramps from unity rather than jumping to
        // wherever the knob now is, over states warmed from the block before
        // (see SVF.resume)
        if (idle[i]) {
          idle[i] = 0
          svf.resume(fA[0], rCfg[vo][0], tail, at)
        }

        cIn.freq = fConst
        cIn.res  = !!rCfg.constant
        cIn.gain = !!gCfg.constant

        svf.process(bin, out, sp[0], sp[1], fA, rCfg[vo], gv, rate, cIn,
          chans[i][0], chans[i][1])
        src = out
      }

      // Every band idle: the EQ is a wire, and has to say so in its output
      if (src !== out)
        for (let ch = 0; ch < _CHS_; ch++) out[ch].set(src[ch])

      // Back to a pair before the level and the blend, so `trim` is a level on
      // the output and `mix` a blend against what arrived -- neither of them
      // meaning anything in the middle of a mid/side round trip
      if (rot) this.unrotate(out)

      // The output level, between the chain and the dry blend -- so the blend
      // stays a blend against what arrived and `trim` does not move the dry
      this.trm[vo] = trim(out, this.trm[vo], tCfg[vo], !!tCfg.constant, sm)

      // ...and the blend against what arrived
      this.mix[vo] = this.blend(out, dry, this.mix[vo], mCfg, vo, sm)
    }

    if (this.spectrum) {
      this.sum(inputs.audio, ctx)
      this.pre.add(this.mono)
      this.sum(outputs.audio, ctx)
      this.post.add(this.mono)
    }
  }
}
