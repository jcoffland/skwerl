// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The Sampler's audio window: what it costs, what it can read, and that a
// sample small enough to hold reads exactly as the old flat power-of-two buffer
// read it.
//
// Three things are checked, in order of how much they matter:
//
//  - a held window is sample-exact against FastResample over a flat buffer,
//    which is what the component used to be.  The reader was rewritten to work
//    page by page, and if it interpolates even slightly differently then every
//    sample in every project sounds different.
//  - a paged window never reads a page it does not have, and says so when it
//    cannot: `misses` is the oracle every later stage is measured with.
//  - the memory is the sample's own.  A one second sample used to cost 32MiB.
//
//   test/build.sh && node test/sampler.js
import {readFileSync} from 'fs'
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './lib/driver.js'
import {sampleWindow} from './lib/harness.js'
import {dftMag, formantPeak, peak, rms, vowel} from './lib/measure.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const RATE  = 48000
const BLOCK = 128

const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))
const {default: FastResample} = await import(join(WORK, 'algo/FastResample.js'))

// The spectral mode builds an FFT, and a worklet hands the module over on the
// way up (AudioProcessor).  The driver does not, so it is done here.
const {default: FFT} = await import(join(WORK, 'algo/FFT.js'))
FFT.attach(await WebAssembly.compile(readFileSync(join(WORK, 'algo/pffft.wasm'))))

// A Sampler with its note plugged in wherever a test holds a gate: a finite
// mode waits for one, now that an unwired note no longer stands in (see
// Sampler.process).  At the sample's own root, as a real note carries its
// pitch with its gate -- A440 where the test names no root, the one pitch a
// float32 lane holds exactly, so unity is exactly unity.  A test that plays a
// `freq` of its own has its note carry that, which is the pitch it asked for:
// a note with none plays at the root, whatever the knob says (2026-10-06).
const {FREQ, GATE} = await import(join(WORK, 'engine/note.js'))
const sampler = async (values, opts) => {
  const d = await driver('Sampler', values, opts)
  if (!d.inputs.note.connected) return d

  if (values.root == undefined) d.inputs.root.fill(69)
  const hz = values.freq ?? 440 * 2 ** (((values.root ?? 69) - 69) / 12)
  for (const v of d.inputs.note) v[FREQ].fill(hz)

  return d
}

const mib = b => (b / (1 << 20)).toFixed(2) + ' MiB'


// A sample with no symmetry, so a tap read one place out is visible
const tone = (n, f = 0.013) => Float32Array.from({length: n},
  (_, i) => Math.sin(2 * Math.PI * f * i) * (0.3 + 0.7 * i / n))


// --- A held sample reads exactly as a flat buffer did ------------------------
{
  const N    = 4801                 // not a power of two, not a page multiple
  const l    = tone(N)
  const r    = tone(N, 0.0071)
  const win  = SampleWindow.hold(2, N)

  win.write([l, r], N)

  // What the component held before: the sample in a 1<<22 buffer, read with the
  // masking interpolator
  const SIZE = 1 << 22
  const flat = [new Float32Array(SIZE), new Float32Array(SIZE)]
  const old  = new FastResample(SIZE)

  flat[0].set(l)
  flat[1].set(r)

  let worst = 0
  let at    = 0

  // Every fractional position across the sample, both channels
  for (let i = 0; i < N; i++)
    for (const f of [0, 0.25, 1 / 3, 0.5, 0.75, 0.999]) {
      const pos = i + f

      for (let ch = 0; ch < 2; ch++) {
        const a = old.lagrange4(flat[ch], pos)
        const b = win.sample(ch, pos)
        const d = Math.abs(a - b)

        if (worst < d) {worst = d; at = pos}
      }
    }

  check('held window is bit-identical to the flat reader', !worst,
    worst ? `worst ${worst.toExponential(2)} at ${at}` : '')
  check('held window costs the sample, not a maximum',
    win.data.byteLength == 8 * N,
    `${mib(win.data.byteLength)} vs ${mib(8 * SIZE)}`)
  check('held window never misses', !win.misses)

  // ...and the multi-channel read is the same reader.  `sampleAll` spells the
  // Lagrange weights out instead of calling `lagrange4` -- inlining them IS
  // what makes it worth having -- so the two can drift, and this is what stops
  // them.  Every fractional position, both channels, and the page boundaries
  // and clip ends where it falls back to a tap at a time.
  const tap = new Float64Array(2)
  let  apart = 0, awry = 0

  for (let i = -2; i < N + 2; i++)
    for (const f of [0, 0.25, 1 / 3, 0.5, 0.75, 0.999]) {
      const pos = i + f

      win.sampleAll(pos, tap)

      for (let ch = 0; ch < 2; ch++) {
        const d = Math.abs(win.sample(ch, pos) - tap[ch])

        if (apart < d) {apart = d; awry = pos}
      }
    }

  check('sampleAll reads what sample does, to the bit', !apart,
    apart ? `worst ${apart.toExponential(2)} at ${awry}` : '')
}


