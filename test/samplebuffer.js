// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The edit document: every op has to land where it was aimed, and undo has to
// put back exactly what was there -- sample for sample, not close.  A wave
// editor whose undo is approximate is one you cannot trust a stretch to.
//
// The traps this pins down:
//   - a splice that changes the length must move everything after it, and its
//     inverse must restore the length too
//   - ops applied together undo together, and in the reverse order, or a trim
//     puts its head back before its tail and lands the wrong samples
//   - gain undoes by arithmetic rather than by a stored copy, so it is the one
//     op that can drift; it must still come back inside float error
//
//   node test/wavedoc.js    (regenerate test/.work first: test/build.sh)
//
// From the built tree, not src: the root-key estimate reaches pYIN, which
// reaches the FFT's wasm through an import only Vite resolves.
import {installGlobals} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: SampleBuffer} = await import('./.work/algo/SampleBuffer.js')
const ops = await import('./.work/algo/sampleEdit.js')

const RATE = 48000

// A ramp per channel, so any sample says where it came from
const make = (n = 1000, chs = 2) => new SampleBuffer(
  Array.from({length: chs}, (_, c) =>
    Float32Array.from({length: n}, (_, i) => (i + 1) / n + c * 10)), RATE)

const same = (a, b) => a.length == b.length && a.every((v, i) => v === b[i])

// A stored sample is float32 and the ramp it came from is a double, so where a
// sample LANDED is asked within float error.  Whether undo put it back is not:
// `same` compares what is stored against what was stored, and wants it exact.
const is = (v, x) => Math.abs(v - x) < 1e-6

const snapshot = doc => doc.chans.map(ch => ch.slice())

const restored = (doc, was) =>
  doc.channels == was.length && doc.chans.every((ch, i) => same(ch, was[i]))

// Every op, applied then undone, has to leave the buffer where it started
const roundTrip = (name, doc, list, after) => {
  const was = snapshot(doc)
  const len = doc.length

  doc.do(list, name)
  const changed = !restored(doc, was)
  const post    = after ? after(doc) : true

  doc.undo()
  check(`${name} undoes to the sample`,
    changed && post && restored(doc, was),
    `${len} -> ${doc.length}`)

  // ...and redo has to be the same edit again
  doc.redo()
  const again = post && !restored(doc, was)
  doc.undo()

  check(`...and redoes to the same thing`, again && restored(doc, was))
}


// --- Splice ----------------------------------------------------------------
let doc = make()

roundTrip('delete', doc, ops.deleteOp(100, 50),
  d => d.length == 950 && is(d.data(0)[100], 151 / 1000))

roundTrip('insert', doc, ops.insertOp(200, [new Float32Array([9, 9, 9]),
  new Float32Array([8, 8, 8])]),
d => d.length == 1003 && d.data(0)[200] == 9 && d.data(1)[202] == 8 &&
  is(d.data(0)[203], 201 / 1000))

roundTrip('silence', doc, ops.silenceOp(doc, 10, 5),
  d => d.length == 1000 && !d.data(0)[12] && is(d.data(0)[15], 16 / 1000))

roundTrip('reverse', doc, ops.reverseOp(doc, 0, 10),
  d => is(d.data(0)[0], 10 / 1000) && is(d.data(0)[9], 1 / 1000))


// A phase flip is its own inverse, so it stores a number rather than a copy of
// what it turned over -- the same trick gain uses
roundTrip('invert', doc, ops.invertOp(100, 50),
  d => is(d.data(0)[100], -101 / 1000) && is(d.data(0)[99], 100 / 1000) &&
    is(d.data(0)[150], 151 / 1000))


// A fade out ends at zero and leaves the sample past it alone
roundTrip('fade', doc, ops.fadeOp(doc, 500, 100, 'out'),
  d => !d.data(0)[599] && is(d.data(0)[600], 601 / 1000) &&
    is(d.data(0)[500], 501 / 1000))


