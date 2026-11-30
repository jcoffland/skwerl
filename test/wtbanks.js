// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A Wavetable's banks: a table per bank, the one each voice plays picked by the
// `bank` input, a switch under a sounding note crossfaded and one at a note's
// start cut straight to (see src/audio/Wavetable.js).
//
//   node test/wtbanks.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: Wavetable} = await import(join(WORK, 'audio/Wavetable.js'))
const {default: WaveTable, wavePos, posBank, posIndex} =
  await import(join(WORK, 'algo/WaveTable.js'))
const {docSamples} = await import(join(WORK, 'engine/wtWave.js'))
const {RAW_SIZE}   = await import(join(WORK, 'engine/frameDoc.js'))
const {bankOf}     = await import(join(WORK, 'algo/util.js'))

const RATE  = 48000
const BLOCK = 128
const HZ    = 110

// Two tables that are each other upside down: a switch from one to the other
// in one sample is a step of up to 2, where the wave itself moves by
// 2 pi HZ / RATE a sample at most
const eq    = src => ({kind: 'equation', src})
const table = src => {
  const t = new WaveTable(docSamples({frames: [eq(src)]}, RAW_SIZE), RAW_SIZE)
  return {_levels: t.levels, _size: t.size}
}
const A = table('sin(tau*(x+1)/2)')
const B = table('-sin(tau*(x+1)/2)')


// One voice, every input at its default, and the ones a test drives
function osc(banks, wired) {
  const ctx = {voices: [{active: true}], rate: RATE}
  const wt  = new Wavetable(ctx)
  wt.onEdit({data: {banks: banks.map(() => ({src: null})), bank: 0,
    _banks: banks}})

  const inputs = {}
  for (const [k, spec] of Object.entries(Wavetable.config.inputs))
    inputs[k] = spec.type == 'audio'
      ? [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
      : spec.type == 'signal' ? [new Float32Array(BLOCK).fill(spec.default ?? 0)]
      : spec.type == 'enum' || spec.choices ? spec.default
      : [spec.default ?? 0]

  inputs.unison[0] = 0
  inputs.bank.connected = wired
  const outputs = {signal: [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]}

  return {ctx, wt, inputs, outputs, n: 0}
}


// `blocks` blocks of a ramp at HZ; `bank(b)` and `gate(b, s)` drive those
// inputs per block and sample.  Channel 0, as one array.
function run(o, blocks, {bank = () => 0, gate = () => 1} = {}) {
  const out = new Float32Array(blocks * BLOCK)

  for (let b = 0; b < blocks; b++) {
    o.inputs.bank[0].fill(bank(b))

    for (let s = 0; s < BLOCK; s++, o.n++) {
      const p = (o.n * HZ / RATE) % 1
      o.inputs.phase[0][0][s] = o.inputs.phase[0][1][s] = p
      o.inputs.gate[0][s] = gate(b, s)
    }

    o.wt.process(o.inputs, o.outputs, o.ctx)
    out.set(o.outputs.signal[0][0], b * BLOCK)
  }

  return out
}

const dB = (a, b, from = 0, to = a.length) => {
  let err = 0, peak = 0
  for (let i = from; i < to; i++) {
    err  = Math.max(err, Math.abs(a[i] - b[i]))
    peak = Math.max(peak, Math.abs(b[i]))
  }
  return peak ? 20 * Math.log10(err / peak) : -Infinity
}
const say  = d => d == -Infinity ? 'identical' : `${d.toFixed(1)} dB`

// The largest sample-to-sample move over [from, to)
const step = (x, from, to) => {
  let m = 0
  for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]))
  return m
}


console.log('the mapping')
{
  check('[0, 1] in equal shares, the last reaching 1',
    [0, 0.24, 0.25, 0.5, 0.74, 0.75, 1].map(v => bankOf(v, 4)).join() ==
    '0,0,1,2,2,3,3')
  check('...and outside it the nearest end', bankOf(-1, 4) == 0 &&
    bankOf(2, 4) == 3 && bankOf(NaN, 4) == 0)

  // A voice's position as its state carries it: the bank and the index in one
  const ps = [[0, 0], [0, 1], [3, 0.25], [15, 1], [-1, 0], [-1, 0.5], [-1, 1]]
  check('a voice`s bank and index survive the one number, -1 for on show',
    ps.every(([b, i]) => posBank(wavePos(b, i)) == b &&
      posIndex(wavePos(b, i)) == i))
}


console.log('\nwhich bank plays')
{
  const N    = 30
  const refA = run(osc([A], false), N)
  const refB = run(osc([B], false), N)

  check('the reference plays', 0.5 < Math.max(...refA))

  const d0 = dB(run(osc([A, B], true), N, {bank: () => 0.25}), refA)
  const d1 = dB(run(osc([A, B], true), N, {bank: () => 0.75}), refB)
  check('a wired bank plays its share`s table', d0 < -100 && d1 < -100,
    `${say(d0)}, ${say(d1)}`)

  const on = osc([A, B], false)
  on.wt.onEdit({data: {banks: [{}, {}], bank: 1, _banks: [A, B]}})
  const d2 = dB(run(on, N), refB)
  check('...and unwired, the bank on show', d2 < -100, say(d2))

  // An audition is heard on the bank on show and nowhere else: B over the
  // first of two banks of A
  const au = v => {
    const o = osc([A, A], true)
    o.wt.onEdit({data: {banks: [{}, {}], bank: 0, _banks: [A, A], ...B}})
    return run(o, N, {bank: () => v})
  }
  const d3 = dB(au(0), refB)
  const d4 = dB(au(0.75), refA)
  check('an audition replaces the bank on show', d3 < -100, say(d3))
  check('...and leaves the others as they are', d4 < -100, say(d4))
}


console.log('\na switch under a note')
{
  const N    = 40
  const AT   = 20                               // the block it switches in
  const FADE = Math.ceil(0.01 * RATE / BLOCK)   // blocks the fade takes
  const refA = run(osc([A], false), N)
  const refB = run(osc([B], false), N)
  const got  = run(osc([A, B], true), N, {bank: b => AT <= b ? 0.75 : 0.25})

  const from = AT * BLOCK, to = (AT + FADE) * BLOCK
  check('...plays the old table up to it', dB(got, refA, 0, from) < -100)
  check('...and the new one once the fade is done',
    dB(got, refB, to) < -100, say(dB(got, refB, to)))

  // A step from one table to its inverse is up to 2; a 10ms fade moves no
  // further a sample than the waves themselves do, give or take the ramp
  const worst = Math.max(step(refA, from - BLOCK, to), step(refB, from - BLOCK, to))
  const moved = step(got, from - BLOCK, to)
  check('...crossfaded, not stepped', moved < 1.5 * worst,
    `${moved.toFixed(4)} a sample against the waves' ${worst.toFixed(4)}`)
  check('...and in between, neither', -20 < dB(got, refB, from, to) &&
    -20 < dB(got, refA, from, to))
}


console.log('\na switch at a note`s start')
{
  // A gap, then a note on bank B from its first sample: the onset is a step
  // anyway, so the table is cut to rather than faded into from the last note's
  const N    = 40
  const AT   = 20
  const gate = (b, s) => b < AT - 4 || AT <= b ? 1 : 0
  const refB = run(osc([B], false), N, {gate})
  const got  = run(osc([A, B], true), N,
    {gate, bank: b => AT <= b ? 0.75 : 0.25})

  const d = dB(got, refB, AT * BLOCK)
  check('the new note is the new table from its onset', d < -100, say(d))
}


done('wtbanks')
