// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import WaveTable, {WaveMorph, sampleFarrow, levelFade, wavePos}
  from '../algo/WaveTable.js'
import WaveKernel  from '../algo/WaveKernel.js'
import VoiceValues from '../engine/VoiceValues.js'
import {bankAt}    from '../algo/util.js'
import UnisonStack, {MAX, UNISON_MAX, lanesFor, unisonPorts}
  from '../algo/unison.js'

// Wavetable oscillator: the signal-generation half of an oscillator, like
// Waveshaper, but reading a stack of band-limited single-cycle frames instead
// of an analytic waveform.  Reads a stereo phase bus (0..1 per voice/channel)
// from PhaseGen or SyncPhase; the phase increment is derived from that signal,
// which is what picks the band-limited level (see WaveTable.js).
//
// `index` sweeps the frame stack and interpolates between neighbors.  Unison
// runs up to MAX detuned copies per channel, each with its own phase
// accumulator driven by the same increment scaled by its pitch ratio.
//
// Those accumulators need to know when the phase producer restarts, and the
// phase signal cannot say: a reset from 0.9 to 0.0 is indistinguishable from a
// normal 0.1 increment.  So `gate` (wire it alongside PhaseGen's) resyncs the
// stack on its rising edge; a backwards jump of more than half a cycle is
// caught as well, which covers a hard sync arriving with no gate.
//
// The tables live in config.data as BANKS, `banks[i]` each one table: a COPY,
// `frames` the frame DOCUMENT the patch owns outright -- the same document a
// distortion's curves are, since `T_k(cos t) = cos kt` makes a stack of
// transfer curves and a wavetable the same object (see engine/frameDoc.js and
// docs/Wavetable_Editor.md) -- or a .wav's audio, `src` its `blob:` (see
// engine/carry.js).  Either way the samples reach this side as `_banks`, a
// pyramid per bank built by MediaResolve on the main thread -- see onEdit.
//
// `bank` is the one on show, which plays unless a wired `bank` input picks
// another -- per voice, so velocity can choose a table.  A voice whose table
// changes under it crossfades; one starting a note cuts straight over.

const FADE  = 0.01   // seconds to crossfade a table swap
const pWrap = p => p - Math.floor(p)
const clamp01 = v => 0 < v ? (1 < v ? 1 : v) : 0

// What a lane's pitch, pan, start phase and drift are is algo/unison.js's --
// none of it is about reading a table, and the Waveshaper stacks lanes off the
// same answers (see unisonPorts, UnisonStack).
export {UNISON_MAX, lanesFor}

export default class Wavetable {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.lastPhase = new Float64Array(nv * _CHS_)        // prev input phase
    this.lastDt    = new Float64Array(nv * _CHS_)        // prev increment
    this.uphase    = new Float64Array(nv * _CHS_ * MAX)  // unison phases

    this.lastGate = new Float32Array(nv)                 // prev gate sample

    // Per-block scratch: gate edges, master phase, increment, resync points
    this.gbuf = new Uint8Array(_BLOCK_)
    this.pbuf = new Float64Array(_BLOCK_)
    this.dbuf = new Float64Array(_BLOCK_)
    this.rst  = new Uint8Array(_BLOCK_)

    // Frame position per sample, shared by every lane of a voice
    this.ibuf  = new Float64Array(_BLOCK_)
    this.a0buf = new Int32Array(_BLOCK_)
    this.a1buf = new Int32Array(_BLOCK_)
    this.fbuf  = new Float64Array(_BLOCK_)

    // Channel accumulators.  f64 so summing 63 lanes doesn't round on every
    // add, and so a shared pass can feed both channels from one set of reads.
    this.accL = new Float64Array(_BLOCK_)
    this.accR = new Float64Array(_BLOCK_)

    this.uni = new UnisonStack(nv, ctx.rate)

    // Lane bucketing for the SIMD path: level, crossfade weight, and which
    // lane each kernel slot came from
    this.kLevel = new Int32Array(MAX)
    this.kFade  = new Float64Array(MAX)
    this.kSlot  = new Int32Array(MAX)

    // A table per bank, the one on show, and every table built so far by the
    // pyramid it was built from (see tableOf)
    this.tables = [WaveTable.default()]
    this.edited = 0
    this.made   = new WeakMap