// --- A paged window: residency, and what it does without it ------------------
{
  const PAGE  = 64
  const SLOTS = 8
  const N     = PAGE * 40
  const src   = tone(N)
  const desc  = SampleWindow.allocate(2, {length: N, pageSamples: PAGE,
    slots: SLOTS})
  const win   = new SampleWindow(desc)

  win.length = N

  check('paged window is the budget, not the clip',
    win.data.byteLength == 8 * PAGE * SLOTS, mib(win.data.byteLength))

  // Nothing loaded: every read is a miss and reads as silence, and nothing
  // reads out of bounds
  check('an empty window reads silence', !win.sample(0, PAGE * 3 + 7))
  check('...and counts the miss', win.misses == 1)

  // A "worker" filling slots the way SampleServer does
  const fill = p => {
    const slot = win.slotOf(p)
    const at   = slot * win.slotSize

    win.meta[slot] = -1
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < PAGE; i++)
        win.data[at + c * PAGE + i] = src[p * PAGE + i]
    win.meta[slot] = p
  }

  for (let p = 0; p < SLOTS; p++) fill(p)

  win.meta[win.missAt] = 0

  // Reads inside the resident run, including across every page boundary
  let worst = 0
  for (let i = 1; i < PAGE * SLOTS - 2; i++) {
    const d = Math.abs(win.at(0, i) - src[i])
    if (worst < d) worst = d
  }

  check('a resident run reads back exactly', !worst && !win.misses,
    `misses ${win.misses}`)

  // The boundary case the fast path cannot take: taps either side of a page edge
  const edge = new FastResample(1 << 16)
  const flat = new Float32Array(1 << 16)
  flat.set(src.subarray(0, PAGE * SLOTS))

  worst = 0
  for (const i of [PAGE - 1, PAGE, PAGE + 1, 2 * PAGE, 3 * PAGE - 1])
    for (const f of [0.1, 0.5, 0.9]) {
      const d = Math.abs(win.sample(0, i + f) - edge.lagrange4(flat, i + f))
      if (worst < d) worst = d
    }

  check('taps across a page edge match the flat reader', worst < 1e-7,
    worst.toExponential(2))

  // The guarantee: a run of at most `slots` pages is resident together
  check('fits() is the pinning rule', win.fits(0, PAGE * SLOTS) &&
    !win.fits(0, PAGE * SLOTS + 1))

  const span = win.span(PAGE * 2)
  check('span() is the run that is here',
    span.from == 0 && span.to == PAGE * SLOTS, `${span.from}..${span.to}`)

  // want() asks per slot, and never for what is already there
  win.meta.fill(-1, win.slots, 2 * win.slots)
  win.want(PAGE * SLOTS, PAGE * (SLOTS + 3))

  const wants = []
  for (let s = 0; s < SLOTS; s++)
    if (0 <= win.meta[SLOTS + s]) wants.push(win.meta[SLOTS + s])

  check('want() names the pages, not the samples',
    wants.join() == [8, 9, 10].join(), wants.join())

  // ...and does not evict a page that has not been flushed yet
  win.meta.fill(-1, win.slots, 2 * win.slots)
  win.want(PAGE * SLOTS, PAGE * (SLOTS + 3), PAGE * 2)

  let evicts = 0
  for (let s = 0; s < SLOTS; s++)
    if (0 <= win.meta[SLOTS + s] && win.meta[s] * PAGE >= PAGE * 2) evicts++

  check('want() leaves unflushed pages alone', !evicts)
}