// --- Several ops as one edit -----------------------------------------------
roundTrip('trim', doc, ops.trimOps(doc, 300, 100),
  d => d.length == 100 && is(d.data(0)[0], 301 / 1000) &&
    is(d.data(0)[99], 400 / 1000))

// Moving right: the hole closes before the audio lands, so the block ends up
// ending where it was asked to
roundTrip('move', doc, ops.moveOps(doc, 0, 10, 500),
  d => d.length == 1000 && is(d.data(0)[0], 11 / 1000) &&
    is(d.data(0)[490], 1 / 1000) && is(d.data(0)[499], 10 / 1000))

roundTrip('move back', doc, ops.moveOps(doc, 900, 10, 0),
  d => d.length == 1000 && is(d.data(0)[0], 901 / 1000) &&
    is(d.data(0)[10], 1 / 1000))


// --- Gain -------------------------------------------------------------------
const before = snapshot(doc)
doc.do(ops.gainOp(0, doc.length, -6), 'gain')

check('gain scales the range', Math.abs(doc.data(0)[999] / before[0][999] -
  Math.pow(10, -6 / 20)) < 1e-6, `${doc.data(0)[999]}`)

doc.undo()
let drift = 0
for (let i = 0; i < doc.length; i++)
  drift = Math.max(drift, Math.abs(doc.data(0)[i] - before[0][i]))

check('...and undoes by arithmetic, inside float error', drift < 1e-6,
  `${drift.toExponential(2)}`)

// Only the range asked for
doc.do(ops.gainOp(10, 5, -20), 'gain part')
check('...over the range asked for and no further',
  doc.data(0)[9] == before[0][9] && doc.data(0)[15] == before[0][15] &&
  Math.abs(doc.data(0)[12] - before[0][12] * 0.1) < 1e-6)
doc.undo()


// --- Normalize --------------------------------------------------------------
const quiet = new SampleBuffer([Float32Array.from({length: 100},
  (_, i) => 0.25 * Math.sin(i))], RATE)
const peak0 = ops.peakRMS(quiet).peak

quiet.do(ops.normalizeOp(quiet, 0, quiet.length, -0.3), 'normalize')
const peak1 = ops.peakRMS(quiet).peak

check('normalize brings the peak to where it was asked',
  Math.abs(ops.dbOf(peak1) + 0.3) < 0.01,
  `${ops.dbOf(peak0).toFixed(2)} -> ${ops.dbOf(peak1).toFixed(2)} dB`)

check('...and silence is left alone, not divided by nothing',
  ops.normalizeOp(SampleBuffer.empty(1, RATE, 100), 0, 100) === null)


// --- Resample ---------------------------------------------------------------
// A sine resampled to half length is the same sine an octave up, so what comes
// back has to still be a sine -- a resampler reading off the end of its buffer
// puts a click in the last few samples and this is what catches it
const HZ  = 400
const N   = 4800
const tone = new SampleBuffer([Float32Array.from({length: N},
  (_, i) => Math.sin(2 * Math.PI * HZ * i / RATE))], RATE)

tone.do(ops.resampleOp(tone, 0, N, 0.5), 'resample')
check('resample halves the length', tone.length == N / 2, `${tone.length}`)

// Every sample against the sine it should now be, ends included
let worst = 0
for (let i = 0; i < tone.length; i++)
  worst = Math.max(worst,
    Math.abs(tone.data(0)[i] - Math.sin(2 * Math.PI * HZ * 2 * i / RATE)))

check('...and what comes out is the same tone an octave up', worst < 0.02,
  `worst ${worst.toFixed(4)}`)

tone.undo()
check('...undoing to the original length and samples',
  tone.length == N && Math.abs(tone.data(0)[N - 1] -
    Math.sin(2 * Math.PI * HZ * (N - 1) / RATE)) < 1e-7)


