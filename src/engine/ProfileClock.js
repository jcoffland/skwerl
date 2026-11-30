// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A clock the audio thread can read.  AudioWorkletGlobalScope has no
// `performance` -- the spec change for it is still unmerged -- and `Date.now()`
// quantizes to 1ms, a third of a whole block, which is far too coarse to time
// one component.  A worker does have performance.now(), clamped to 5us under
// cross-origin isolation, so it publishes the time here and the processor just
// reads a word.
//
// Sleeping between updates is what keeps this off a whole core, but only where
// Atomics.wait honours a sub-millisecond timeout: Linux futexes do, Windows
// WaitOnAddress takes whole milliseconds.  So the period is measured rather
// than assumed, and a platform that cannot sleep short enough spins instead.

export const CLOCK = 0   // microseconds; wraps every ~36 minutes
export const GATE  = 1   // non-zero asks the loop to stop
export const RES   = 2   // what the clock resolves to, nanoseconds
export const WORDS = 3

// Ask for far less than we expect: a futex wait carries ~55us of overhead
// either way, so the ask barely moves the period and the floor is what we get
// -- ~60us on Linux, for under a tenth of a core.  Above the ceiling the
// platform is rounding to whole milliseconds (Windows takes ms) and there is
// nothing left worth having, so it spins instead.
const WAIT    = 0.005  // ms of sleep to ask for between updates
const CEILING = 250    // us of period above which sleeping buys nothing
const PROBE   = 200    // iterations to measure the period over


const micros = () => (performance.now() * 1000) | 0


// What Atomics.wait actually delivers here, in microseconds per iteration.
// GATE is still zero at this point, so every one of these times out.
const waitPeriod = clock => {
  const start = performance.now()
  for (let i = 0; i < PROBE; i++) Atomics.wait(clock, GATE, 0, WAIT)
  return (performance.now() - start) * 1000 / PROBE
}


// The step performance.now() itself moves in, in microseconds.  Reported values
// are multiples of it, so waiting out a single change measures it exactly.
const tick = () => {
  const t0 = performance.now()
  let t1   = t0

  while (t1 == t0) t1 = performance.now()

  return (t1 - t0) * 1000
}


export function runClock(sab) {
  const clock  = new Int32Array(sab)
  const period = waitPeriod(clock)
  const sleep  = period <= CEILING

  // What the reader can resolve: the sleep where we can sleep, the clock's own
  // step where we cannot and have to spin.
  Atomics.store(clock, RES, Math.round((sleep ? period : tick()) * 1000))

  let last = 0

  while (!Atomics.load(clock, GATE)) {
    const t = micros()

    // Stored only on a change: the loop runs far faster than the clock moves,
    // and every store invalidates the line the audio thread is reading.
    if (t != last) Atomics.store(clock, CLOCK, last = t)
    if (sleep) Atomics.wait(clock, GATE, 0, WAIT)
  }
}