    // The SIMD kernel and the morph scratch it reads, one pair per frame size:
    // the kernel is sized to a table, and the morph's banks live in its memory
    this.kits = new Map
    this.kitFor(WaveTable.default().size)

    // Where each voice is -- which bank, and where in its table -- for the
    // front panel
    this.vBank  = new Int32Array(nv)
    this.wired  = false                 // whether anything picks the bank
    this.vIndex = new Float64Array(nv)
    this.shown  = new VoiceValues(nv)

    // Swapping tables mid-note steps the waveform, so the old one is held and
    // crossfaded out.  Per voice, since each reads its own bank: the table it
    // reads, the one fading out, and how far the fade has got.
    this.vTable   = new Array(nv).fill(this.tables[0])
    this.vFrom    = new Array(nv).fill(null)
    this.vFade    = new Float64Array(nv).fill(1)
    this.fadeStep = 1 / Math.max(1, ctx.rate * FADE)
  }


  static get config() {
    return {
      inputs: {
        phase: {type: 'audio'},
        pm:    {type: 'signal'},
        gate:  {type: 'signal', note: 'gate'},

        index: {
          type:    'signal',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          format:  'percent',
        },

        ...unisonPorts(),

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},
        bank:    {type: 'signal'},        // [0, 1] across the banks
      },

      outputs: {signal: {type: 'audio'}},

      // Named `wave`, not `index`: a compound face resolves a ref against
      // inputs before state, so it would collide with the index input
      state:   {wave: {}},

      // A bank's src/name identify a media-library table; the samples are
      // fetched from it and pushed separately, so nothing large is persisted.
      // `frames` is the other way to hold one: the DESCRIPTIONS, in the patch
      // -- which an older project may still hold, and which takes precedence
      // over `src` when it is there.  `bank` is the one on show.
      data: {banks: [{src: null, name: 'default'}], bank: 0, frame: 0},

}
  }


  // config.data changed.  The samples arrive as prebuilt pyramids (_banks)
  // pushed by MediaResolve -- decoding and building here would stall the audio
  // thread for tens of milliseconds, which is a dropout.  No levels yet means
  // the built-in default, which is also what plays until they arrive.
  //
  // `_levels` on the bag itself is an AUDITION, a table heard on the bank on
  // show without being committed to it (see MediaResolve.audition,
  // components/WaveDocEditor.hear).  The next resolve clears it.
  onEdit(config) {
    const data  = config.data || {}
    const n     = Math.max(1, data.banks?.length ?? 0)
    this.edited = 0 < data.bank && data.bank < n ? data.bank : 0

    // One frame rebuilt, which is what a drag in the frames editor pushes: it is
    // spliced into the pyramid this component is already playing, with no
    // crossfade -- the shape is being dragged, and a 10ms fade per mouse move is
    // a tremolo (see engine/MediaResolve.previewFrame).
    //
    // Only into a pyramid pushed FOR this component, the bank on show's: the
    // built-in default is shared by every oscillator playing it.  Identity, not
    // contents: the push arrives cloned, so a repeat means another edit and any
    // other data change means none.
    const on = this.tables[this.edited]

    if (data._frame && data._frame !== this._frame &&
        on && on !== WaveTable.default()) {
      this._frame = data._frame
      if (on.setFrame(data._frame.index, data._frame.levels))
        for (const kit of this.kits.values()) kit.morph.invalidate()
      return
    }

    this._frame = data._frame ?? null

    // A voice moves onto its new table in process(), which is where it knows
    // whether it is mid-note
    this.tables = Array.from({length: n}, (_, i) => this.tableOf(data._banks?.[i]))
    if (data._levels) this.tables[this.edited] = this.tableOf(data)

    for (const t of this.tables) this.kitFor(t.size)
  }


  // A bag's table, built once per pyramid: an edit that leaves the samples
  // alone leaves the voices reading the same table, and so does not fade
  tableOf(bag) {
    const levels = bag?._levels
    if (!levels) return WaveTable.default()

    let t = this.made.get(levels)
    if (t) return t

    try {
      t = WaveTable.fromLevels(levels, bag._size || 2048)

    } catch (e) {
      console.log(`Wavetable: bad table data (${e.message})`)
      return WaveTable.default()
    }

    this.made.set(levels, t)
    return t
  }


  kitFor(size) {
    if (!this.kits.has(size))
      this.kits.set(size, {kernel: WaveKernel.create(size), morph: new WaveMorph})

    return this.kits.get(size)
  }


  // The table voice `vo` reads this block: crossfaded onto where it changed
  // under a sounding note -- a bank switched, or the table replaced -- and cut
  // straight to at a note's start, whose onset is a step anyway
  swap(vo, want, cut) {
    if (want === this.vTable[vo]) return want

    this.vFrom[vo]  = cut ? null : this.vTable[vo]
    this.vFade[vo]  = cut ? 1 : 0
    this.vTable[vo] = want

    return want
  }


  // What the front panel emphasizes: where each voice is in the table.  It goes
  // out as state rather than being read off the `index` port because state is
  // the one channel a linked compound's face carries -- a library Wavetable Osc
  // holds the face alone, with no inner component to subscribe (see
  // VoiceValues).
  //
  // A voice's bank is -1 where nothing is wired to `bank`: whichever is on show,
  // as PianoRoll.update says it.
  update(config, ctx) {
    this.shown.update(config, ctx, 'wave',
      vo => wavePos(this.wired ? this.vBank[vo] : -1, this.vIndex[vo]))
  }


  // Gate edges for a voice, once ahead of the per-channel passes, and whether
  // there was one
  edges(vo, gate) {
    let lg  = this.lastGate[vo]
    let hit = 0

    for (let s = 0; s < _BLOCK_; s++) {
      this.gbuf[s] = 0 < gate[s] && lg <= 0 ? 1 : 0
      hit |= this.gbuf[s]
      lg = gate[s]
    }

    this.lastGate[vo] = lg
    return hit
  }


  // Frame position per sample, hoisted out of the unison loop: every lane
  // reads the same frame pair, only at a different phase.  Returns true when
  // the index holds still for the whole block, which lets one morphed cycle
  // stand in for the pair -- see WaveMorph.
  frames(index, last) {
    const i0 = clamp01(index[0])
    let flat = true

    for (let s = 0; s < _BLOCK_; s++) {
      const idx = clamp01(index[s])
      const fp  = idx * last
      const a0  = fp | 0

      if (idx !== i0) flat = false
      this.ibuf[s]  = idx
      this.a0buf[s] = a0
      this.a1buf[s] = a0 < last ? a0 + 1 : a0
      this.fbuf[s]  = fp - a0
    }

    return flat
  }


  // Phase increments for one channel, and the block's largest, which picks the
  // band-limited level.  At a restart the difference isn't a rate at all --
  // hold the last one and resync the unison stack there.
  increments(pi, pch, pm) {
    let lp    = this.lastPhase[pi]
    let held  = this.lastDt[pi]
    let maxDt = 0

    for (let s = 0; s < _BLOCK_; s++) {
      const p = pWrap(pch[s] + pm[s])
      let dt  = p - lp
      if (dt < 0) dt += 1
      lp = p

      if (this.gbuf[s] || 0.5 < dt) {
        dt = held
        this.rst[s] = 1

      } else {
        this.rst[s] = 0
        held = dt
      }

      this.pbuf[s] = p
      this.dbuf[s] = dt
      if (maxDt < dt) maxDt = dt
    }

    this.lastPhase[pi] = lp
    this.lastDt[pi]    = held
    return maxDt
  }


  // True when one pass can serve both channels: the phase buses agree sample
  // for sample and the stack's per-channel state already matches.  The state
  // half is what makes it safe -- equal input phases do not make two
  // accumulators that drifted apart converge.  PhaseGen's stereo offset is
  // zero by default, so this is the usual case, and it halves the reads.
  synced(vo, n, phase) {
    const a = phase[0]
    const b = phase[1]
    for (let s = 0; s < _BLOCK_; s++) if (a[s] !== b[s]) return false

    const i = vo * _CHS_
    if (this.lastPhase[i] !== this.lastPhase[i + 1] ||
        this.lastDt[i]    !== this.lastDt[i + 1]) return false

    const p = i * MAX
    for (let u = 0; u < n; u++)
      if (this.uphase[p + u] !== this.uphase[p + MAX + u]) return false

    return true
  }


  // Carry a shared pass's state onto the second channel, so the next block's
  // sync check still sees the two agreeing.  Lanes past `n` are left alone;
  // raising unison simply costs one unshared block while they catch up.
  mirror(vo, n) {
    const i = vo * _CHS_
    this.lastPhase[i + 1] = this.lastPhase[i]
    this.lastDt[i + 1]    = this.lastDt[i]

    const p = i * MAX
    this.uphase.copyWithin(p + MAX, p, p + n)
  }


  // The SIMD path.  Lanes are bucketed by band-limited level and the kernel is
  // called once per bucket: a bucket shares the shift that turns a Q0.32 phase
  // into a table position, and WASM SIMD has no per-lane shift.  Normal detune
  // spans well under an octave, so this is usually one or two calls.
  //
  // The kernel accumulates across calls, so it is reset once and finished
  // once, and each lane's phase is read back into the component's own state --
  // the JS reader has to be able to take over on the next block.
  kernelPass(kit, wt, lay, n, base, smooth, pi, both, ch) {
    const kn = kit.kernel

    kn.samples(this.dbuf, this.pbuf, this.rst)
    kn.reset()

    for (let u = 0; u < n; u++) {
      const lvl = smooth ? wt.clampLevel(base + lay.lr[u]) : 0
      const k   = lvl | 0
      const f   = wt.maxLevel <= k ? 0 : levelFade(lvl)

      this.kLevel[u] = k
      this.kFade[u]  = 0 < f ? f : 0
    }

    for (let k = 0; k <= wt.maxLevel; k++) {
      let i = 0, faded = 0

      for (let u = 0; u < n; u++) {
        if (this.kLevel[u] != k) continue

        kn.lane(i, this.uphase[pi * MAX + u], lay.ratio[u], lay.off[u],
          (ch & 1) ? lay.er[u] : lay.eg[u], both ? lay.er[u] : 0, this.kFade[u])

        this.kSlot[i] = u
        if (0 < this.kFade[u]) faded = 1
        i++
      }

      if (!i) continue

      kit.morph.level(k)
      if (faded) kit.morph.level(k + 1)

      const to = (i + 3) & ~3
      kn.pad(i, to)
      kn.lanes(to, kn.levelOffset(k), kn.levelOffset(k + 1), kn.levelShift(k),
        faded)

      for (let j = 0; j < i; j++)
        this.uphase[pi * MAX + this.kSlot[j]] = kn.phaseOf(j)
    }

    kn.done()
  }


  emit(out, acc, bipolar) {
    if (bipolar) for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s]
    else for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s] * 0.5 + 0.5
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.spread
    const step = this.fadeStep
    const nb   = this.tables.length
    this.wired = !!inputs.bank?.connected

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      // This voice's bank, and the table being crossfaded out, if any -- read
      // from the block's start position and advanced once at the end
      const edge  = this.edges(vo, inputs.gate[vo])
      const bank  = this.vBank[vo] = bankAt(inputs.bank, vo, nb, this.edited)
      const wt    = this.swap(vo, this.tables[bank], edge)
      const kit   = this.kits.get(wt.size)
      const from  = this.vFrom[vo]
      const start = this.vFade[vo]

      const bipolar = 0 < inputs.bipolar[vo]
      const smooth  = 0 < inputs.smooth[vo]
      const lay     = this.uni.layout(vo, lanesFor(inputs.unison[vo]),
        inputs.detune[vo], mode, inputs.width[vo], inputs.phspread[vo])

      // On top of the cached layout, so a wobbling ratio does not rebuild the
      // pan law and the levels every block (see UnisonStack.drift)
      this.uni.drift(vo, lay, inputs.drift[vo], ctx.rate)

      // The lanes to run: both sets while a layout change is being walked onto
      const n     = lay.en
      const pm    = inputs.pm[vo]
      const phase = inputs.phase[vo]

      // A lane coming into use is seeded off the centre lane rather than
      // resumed from a stale phase -- one call per channel, this reader
      // keeping a set of accumulators per channel (see UnisonStack.seedGrown)
      if (0 <= lay.grew) {
        for (let ch = 0; ch < _CHS_; ch++)
          this.uni.seedGrown(lay, this.uphase, (vo * _CHS_ + ch) * MAX)

        lay.grew = -1
      }

      // A held index lets one morphed cycle stand in for the frame pair.  The
      // fade path reads two tables whose frame counts may differ, so it keeps
      // to the general one for the 10ms it lasts.
      const flat = this.frames(inputs.index[vo], wt.last) && !from
      if (flat)
        kit.morph.begin(wt, this.a0buf[0], this.a1buf[0], this.fbuf[0],
          kit.kernel?.bank)

      const both = _CHS_ == 2 && this.synced(vo, n, phase)
      const accL = this.accL
      const accR = both ? this.accR : null

      for (let ch = 0; ch < _CHS_; ch++) {
        if (both && ch) break

        const pi    = vo * _CHS_ + ch
        const maxDt = this.increments(pi, phase[ch], pm)
        const base  = wt.levelBase(maxDt)

        // A four-wide group does four lanes' work whatever `n` is, and the
        // per-block cost is the same either way, so one lane loses to JS
        if (flat && kit.kernel && 1 < n) {
          this.kernelPass(kit, wt, lay, n, base, smooth, pi, both, ch)
          this.emit(outputs.signal[vo][ch], kit.kernel.outL, bipolar)
          if (both) this.emit(outputs.signal[vo][1], kit.kernel.outR, bipolar)
          continue
        }

        const obase = from ? from.levelBase(maxDt) : 0

        accL.fill(0)
        if (accR) accR.fill(0)

        for (let u = 0; u < n; u++) {
          const ratio = lay.ratio[u]
          const off   = lay.off[u]
          const g1    = (ch & 1) ? lay.er[u] : lay.eg[u]
          const g2    = accR ? lay.er[u] : 0

          // One log per channel, shifted by the lane's detune in octaves
          const lvl = smooth ? wt.clampLevel(base + lay.lr[u]) : 0
          const k   = lvl | 0
          const f   = wt.maxLevel <= k ? 0 : levelFade(lvl)

          const ui = pi * MAX + u
          let uph  = this.uphase[ui]

          // `uph + off` is left unwrapped: the readers mask the tap index, so
          // a phase in [0, 2) lands on exactly the taps its wrapped self would
          if (flat) {
            const L0 = wt.size >> k
            const b0 = kit.morph.level(k)
            const b1 = 0 < f ? kit.morph.level(k + 1) : null

            for (let s = 0; s < _BLOCK_; s++) {
              uph = this.rst[s] ? this.pbuf[s]
                : pWrap(uph + this.dbuf[s] * ratio)

              const ph = uph + off
              let v    = sampleFarrow(b0, L0, ph)
              if (b1) v += (sampleFarrow(b1, L0 >> 1, ph) - v) * f

              accL[s] += v * g1
              if (accR) accR[s] += v * g2
            }

          } else {
            const olvl = from && smooth
              ? from.clampLevel(obase + lay.lr[u]) : 0

            for (let s = 0; s < _BLOCK_; s++) {
              uph = this.rst[s] ? this.pbuf[s]
                : pWrap(uph + this.dbuf[s] * ratio)

              const a0 = this.a0buf[s]
              const a1 = this.a1buf[s]
              const ff = this.fbuf[s]
              const ph = uph + off
              let v    = wt.sampleLevel(k, a0, a1, ff, ph)
              if (0 < f) v += (wt.sampleLevel(k + 1, a0, a1, ff, ph) - v) * f

              if (from) {
                const w = start + s * step
                const a = from.read(this.ibuf[s], ph, olvl)
                v = w < 1 ? a + (v - a) * w : v
              }

              accL[s] += v * g1
              if (accR) accR[s] += v * g2
            }
          }

          this.uphase[ui] = uph
        }

        this.emit(outputs.signal[vo][ch], accL, bipolar)
        if (accR) this.emit(outputs.signal[vo][1], accR, bipolar)
      }

      if (both) this.mirror(vo, n)

      // Where this voice ended the block, for the front panel
      this.vIndex[vo] = this.ibuf[_BLOCK_ - 1]

      if (from) {
        this.vFade[vo] = start + _BLOCK_ * step
        if (1 <= this.vFade[vo]) {
          this.vFade[vo] = 1
          this.vFrom[vo] = null
        }
      }
    }
  }
}