// --- Root key ---------------------------------------------------------------
// A2 is 110Hz.  Harmonics, because a pure sine is the one thing every pitch
// detector gets right and says nothing about whether this one works.
const A2 = 110
const rich = new SampleBuffer([Float32Array.from({length: RATE},
  (_, i) => 0.5 * Math.sin(2 * Math.PI * A2 * i / RATE) +
    0.3 * Math.sin(4 * Math.PI * A2 * i / RATE) +
    0.2 * Math.sin(6 * Math.PI * A2 * i / RATE))], RATE)

const root = ops.rootKey(rich)
check('the root key of a 110Hz tone is A2', root?.note == 45,
  `${root?.note} ${root && 0 <= root.cents ? '+' : ''}${root?.cents}c ` +
  `from ${root?.frames}/${root?.of} frames`)

check('...and nothing is heard in silence',
  ops.rootKey(SampleBuffer.empty(1, RATE, RATE)) == null)

check('...or in a clip too short to hold a frame',
  ops.rootKey(SampleBuffer.empty(1, RATE, 64)) == null)

// ...and to the cent, low and high.  The difference function was a circular
// autocorrelation, which wraps: a pure 110Hz sine was not found at all and a
// 220Hz one read 19 cents sharp.  Scored by depth, every multiple of the period
// was as likely as the period, and a bright 880Hz tone read an octave down
// (Joseph, 2026-09-24).
const keyed = (f, harm) => new SampleBuffer([Float32Array.from(
  {length: RATE}, (_, i) => {
    let v = 0
    for (let k = 1; k <= harm; k++) v += Math.sin(2 * Math.PI * k * f * i / RATE) / k
    return 0.3 * v
  })], RATE)
const off = (f, harm) => {
  const r = ops.rootKey(keyed(f, harm))
  return r ? Math.abs(r.note + r.cents / 100 - (69 + 12 * Math.log2(f / 440)))
    : Infinity
}

const sines = [50, 82.4, 110, 146.8, 220, 440, 880, 1200]
const sineOff = Math.max(...sines.map(f => off(f, 1)))
check('a sine is found from 50Hz to 1.2kHz, to the cent', sineOff <= 0.01,
  `worst ${(sineOff * 100).toFixed(1)}c`)
check('...and a bright 880Hz tone is not read an octave down',
  off(880, 20) <= 0.01, `${(off(880, 20) * 100).toFixed(1)}c`)


// --- Stretch and pitch ------------------------------------------------------
// A phase vocoder is not transparent and is not meant to be, so what is asked
// of it is what it claims: the length it says, the pitch it was given, and no
// spike where the overlap-add is still filling up.
const dur  = 24000
const sine = f => Float32Array.from({length: dur},
  (_, i) => 0.5 * Math.sin(2 * Math.PI * f * i / RATE))

// The strongest bin, which is the pitch it came out at
const peakHz = (data, rate) => {
  let best = 0, bestHz = 0

  for (let hz = 80; hz < 2000; hz += 0.5) {
    let re = 0, im = 0
    for (let i = 0; i < data.length; i++) {
      const t = 2 * Math.PI * hz * i / rate
      re += data[i] * Math.cos(t)
      im += data[i] * Math.sin(t)
    }
    const mag = re * re + im * im
    if (best < mag) {
      best   = mag
      bestHz = hz
    }
  }

  return bestHz
}

// Both vocoders, at the ratio that hides nothing: a phase gradient integrated
// with the wrong sign cancels for a steady tone and drags every partial onto
// its nearest bin centre, which at 2048/48k puts 440Hz out at 445.3 (bin 19).
// It is a constant error, so it does not show up as drift or as noise -- only
// as the wrong note (see algo/PhaseVocoderDR.js).
for (const vc of ['ipl', 'pvdr']) {
  const src = new SampleBuffer([sine(440)], RATE)
  src.do(ops.stretchOp(src, 0, dur, 1.5, {vocoder: vc}), 'stretch')

  const mid = src.data(0).subarray(src.length >> 2, (src.length >> 2) + 8192)
  check(`the ${vc} vocoder holds the pitch it was given`,
    Math.abs(peakHz(mid, RATE) - 440) < 1, `${peakHz(mid, RATE).toFixed(1)}Hz`)
}