// --- The component, driven -------------------------------------------------
// A component holding a sample plays it back at unity: the identity case, and
// the one every project depends on
{
  const N = 8000
  const l = tone(N)
  const r = tone(N, 0.0071)
  const d = await sampler({speed: 1, start: 0, end: 1, mode: 'repitch',
    play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {_window: sampleWindow([l, r])}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  check('a loaded sample is the window', d.comp.win?.length == N,
    `${d.comp.win?.length}`)
  check('...held, and its own size', d.comp.win.held &&
    d.comp.win.data.byteLength == 8 * N, mib(d.comp.win.data.byteLength))

  // driver.js does not run a transport, and PlayHead's clock is the frame
  // counter -- left at zero the head restarts on every block
  const out = d.run(Math.ceil(N / BLOCK), () => 0, b => d.ctx.frame = b * BLOCK)
  let worst = 0

  // The head starts at 0 and advances a sample a sample: output i is sample i.
  // The last two are the interpolator's taps running off the end.
  for (let i = 1; i < N - 2; i++) {
    const dd = Math.abs(out[0][i] - l[i])
    if (worst < dd) worst = dd
  }

  check('plays the sample back at unity', worst < 1e-6, worst.toExponential(2))
  check('no misses playing a held sample', !d.comp.win.misses)
}


// --- The document's loop ----------------------------------------------------
// `start` and `end` are fractions of the loop a sample's document sets, one
// time round at the song's tempo, and not of the whole file (Joseph,
// 2026-09-24).  A quarter of the file from a quarter in: at 120bpm in 4/4 a bar
// is two seconds, so a loop of N/4 frames is that many bars.
{
  const N    = 8000
  const l    = tone(N)
  const bars = N / 4 / RATE / 2
  const play = async (start, end) => {
    const d = await sampler({speed: 1, start, end, mode: 'repitch',
      play: 'trigger', gate: 1}, {rate: RATE})

    d.ctx.bpm      = new Float32Array(BLOCK).fill(120)
    d.ctx.barBeats = 4
    d.comp.onEdit({data: {_window: sampleWindow([l, l]),
      play: {from: N / 4 / RATE, bars}},
      state: {waveform: {_index: 1}, position: {_index: 2}}})

    return d.run(Math.ceil(N / BLOCK), () => 0,
      b => d.ctx.frame = b * BLOCK)[0]
  }

  // How far `out` follows the file from `from`, and whether it is silent after
  const follows = (out, from, n) => {
    let worst = 0
    for (let i = 1; i < n - 2; i++)
      worst = Math.max(worst, Math.abs(out[i] - l[from + i]))
    return worst
  }
  const quiet = (out, n) => out.slice(n + 2).every(v => !v)

  const whole = await play(0, 1)
  check('the whole range plays the loop, from where it starts',
    follows(whole, N / 4, N / 4) < 1e-6, follows(whole, N / 4, N / 4))
  check('...and stops where it ends', quiet(whole, N / 4))

  const half = await play(0.5, 1)
  check('`start` is a fraction of the loop, not of the file',
    follows(half, N / 4 + N / 8, N / 8) < 1e-6 && quiet(half, N / 8),
    follows(half, N / 4 + N / 8, N / 8))
}


// --- A frozen voice with no note plays at the root --------------------------
// `position` wired holds the head, and a held head sounds whether or not a note
// is under it.  A voice whose note input carries no pitch read at a ratio of
// nothing -- one sample over and over -- and screeched (Joseph, 2026-09-24).
// At the root is exactly what a note ON the root plays.
{
  const N    = 48000
  const l    = tone(N, 220 / RATE)
  const play = async hz => {
    const d = await sampler({mode: 'granular', play: 'loop', root: 60,
      position: 0.5}, {rate: RATE})

    d.inputs.position.connected = true
    d.inputs.note.connected     = true
    d.inputs.note[0][1].fill(hz)              // the note's pitch lane
    d.comp.onEdit({data: {_window: sampleWindow([l, l])}, state: {waveform:
      {_index: 1}, position: {_index: 2}}})

    return d.run(100, () => 0, b => d.ctx.frame = b * BLOCK)[0]
  }

  const none = await play(0)
  const root = await play(440 * Math.pow(2, (60 - 69) / 12))
  let worst = 0
  for (let i = 0; i < none.length; i++)
    worst = Math.max(worst, Math.abs(none[i] - root[i]))

  check('a frozen voice with no pitch plays what a note on its root does',
    worst < 1e-5 && 0 < rms(root, 0, root.length), worst.toExponential(2))
}


// --- `spread` pans the grains ----------------------------------------------
// A MONO sample through the granular mode: the two output channels can only
// differ if something panned a grain, so the separation IS the measurement.
// It used to be zero at every setting -- the pan was computed and never read.
{
  const N = 8000
  const m = tone(N)

  // ONE grain -- `density` is a count now, and 1 is the fewest -- so there is
  // no cloud and the window sum stays under the normalizer's floor: what is
  // out IS that grain at exactly the gain `spread` gave it.  The grain reads
  // the same places at either setting, nothing else here being random, so the
  // two runs line up sample for sample.
  const one = async spread => {
    const d = await sampler({mode: 'granular', play: 'trigger',
      gate: 1, speed: 1, start: 0, end: 1, density: 1, grsize: 0.02, spread},
      {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([m])}, state: {waveform: {_index: 1},
      position: {_index: 2}}})

    return d.run(60, () => 0, b => d.ctx.frame = b * BLOCK)
  }

  const flat = await one(0)
  const wide = await one(1)

  let mono = 0, drift = 0, over = 0, sep = 0, peak = 0

  for (let i = 0; i < flat[0].length; i++) {
    const was  = Math.abs(flat[0][i])
    const near = Math.max(Math.abs(wide[0][i]), Math.abs(wide[1][i]))
    const far  = Math.min(Math.abs(wide[0][i]), Math.abs(wide[1][i]))

    mono  = Math.max(mono,  Math.abs(flat[0][i] - flat[1][i]))
    drift = Math.max(drift, Math.abs(near - was))
    over  = Math.max(over,  far - was)
    sep   = Math.max(sep,   was - far)
    peak  = Math.max(peak,  was)
  }

  check('spread 0 leaves a mono sample mono', !mono, mono.toExponential(2))
  check('...and it is not silence', 0.01 < peak, peak.toFixed(4))

  // The law: the near channel keeps its level exactly and the far one falls
  // away, so panning takes level OFF a channel and never adds any
  check('spread 1 keeps the near channel', !drift, drift.toExponential(2))
  check('...and takes level off the far one', 0.01 < sep, sep.toFixed(4))
  check('...never adding any', over <= 0, over.toExponential(2))
}


// --- The grain modes --------------------------------------------------------
// The cloud used to be eight taps sharing one window phase: a comb that passed
// only multiples of 8/grsize and annihilated everything else -- a 200Hz sine
// through it was digital silence -- under a 100% tremolo at 1/grsize, and 9dB
// hot because the count it divided by is the wrong divisor for grains that add
// coherently.  Flatness is the oracle for all three at once: a cloud that is
// continuous, phase-spread and normalized by its window sum passes a sine at
// unity, and no other arrangement of those three does.
//
// `ctx.frame` has to move.  test/lib/driver.js leaves it at 0, which pins the play
// head inside the first block and measures nothing.
{
  const N    = 2 * RATE
  const sine = f => Float32Array.from({length: N},
    (_, i) => Math.sin(2 * Math.PI * f * i / RATE))

  const play = async (values, src, blocks = 400) => {
    const d = await sampler(
      {play: 'loop', gate: 1, root: 60, ...values}, {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([src, src])}})

    return d.run(blocks, () => 0, b => d.ctx.frame = b * BLOCK)
  }

  let worst = 0

  for (const f of [40, 80, 120, 160, 200, 240, 320, 400]) {
    const out = await play({mode: 'granular', grsize: 0.1, density: 8}, sine(f))
    const db  = 20 * Math.log10(rms(out[0], 20000, 45000) / Math.SQRT1_2 + 1e-30)

    worst = Math.max(worst, Math.abs(db))
  }

  check('the grain cloud passes a sine at unity, 40Hz to 400Hz',
    worst < 0.2, `worst ${worst.toFixed(2)}dB`)

  // ...and nothing is riding on it.  One cycle of the tone per window, or the
  // window's own ragged edge reads as a tremolo that is not there.
  {
    const out = await play({mode: 'granular', grsize: 0.1, density: 8}, sine(240))
    let lo = Infinity, hi = 0

    for (let t = 20000; t < 44800; t += 200) {
      const r = rms(out[0], t, t + 200)
      lo = Math.min(lo, r)
      hi = Math.max(hi, r)
    }

    check('...with no tremolo left on it', hi - lo < 0.01,
      `${lo.toFixed(3)}..${hi.toFixed(3)}`)
  }

  // Level, which the window sum is what makes right.  `density` is the overlap,
  // so it must not be a volume control either.
  for (const mode of ['repitch', 'granular', 'stretch']) {
    let worst = 0

    for (const density of [2, 4, 8]) {
      const out = await play({mode, grsize: 0.1, density}, sine(240))
      worst = Math.max(worst, Math.abs(1 - peak(out[0])))
    }

    check(`${mode} peaks where the source does, at every density`,
      worst < 0.02, worst.toFixed(4))
  }
}


