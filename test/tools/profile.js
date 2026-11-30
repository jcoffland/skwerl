// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Per-component CPU measurement: that a clock far coarser than the things it
// times still attributes cost to the right step, and in the right proportion.
//
//   node test/tools/profile.js
//
// Run test/build.sh first.  The clock the audio thread can read (see
// engine/ProfileClock.js) only moves every ~60us, while a component costs tens
// of microseconds -- so a single block measures almost nothing.  What makes the
// number mean anything is that the error is unbiased: the number of clock ticks
// crossed while a step runs has expectation equal to its true duration, at any
// duration, so a few hundred blocks average it out.
//
// That is the property under test, and it is tested against a real clock worker
// with calibrated busy loops rather than a model of one -- a simulated clock
// would prove only that the arithmetic is self-consistent.
import {join} from 'path'
import {pathToFileURL} from 'url'
import {Worker} from 'worker_threads'
import {installGlobals, WORK} from '../lib/harness.js'

await installGlobals()

const {default: BufferEngine} = await import(join(WORK, 'engine/BufferEngine.js'))
const {CLOCK, GATE, RES, WORDS} =
  await import(join(WORK, 'engine/ProfileClock.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE    = 48000
const BLOCK   = 128
const BLOCK_US = BLOCK / RATE * 1e6
const BLOCKS  = 800

// What each fake component costs, in microseconds.  A free one is in there
// because a step that does nothing must not collect other steps' time.
const COSTS = [0, 40, 120, 400]

// What App.vue treats as a component that really spikes rather than one the OS
// happened to land on
const SPIKE_RATE = 0.05


// Busy for a set number of microseconds.  performance.now() steps in a few
// microseconds here, which is finer than anything being asked for.
const spin = us => {
  const end = performance.now() + us / 1000
  while (performance.now() < end);
}


// The real clock, in a real worker
const sab   = new SharedArrayBuffer(WORDS * 4)
const clock = new Int32Array(sab)
const src   = `
  import {runClock} from ${JSON.stringify(pathToFileURL(
    join(WORK, 'engine/ProfileClock.js')).href)}
  import {workerData} from 'node:worker_threads'
  runClock(workerData)
`

const worker = new Worker(
  new URL('data:text/javascript,' + encodeURIComponent(src)), {workerData: sab})

// It measures itself before it starts publishing
while (!Atomics.load(clock, RES)) await new Promise(r => setTimeout(r, 5))

const res = Atomics.load(clock, RES) / 1000
console.log(`clock resolution ${res.toFixed(1)}us, block ${BLOCK_US.toFixed(0)}us\n`)


const ctx = {rate: RATE, clock}
const run = (engine, blocks, costs) => {
  for (let b = 0; b < blocks; b++) {
    const until = performance.now() + BLOCK_US / 1000
    engine.plan = costs.map(us => () => spin(us))
    engine.process(null, null, ctx)
    // Paced like the audio callback: the clock's own liveness is judged against
    // real time passing, so blocks run back to back would read as starved.
    while (performance.now() < until);
  }
}


console.log('attribution')
const engine = new BufferEngine(ctx)
engine.plan  = COSTS.map(us => () => spin(us))
run(engine, BLOCKS, COSTS)

const report = engine.profile()
check('reported', !!report, report ? '' : '(clock read as starved)')

if (report) {
  const f32    = new Float32Array(report.buffer)
  const n      = COSTS.length
  const means  = [...f32.subarray(0, n)]
  const spikes = [...f32.subarray(n, 2 * n)]

  console.log(`  costs  ${COSTS.map(c => String(c).padStart(7)).join('')}`)
  console.log(`  means  ${means.map(m => m.toFixed(0).padStart(7)).join('')}`)
  console.log(`  spikes ${spikes.map(s =>
    `${(100 * s).toFixed(1)}%`.padStart(7)).join('')}\n`)

  for (let i = 0; i < n; i++) {
    // Generous: the point is that it lands near the truth from a clock 60us
    // wide, not that it is exact.  A step credited with another's time, or
    // with none of its own, misses this by a mile.
    const err = Math.abs(means[i] - COSTS[i])
    const ok  = err <= Math.max(15, COSTS[i] * 0.25)
    check(`step ${i} mean near ${COSTS[i]}us`, ok, `${means[i].toFixed(1)}us`)
  }

  const total = means.reduce((a, b) => a + b, 0)
  const want  = COSTS.reduce((a, b) => a + b, 0)
  check('total within 15% of the work done',
    Math.abs(total - want) <= want * 0.15,
    `${total.toFixed(0)}us vs ${want}us`)

  // None of these costs reaches a quarter of a block, so anything here is the
  // OS landing on a step -- which is exactly what must not read as a spike.
  const stray = Math.max(...spikes)
  check('scheduling noise alone does not read as a spike',
    stray < SPIKE_RATE, `worst ${(100 * stray).toFixed(1)}% of blocks`)
}


// A step that really does take a quarter of a block does it every time, which
// is what tells it apart from the stray block above.
console.log('\nspikes')
const big  = new BufferEngine(ctx)
const BIGS = [50, BLOCK_US * 0.4]
big.plan   = BIGS.map(us => () => spin(us))
run(big, 100, BIGS)

const spiked = big.profile()
check('reported', !!spiked)

if (spiked) {
  const f32 = new Float32Array(spiked.buffer)
  check('the expensive step is flagged in most blocks', 0.5 <= f32[3],
    `${(100 * f32[3]).toFixed(0)}% of blocks`)
  check('...and the cheap one beside it is not', f32[2] < SPIKE_RATE,
    `${(100 * f32[2]).toFixed(1)}% of blocks`)
}


// A block the audio thread was thrown off partway through says nothing about
// the graph: that time went to whatever preempted it.
console.log('\npreemption')
const hog  = new BufferEngine(ctx)
const HOGS = [50, BLOCK_US * 2]
hog.plan   = HOGS.map(us => () => spin(us))
run(hog, 20, HOGS)
check('blocks over budget are dropped, not charged', hog.profile() == null)

Atomics.store(clock, GATE, 1)
Atomics.notify(clock, GATE)
await worker.terminate()

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