for (const ratio of [2, 0.5, 1.37]) {
  const src  = new SampleBuffer([sine(440)], RATE)
  const want = Math.round(dur * ratio)

  src.do(ops.stretchOp(src, 0, dur, ratio), 'stretch')

  check(`stretch by ${ratio} gives the length it says`, src.length == want,
    `${src.length} vs ${want}`)

  let loudest = 0
  for (let i = 0; i < src.length; i++)
    loudest = Math.max(loudest, Math.abs(src.data(0)[i]))

  check(`...with no overlap-add spike at either end`, loudest < 0.75,
    `peak ${loudest.toFixed(3)}`)

  // Away from the ends, where the window sum is up to strength
  const mid = src.data(0).subarray(src.length >> 2, (src.length >> 2) + 4096)
  check(`...and 440Hz is still 440Hz`,
    Math.abs(peakHz(mid, RATE) - 440) < 4, `${peakHz(mid, RATE).toFixed(1)}Hz`)

  src.undo()
  check(`...undoing to the length it started at`, src.length == dur)
}

for (const semis of [12, -5]) {
  const src = new SampleBuffer([sine(440)], RATE)
  src.do(ops.pitchOp(src, 0, dur, semis), 'pitch')

  check(`a shift of ${semis} semitones keeps the length`, src.length == dur,
    `${src.length}`)

  const mid  = src.data(0).subarray(dur >> 2, (dur >> 2) + 4096)
  const want = 440 * Math.pow(2, semis / 12)
  check(`...and lands on the note asked for`,
    Math.abs(peakHz(mid, RATE) - want) < want * 0.01,
    `${peakHz(mid, RATE).toFixed(1)} vs ${want.toFixed(1)}Hz`)
}


// --- Replaying a stored edit list -------------------------------------------
// The whole point of storing descriptions: the list is JSON, it survives a
// round trip through one, and replaying it on the base gives back exactly what
// the editor produced.  If these two ever disagree, a project reopens sounding
// different from when it was saved.
const base = () => new SampleBuffer([Float32Array.from({length: 2000},
  (_, i) => Math.sin(i * 0.01))], RATE)

const EDITS = [
  {op: 'gain', at: 0, len: 2000, db: -6},
  {op: 'fade', at: 0, len: 200, dir: 'in'},
  {op: 'silence', at: 900, len: 100},
  {op: 'reverse', at: 1200, len: 300},
  {op: 'delete', at: 1800, len: 200},
]

// Done by hand, as the editor does it
const byHand = base()
for (const e of EDITS) byHand.do(ops.compile(byHand, e), e.op)

// ...and arrived at from the base by replay, through JSON on the way
const replayed = ops.replay(base(), JSON.parse(JSON.stringify(EDITS)))

let apart = byHand.length != replayed.length
for (let i = 0; i < byHand.length && !apart; i++)
  apart = byHand.data(0)[i] !== replayed.data(0)[i]

check('a stored edit list replays to the same samples', !apart,
  `${byHand.length} vs ${replayed.length}`)

check('...having actually changed something',
  replayed.length == 1800 && !replayed.data(0)[950])

check('...and leaves no undo entries behind it', !replayed.canUndo)

let threw = false
try {ops.replay(base(), [{op: 'paste'}])} catch (e) {threw = true}
check('...while an edit it cannot recompute is refused, not ignored', threw)


// --- The stack --------------------------------------------------------------
doc = make(100)
check('a fresh document is clean', !doc.dirty && !doc.canUndo && !doc.canRedo)

doc.do(ops.deleteOp(0, 10), 'delete')
check('...and an edit makes it dirty', doc.dirty && doc.canUndo)

doc.markSaved()
check('...until it is saved', !doc.dirty)

doc.undo()
check('...and undoing back past the save is dirty again',
  doc.dirty && doc.canRedo && !doc.canUndo)

doc.do(ops.deleteOp(0, 5), 'delete again')
check('...a new edit drops the redo', !doc.canRedo)

done('samplebuffer')