// --- `stretch` is a wavetable read out of the sample -------------------------
// It is Bitwig's Cycles: the grain is one period of what `root` declares and
// its anchor snaps to that period's grid, so the seam between one grain and the
// next falls where the waveform repeats.  Then `speed` is pure time and `freq`
// is pure pitch -- it used to be neither, both modes reading at ratio*|speed|.
//
// A SAW, because a sine has nothing to smear: the test is that the harmonics
// come through in the same proportion, which a stretch that drifts off the
// period grid cannot do.
{
  const C4  = 440 * Math.pow(2, (60 - 69) / 12)
  const N   = 2 * RATE
  const saw = f => Float32Array.from({length: N},
    (_, i) => 2 * ((i * f / RATE) % 1) - 1)

  const src = saw(C4)

  const play = async values => {
    const d = await sampler(
      {mode: 'stretch', play: 'loop', gate: 1, root: 60, density: 4,
        ...values}, {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([src, src])}})

    return d.run(500, () => 0, b => d.ctx.frame = b * BLOCK)
  }

  // Inside one pass at every speed: at 2 the loop comes round at 48000, and
  // this saw is 523.25 periods long, so the turn is a quarter-period phase jump
  // in the source itself.  A window across it measures the splice, not the
  // stretch.
  const at   = (buf, f) => dftMag(buf, 8192, 32768, f, RATE)
  const want = [1, 2, 3, 4].map(k => at(src, k * C4))

  let worst = 0, at2 = 0

  for (const speed of [0.25, 0.5, 1, 2, -1]) {
    const out = await play({speed})

    for (let k = 0; k < 4; k++) {
      const db = 20 * Math.log10(at(out[0], (k + 1) * C4) / want[k] + 1e-30)

      if (worst < Math.abs(db)) {
        worst = Math.abs(db)
        at2   = speed
      }
    }
  }

  check('stretch holds the spectrum through a speed change',
    worst < 0.5, `worst ${worst.toFixed(2)}dB at speed ${at2}`)

  // A loop is the sample played again, so every pass is the first one, sample
  // for sample.  Nothing carries over a turn: a grain or frame reading on round
  // the end splices the tail onto the top, and the two ends of a sample have
  // nothing to do with each other.
  {
    const bad = []

    for (const mode of ['repitch', 'granular', 'stretch', 'spectral']) {
      // No root: at A440 a note is exactly unity (see `sampler`)
      const d = await sampler({mode, play: 'loop', gate: 1,
        density: 4, speed: 2}, {rate: RATE})

      d.comp.onEdit({data: {_window: sampleWindow([src, src])}})

      const out  = d.run(1200, () => 0, b => d.ctx.frame = b * BLOCK)[0]
      const pass = N / 2

      let worst = 0
      for (let k = 1; k < 3; k++)
        for (let i = 0; i < pass; i++)
          worst = Math.max(worst, Math.abs(out[k * pass + i] - out[i]))

      if (worst) bad.push(`${mode} off by ${worst.toExponential(2)}`)
    }

    check('...and every pass of a loop is the first one', !bad.length,
      bad.join('; '))
  }

  // ...and the other half of it: `freq` moves the pitch while `speed` holds
  let off = 0

  for (const semis of [-12, -5, 7, 12]) {
    const f   = C4 * Math.pow(2, semis / 12)
    const out = await play({speed: 0.5, freq: f})

    let best = 0, top = -1

    for (let hz = f * 0.7; hz < f * 1.4; hz += 0.5) {
      const m = at(out[0], hz)
      if (top < m) {top = m; best = hz}
    }

    off = Math.max(off, Math.abs(1200 * Math.log2(best / f)))
  }

  check('...and transposes exactly while it does', off < 15,
    `${off.toFixed(1)} cents`)

  // Freeze: the head stops and a grain mode goes on sounding.  `stretch` at
  // speed 0 IS an oscillator -- one cycle of the sample, held.
  for (const mode of ['granular', 'stretch']) {
    const d = await sampler({mode, play: 'loop', gate: 1, root: 60,
      speed: 0, start: 0.3, density: 4}, {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([src, src])}})

    const out = d.run(500, () => 0, b => d.ctx.frame = b * BLOCK)

    check(`${mode} at speed 0 is a freeze, not silence`,
      0.1 < rms(out[0], 20000, 50000), rms(out[0], 20000, 50000).toFixed(4))
  }

  // `speed` still moves the play head -- it is the pitch it no longer moves.
  //
  // This is not the spectrum test above dressed differently: that one is a
  // steady saw, and a steady saw scanned at any rate is the same steady saw,
  // so it would pass with `speed` disconnected entirely.  Once the grains read
  // at `ratio` alone there is nothing left in the OUTPUT of a periodic sample
  // that says how fast the head is going, so the head is what gets measured.
  //
  // Exactly, not approximately: the gate rises at `now` 0 so the origin is 0,
  // and `PlayHead` is closed form off it -- the head after n samples at rate r
  // is `n * r` folded into the region, and nothing here is allowed to drift.
  {
    const BLOCKS = 188
    const last   = BLOCKS * BLOCK - 1
    const fold   = e => ((e % (2 * RATE)) + 2 * RATE) % (2 * RATE)

    const headAt = async (mode, speed) => {
      const d = await sampler({mode, play: 'loop', gate: 1, root: 60,
        speed, start: 0, end: 1}, {rate: RATE})

      d.comp.onEdit({data: {_window: sampleWindow([src, src])}})
      d.run(BLOCKS, () => 0, b => d.ctx.frame = b * BLOCK)

      return d.comp.voices[0].pos
    }

    for (const mode of ['repitch', 'granular', 'stretch']) {
      let worst = 0

      for (const speed of [0.5, 1, 2])
        worst = Math.max(worst,
          Math.abs(await headAt(mode, speed) - fold(last * speed)))

      check(`${mode}: the head advances at \`speed\``, worst < 1,
        `worst ${worst.toFixed(2)} samples`)
    }

    // The two ends of it, which are the settings a stuck head would still pass
    check('...standing still at speed 0', !(await headAt('granular', 0)))

    const back = await headAt('granular', -1)

    check('...and running back from `end` at a negative one',
      Math.abs(back - fold(-last)) < 1, back.toFixed(0))
  }

  // A new note starts the cloud over.  A grain left running from the last note
  // reads on from where THAT note was for as long as its window has left, so
  // the first thing a new note played was the old one's tail -- at `grsize` 1s,
  // all of it.  Note one runs into the 900Hz half of a sample that is 200Hz for
  // its first second, is released, and note two starts at the top.
  //
  // The oracle is the same note played first, by a fresh Sampler, sample for
  // sample.  A spectrum is not one: a grain cloud's own modulation puts 900Hz
  // energy in a pure 200Hz note, and a silent note two has no 900Hz either --
  // which is how this used to pass.
  {
    const two = Float32Array.from({length: 2 * RATE}, (_, i) =>
      Math.sin(2 * Math.PI * (i < RATE ? 200 : 900) * i / RATE))

    const at  = 540
    const bad = []

    for (const grsize of [0.05, 1]) {
      const play = async gate => {
        const d = await sampler({mode: 'granular', play: 'one-shot',
          root: 60, grsize, density: 8, speed: 1}, {rate: RATE})

        d.comp.onEdit({data: {_window: sampleWindow([two, two])}})
        d.inputs.note.connected = true

        return d.run(700, () => 0, b => {
          d.ctx.frame = b * BLOCK
          d.set('gate', gate(b) ? 1 : 0)
        })[0].subarray(at * BLOCK)
      }

      // Held to block 500 -- past the 900Hz boundary at sample 48000 -- then
      // released for 40 blocks, then a fresh note
      const again = await play(b => b < 500 || at <= b)
      const first = await play(b => at <= b)

      let worst = 0
      for (let i = 0; i < first.length; i++)
        worst = Math.max(worst, Math.abs(again[i] - first[i]))

      if (worst || peak(first) < 0.5)
        bad.push(`grsize ${grsize}: off by ${worst.toFixed(3)}, ` +
          `peak ${peak(first).toFixed(3)}`)
    }

    check('a new note does not finish the last note\'s grains',
      !bad.length, bad.length ? bad.join('; ') : 'exact at 50ms and 1s')
  }

  // --- Spectral ------------------------------------------------------------
  // The phase vocoder holds pitch and rate apart the same way the grain modes
  // do, and the oracle is the same: a saw's harmonics have to come through in
  // the same proportion whatever `speed` is, and `freq` has to move them
  // without moving the rate.
  //
  // The 3rd partial is left out of the tolerance on purpose.  C4's third
  // harmonic lands on bin 33.5 at this frame size -- exactly between two bins,
  // where the vocoder's 4-neighbour peak test cannot lock to it -- so it is the
  // one that wanders.  That is what a peak-locking vocoder does, not a defect
  // here, and pretending otherwise would make this test a liar.
  {
    const C4  = 440 * Math.pow(2, (60 - 69) / 12)
    const N   = 4 * RATE
    const saw = Float32Array.from({length: N},
      (_, i) => 2 * ((i * C4 / RATE) % 1) - 1)

    const play = async values => {
      const d = await sampler({mode: 'spectral', play: 'loop',
        gate: 1, root: 60, ...values}, {rate: RATE})

      d.comp.onEdit({data: {_window: sampleWindow([saw, saw])}})

      return d.run(900, () => 0, b => d.ctx.frame = b * BLOCK)
    }

    const at   = (b, f) => dftMag(b, 40000, 32768, f, RATE)
    const ks   = [1, 2, 4, 5, 6]
    const want = ks.map(k => at(saw, k * C4))

    let worst = 0, awry = 0

    for (const speed of [0.25, 0.5, 1, 2]) {
      const out = await play({speed})

      for (let i = 0; i < ks.length; i++) {
        const db = Math.abs(20 * Math.log10(at(out[0], ks[i] * C4) / want[i]))

        if (worst < db) {worst = db; awry = speed}
      }
    }

    check('spectral holds the spectrum through a speed change',
      worst < 1.5, `worst ${worst.toFixed(2)}dB at speed ${awry}`)

    let off = 0

    for (const semis of [-12, -5, 7, 12]) {
      const f   = C4 * Math.pow(2, semis / 12)
      const out = await play({speed: 0.5, freq: f})

      let best = 0, top = -1

      for (let hz = f * 0.7; hz < f * 1.4; hz += 0.5) {
        const m = at(out[0], hz)
        if (top < m) {top = m; best = hz}
      }

      off = Math.max(off, Math.abs(1200 * Math.log2(best / f)))
    }

    check('...and transposes exactly while it does', off < 15,
      `${off.toFixed(1)} cents`)

    // A stopped head is the longest stretch there is, not a division by zero:
    // the vocoder divides the phase error by the hop it expected, so `speed` 0
    // used to put a NaN in `cumPhase` and leave it there
    const still = await play({speed: 0})

    // Formant: the envelope has to move and the pitch has to NOT.  A synthetic
    // vowel -- a pulse train at a fixed F0 through a fixed resonance -- so the
    // two have separate known truths (the oracle test/formant.js uses on
    // PSOLA, and where the two ways of misreading it are written down).
    {
      const F0   = 220
      const F1   = 900
      const vow  = vowel(4 * RATE, F0, F1, 0.985, RATE)
      const note = Math.round(69 + 12 * Math.log2(F0 / 440))

      let moved = 0, drift = 0

      for (const st of [-7, 0, 7, 12]) {
        const d = await sampler({mode: 'spectral', play: 'loop',
          gate: 1, root: note, formant: st}, {rate: RATE})

        d.comp.onEdit({data: {_window: sampleWindow([vow, vow])}})

        const out = d.run(400, () => 0, b => d.ctx.frame = b * BLOCK)
        const got = formantPeak(out[0], 20000, 16384, F0, RATE)
        const aim = F1 * Math.pow(2, st / 12)

        // Against where it should land, in semitones -- a ratio is what the
        // knob promises, so an absolute Hz tolerance would be meaningless at
        // one end of the range and useless at the other
        moved = Math.max(moved, Math.abs(12 * Math.log2(got / aim)))

        let best = 0, top = -1

        for (let f = F0 * 0.7; f < F0 * 1.4; f += 0.5) {
          const m = dftMag(out[0], 20000, 16384, f, RATE)
          if (top < m) {top = m; best = f}
        }

        drift = Math.max(drift, Math.abs(12 * Math.log2(best / F0)))
      }

      check('spectral moves the formant where it is asked to',
        moved < 1.5, `worst ${moved.toFixed(2)} semitones out`)
      check('...and leaves the pitch exactly alone',
        drift < 0.05, `worst ${drift.toFixed(3)} semitones`)

      // The other three read at a rate, so their pitch IS that rate and the
      // envelope cannot be moved out of it -- they resynthesise through PSOLA
      // instead (see formantPass).  Checked on `granular`, where the grain
      // train is not pitch synchronous and so has the least help.
      //
      // To +-7 and no further ON PURPOSE: that is the range PSOLA's own
      // formant test claims, and past it the axis loses the fundamental --
      // an octave up at exactly +12, reproduced with no Sampler in the way,
      // so it is PSOLA's and not this component's.  Feeding it a grain cloud
      // rather than a clean tone brings that on sooner, the marks having less
      // periodicity to lock to: +9 already fails here.
      // Against this component's OWN reading at 0 semitones, not against the
      // resonance: `formantPeak` reads 845Hz for a 900Hz formant, so an
      // absolute target would charge the warp for the meter's bias.  The same
      // baselining test/formant.js does.
      const vrun = async st => {
        const d = await sampler({mode: 'granular', play: 'loop',
          gate: 1, root: note, grsize: 0.05, density: 4, formant: st},
          {rate: RATE})

        d.comp.onEdit({data: {_window: sampleWindow([vow, vow])}})

        return d.run(400, () => 0, b => d.ctx.frame = b * BLOCK)[0]
      }

      // Odd harmonics against even: an octave up is what losing the odd ones
      // IS, and it is the failure PSOLA's formant axis has at the top of its
      // range.  A level test cannot see it -- on a vowel the second harmonic
      // outweighs the first to begin with.
      const odds = b => {
        const m = f => dftMag(b, 20000, 16384, f, RATE)

        return (m(F0) + m(3 * F0) + m(5 * F0)) / (m(2 * F0) + m(4 * F0))
      }

      const flat = await vrun(0)
      const base = formantPeak(flat, 20000, 16384, F0, RATE)
      const wasO = odds(flat)

      let far = 0, bend = 0

      // To +-7 and no further ON PURPOSE: that is the range PSOLA's own formant
      // test claims, and past it the axis loses the fundamental -- a clean
      // octave up at exactly +12, reproduced with no Sampler in the way, so it
      // is PSOLA's and not this component's.  Feeding it a grain cloud brings
      // that on sooner, the marks having less periodicity to lock to.
      for (const st of [-7, -4, 4, 7]) {
        const out = await vrun(st)
        const got = formantPeak(out, 20000, 16384, F0, RATE) / base

        far = Math.max(far, Math.abs(12 * Math.log2(got) - st))
        if (odds(out) < 0.3 * wasO) bend = st
      }

      check('the rate modes move it through PSOLA', far < 1.5,
        `worst ${far.toFixed(2)} semitones out`)
      check('...without losing the fundamental to an octave', !bend,
        bend ? `odd harmonics collapsed at ${bend}st` : 'holds at -7..+7')
    }

    check('...and a stopped head is a freeze, not a NaN',
      still[0].every(Number.isFinite) && 0.1 < rms(still[0], 40000, 90000),
      rms(still[0], 40000, 90000).toFixed(4))
  }

  // `pitchjit` is an interval and not a rate, so it cannot reverse a grain --
  // it used to, on 23.4% of grain-samples at speed 0.5
  {
    const d = await sampler({mode: 'granular', play: 'loop', gate: 1,
      speed: 0.5, pitchjit: 1, grsize: 0.02}, {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([src, src])}})

    const orig = d.comp.processGrains.bind(d.comp)
    let neg = 0, seen = 0

    d.comp.processGrains = (voice, ...rest) => {
      const r = orig(voice, ...rest)

      for (const g of voice.grain) if (g.active) {
        seen++
        if (g.speed < 0) neg++
      }

      return r
    }

    d.run(400, () => 0, b => d.ctx.frame = b * BLOCK)

    check('pitchjit never reverses a grain', !neg, `${neg} of ${seen}`)
  }
}


