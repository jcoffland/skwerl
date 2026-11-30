// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {Env, PitchEnv, Lfo, N, scaleOut, scaleRate, lfoHz, pitchOctaves,
  PITCH_SENS, lfoDepth, opPitch} from '../algo/dx7.js'

// What a PM-6 preset's numbers mean, for a view to show instead of the DX7's
// 0-99s.  Every one of them comes from the engine's own arithmetic (see
// algo/dx7.js) -- a time is the engine's EG RUN until it gets there -- so what
// is shown is what plays.  Times are at middle C, which is where a key's rate
// scaling is measured from.

const RATE = 48000
const KEY  = 60
const TICK = N / RATE
const MAX  = 60 / TICK       // a minute of ticks: a rate-0 hold can be longer


// An output level, 0..99, as dB from full
export const levelDb = l => (scaleOut(l) - 127) * 32 / 256 * 6.02

// ...and an EG level, which steps twice as coarsely
export const egDb = l => ((scaleOut(l) >> 1) - 63) * 64 / 256 * 6.02


// How long each of an EG's four segments takes, in seconds: attack to L1,
// on to L2 and L3 with the key held, and the release to L4 from L3.  Run, not
// derived: the DX7's attack is not exponential, and a segment that moves
// nowhere still holds for a while.
export function egTimes({rates, levels}, rateScale = 0) {
  const env = new Env(RATE)
  const out = [0, 0, 0, 0]
  env.init(rates, levels, 127 << 5, scaleRate(KEY, rateScale))

  for (let n = 0; env.ix < 3 && n < MAX; n++) {
    const ix = env.ix
    env.tick()
    out[ix] += TICK
  }

  env.keydown(false)
  for (let n = 0; env.ix < 4 && n < MAX; n++) {
    env.tick()
    out[3] += TICK
  }

  return out
}


// ...and the pitch EG's, from L4 through L1, L2 and L3 and back
export function pitchTimes({rates, levels}) {
  const env = new PitchEnv(RATE)
  const out = [0, 0, 0, 0]
  env.set({rates, levels})

  for (let n = 0; env.ix < 3 && n < MAX; n++) {
    const ix = env.ix
    env.tick()
    out[ix] += TICK
  }

  env.keydown(false)
  for (let n = 0; env.ix < 4 && n < MAX; n++) {
    env.tick()
    out[3] += TICK
  }

  return out
}


// A pitch EG level in semitones
export const pitchSemis = l => pitchOctaves(l) * 12

export {lfoHz}

// The LFO's fade-in, in seconds: run until it is all the way in
export function lfoDelay(delay) {
  const lfo = new Lfo(RATE)
  lfo.set({speed: 0, delay, sync: false, wave: 'triangle'})
  lfo.keydown()

  let n = 0
  for (lfo.tick(); lfo.delay < 1 && n < MAX; n++) lfo.tick()
  return n * TICK
}


// How far the LFO can bend the pitch at full depth, in cents, and a depth as
// a share of its most
export const pmsCents = pms => PITCH_SENS[pms] * 1200
export const depthPct = d => lfoDepth(d) * 100


// What an operator plays: a ratio to the key, or Hz where it is fixed
export function freqText(o) {
  if (o.fixed) {
    const hz = 2 ** opPitch(o)
    return hz < 1000 ? `${hz.toPrecision(3)} Hz`
      : `${(hz / 1000).toFixed(2)} kHz`
  }
  return `×${((o.coarse || 0.5) * (1 + o.fine / 100)).toFixed(2)}`
}


// A detune in cents at A4
export const detuneCents = o =>
  1200 * (opPitch({...o, fixed: false}, Math.log2(440)) -
    opPitch({...o, detune: 0, fixed: false}, Math.log2(440)))


// A time for a label: ms under a second, s with one place under ten
export function timeText(s) {
  if (!isFinite(s) || 59 < s) return '∞'
  if (s < 0.001) return '0'
  if (s < 1) return `${Math.round(s * 1000)}ms`
  return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`
}


export const dbText = db =>
  db < -90 ? '-∞' : `${db.toFixed(db < -10 ? 0 : 1)}dB`


// A key by name: 0 is A-1, 39 is C3
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const noteName = bp =>
  NOTES[(bp + 9) % 12] + (Math.floor((bp + 9) / 12) - 1)