// --- Recording -------------------------------------------------------------
// A take with nowhere to flush to still records into its own window, and the
// window is bounded by the flush lag rather than by the take
{
  const d = await sampler({rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const blocks = 40
  const out = d.run(blocks, (ch, s, b) => (ch ? -1 : 1) * (b * BLOCK + s) / 8192)

  check('recording made a take window', !!d.comp.win && !d.comp.win.held)
  check('...as long as what was recorded',
    d.comp.win.length == blocks * BLOCK, `${d.comp.win.length}`)
  check('...and 4MB, whatever the take', d.comp.win.data.byteLength == 4 << 20,
    mib(d.comp.win.data.byteLength))

  // What was recorded is what was on the input
  let worst = 0
  for (let i = 0; i < blocks * BLOCK; i++) {
    const dd = Math.abs(d.comp.win.at(0, i) - i / 8192)
    if (worst < dd) worst = dd
  }

  check('the take holds the input', worst < 1e-6, worst.toExponential(2))
  check('the take is not flushed with nowhere to flush', !d.comp.flushed)
}


// --- `dub` records over what is held ---------------------------------------
// REC appends to the loaded sample; REC with DUB down starts at the TOP of it
// and adds.  What it adds is the component's own held audio: the take window is
// fresh and `claim` zeroes each page as the head crosses it, so reading the
// window back at the record head -- which is what it used to do -- was zero on
// every path, and DUB could never add to anything.
{
  const N = 4000
  const l = tone(N)
  const r = tone(N, 0.0071)
  const IN = 0.25
  const RUN = 8 * BLOCK

  const take = async dub => {
    const d = await sampler({rec: 1, dub, speed: 1, start: 0, end: 1,
      mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

    d.comp.onEdit({data: {_window: sampleWindow([l, r])}, state: {waveform: {_index: 1},
      position: {_index: 2}}})

    d.run(RUN / BLOCK, () => IN)
    return d.comp
  }

  const over = await take(1)
  const app  = await take(0)

  check('a dub starts the take at the top', over.recHead == RUN,
    `${over.recHead}`)
  check('...and an append after what is loaded', app.recHead == N + RUN,
    `${app.recHead}`)

  // The length is the sample's until the dub runs past it, and the DESC carries
  // it: that is what the other side primes the store from (samplePages.openTake)
  check('...leaving the length alone', over.win.length == N && app.win.length ==
    N + RUN, `${over.win.length} vs ${app.win.length}`)
  check('...and the desc says what is already on disk',
    over.win.desc.length == N && app.win.desc.length == N,
    `${over.win.desc.length} ${app.win.desc.length}`)

  let worst = 0, plain = 0
  for (let i = 0; i < RUN; i++) {
    worst = Math.max(worst, Math.abs(over.win.at(0, i) - (IN + l[i])),
      Math.abs(over.win.at(1, i) - (IN + r[i])))
    plain = Math.max(plain, Math.abs(app.win.at(0, N + i) - IN))
  }

  check('the dub is the input PLUS what was held', worst < 1e-6,
    worst.toExponential(2))
  check('...where an append is the input alone', plain < 1e-6,
    plain.toExponential(2))
}


// --- The envelope ----------------------------------------------------------
// A take has no buffer to rescan, so the envelope is accumulated with a
// doubling bucket.  What matters is that it always spans the buffer: the plot
// draws it across its whole width and the position markers are fractions of
// the same length.
{
  const N = 100000
  const l = tone(N)
  const d = await sampler({}, {rate: RATE})
  const sent = []
  const cfg  = {data: {_window: sampleWindow([l, l])},
    state: {waveform: {_index: 1}, position: {_index: 2}}}

  d.ctx.update = (idx, buf) => sent.push([idx, buf.byteLength])
  d.comp.onEdit(cfg)
  d.comp.update(cfg, d.ctx)

  const res  = d.comp.vizRes
  const used = d.comp.env.subarray(0, res).filter(v => v).length

  check('the envelope was sent', sent.length && sent[0][1] == res * 2 * 4,
    `${sent[0]?.[1]} bytes`)
  check('...and covers every column', 0.9 * res < used, `${used}/${res}`)

  // The peak is in it: a plot that flattens the loudest part is a peak you
  // cannot click on
  let top = 0
  for (let i = 0; i < res; i++) top = Math.max(top, Math.abs(d.comp.viz[i]))

  let real = 0
  for (let i = 0; i < N; i++) real = Math.max(real, Math.abs(l[i]))

  check('...and holds the true peak', Math.abs(top - real) < 0.02,
    `${top.toFixed(3)} vs ${real.toFixed(3)}`)

  // Doubling: a buffer sixteen times longer still comes out in 1024 columns.
  // Loaded the way one is loaded, since what the plot draws is what the
  // component PLAYS and that is read through its source (see Sampler.envDraw)
  const long = tone(res * 40)
  d.comp.onEdit({data: {_window: sampleWindow([long, long])}})

  check('a long buffer folds into the same columns',
    d.comp.envUsed <= res && res / 2 <= d.comp.envUsed,
    `${d.comp.envUsed} columns, bucket ${d.comp.envBucket}`)
}


// A flush that never happens used to end the take and, because `rec` was still
// high, start another one on the next block: eleven seconds gone, and the only
// clue two warnings, the second of them wrong.  Writing pauses instead.
{
  const d = await sampler({rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const warns = [], takes = []
  d.ctx.warn = m => warns.push(m)
  d.ctx.take = (cid, msg) => takes.push(Object.keys(msg)[0])

  // Past the window's capacity with nowhere to flush to, so it cannot drain
  const blocks = 4200
  d.run(blocks, (ch, s, b) => Math.sin((b * BLOCK + s) / 50))

  const win = d.comp.win

  check('a stalled flush stops at the window, not at zero',
    d.comp.recHead == win.capacity, `${d.comp.recHead} of ${win.capacity}`)
  check('...with the take still open', d.comp.recording && d.comp.stalled)
  check('...announced once, not once per stall', takes.length == 1,
    takes.join(','))
  check('...and said so once', warns.length == 1, warns.join(' | '))

  let bad = 0
  for (let i = 0; i < win.length; i++)
    if (1e-6 < Math.abs(win.at(0, i) - Math.sin(i / 50))) bad++

  check('...and what it did record is still there', !bad && win.length == win.capacity,
    `${win.length} samples, ${bad} wrong`)

  // Letting go closes it, once
  d.set('rec', 0)
  d.run(4, () => 0)

  check('letting go closes the take', !d.comp.recording && !d.comp.ending)
  check('...exactly once', takes.join(',') == 'open,done', takes.join(','))
}


// The end marker is what finishes the store (see SampleFeed.drain), so a ring
// with no room for it at the moment `rec` falls has to be come back to -- it
// used to be dropped, and the take never finished.
{
  const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))

  const d = await sampler({rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const takes = []
  d.ctx.take = (cid, msg) => takes.push(Object.keys(msg)[0])

  d.run(2, () => 0.5)
  d.comp.setTake({ring: RingBuffer.allocate(1 << 15, Float32Array), run: 1,
    from: 0})
  d.run(20, (ch, s, b) => Math.sin((b * BLOCK + s) / 50))

  const take = d.comp.take
  const len  = take.block.length

  while (len <= take.ring.space()) take.ring.push(take.block, len)

  d.set('rec', 0)
  d.run(1, () => 0)

  check('a full ring does not end the take', d.comp.recording && d.comp.ending)
  check('...and nothing is announced yet', takes.join(',') == 'open',
    takes.join(','))

  // The writer catches up
  take.ring.pop(new Float32Array(len), len)
  take.ring.pop(new Float32Array(len), len)
  d.run(1, () => 0)

  check('...and the next block finishes it',
    !d.comp.recording && takes.join(',') == 'open,done', takes.join(','))

  const out = new Float32Array(len)
  let marker = false
  while (len <= take.ring.fill()) {
    take.ring.pop(out, len)
    if (out[3]) marker = true
  }

  check('...with the end marker down the ring', marker)
}



// --- A note with no pitch, and a document edited in place --------------------
// Both from a sequence clip driving a Sampler (Joseph, 2026-10-06): its events
// carry no pitch, and the knob a lane at rest fell back to put every hit nine
// semitones up; and a trim made in the sample editor was drawn on the face and
// never heard, the worker taking an edit with the same audio as no edit at all.
{
  const N   = 6000
  const src = tone(N)
  const win = sampleWindow([src, src])
  const d   = await driver('Sampler', {mode: 'repitch', play: 'trigger',
    speed: 1, start: 0, end: 1}, {rate: RATE})

  d.inputs.note.connected = true
  d.comp.onEdit({data: {_window: win}})

  // A gate and nothing on the freq lane, at the default root
  const play = () => {
    const out = []
    for (let b = 0; b < Math.ceil(N / BLOCK) + 4; b++) {
      for (let s = 0; s < BLOCK; s++) {
        d.inputs.note[0][GATE][s] = 0 < b * BLOCK + s ? 1 : 0
        d.inputs.note[0][FREQ][s] = 0
      }
      d.ctx.frame = b * BLOCK
      d.comp.process(d.inputs, d.outputs, d.ctx)
      out.push(...d.outputs.audio[0][0])
    }
    return out
  }

  const out = play()
  let worst = 0
  for (let i = 2; i < N - 3; i++)            // the gate rises on sample 1
    worst = Math.max(worst, Math.abs(out[i + 1] - src[i]))
  check('a note with no pitch plays the sample at its root', worst < 1e-6,
    worst.toExponential(2))

  // ...and the same audio, its document trimmed to half of it
  d.comp.onEdit({data: {_window: win, slip: 0, seq: 2,
    regions: [{id: 1, at: 0, from: 0, to: N / 2 / RATE}]}})
  const cut  = play()
  const last = cut.reduce((a, v, i) => 1e-6 < Math.abs(v) ? i : a, -1)

  check('a document edited over the same audio is what plays',
    d.comp.src.length == N / 2 && last <= N / 2 + 1, `${last}`)
}



// --- Banks: a sample each, and `bank` picking one per note -------------------
// Each bank is decoded on its own (`_banks`).  Unwired, the bank on show plays;
// wired, a note takes the bank `bank` says as it starts and keeps it however
// the input moves under it -- the next note takes the new one.
{
  const dc = v => new Float32Array(RATE).fill(v)
  const d  = await sampler({play: 'trigger', mode: 'repitch', gate: 1},
    {rate: RATE})
  let b0 = 0
  const run = n => {
    const out = d.run(n, () => 0, b => d.ctx.frame = (b0 + b) * BLOCK)
    b0 += n
    return out[0].at(-1)
  }

  d.comp.onEdit({data: {banks: [{src: 'a'}, {src: 'b'}], bank: 1,
    _banks: [{_window: sampleWindow([dc(0.25), dc(0.25)])},
      {_window: sampleWindow([dc(0.75), dc(0.75)])}]}})

  const shown = run(4)
  check('unwired, the bank on show plays', shown == 0.75, `${shown}`)

  d.inputs.bank.connected = true
  d.set('bank', 0.1)
  const held = run(4)
  check('a note keeps its bank when `bank` moves under it', held == 0.75,
    `${held}`)

  d.set('gate', 0)
  run(1)
  d.set('gate', 1)
  const next = run(4)
  check('...and the next note takes the new one', next == 0.25, `${next}`)
}


done('sampler')
