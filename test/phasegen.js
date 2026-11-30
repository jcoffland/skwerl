// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Phase Gen's gate retrigger: off, a note leaves the phase running; on, a
// rising gate restarts it at 0 and pulses `reset`.
//
//   test/build.sh && node test/phasegen.js
import {join}        from 'path'
import {driver}      from './lib/driver.js'
import {WORK}        from './lib/harness.js'
import {check, done} from './lib/check.js'

const {GATE} = await import(join(WORK, 'engine/note.js'))

const BLOCK = 128
const AT    = 50   // the sample the gate rises on


// One block with the gate low until AT, after a block of it low throughout so
// the phase is well away from 0
async function gated(retrig) {
  const d = await driver('PhaseGen', {freq: 440, sync: 0, retrig})
  d.ctx.phase = new Float32Array(BLOCK)

  d.set('gate', 0)
  d.comp.process(d.inputs, d.outputs, d.ctx)

  d.inputs.note[0][GATE].fill(1, AT)
  d.comp.process(d.inputs, d.outputs, d.ctx)

  return {phase: d.outputs.phase[0][0], reset: d.outputs.reset[0]}
}


const dp = 440 / 48000

{
  const {phase, reset} = await gated(0)

  check('retrig off: the phase runs through a gate edge',
    Math.abs(phase[AT] - phase[AT - 1] - dp) < 1e-6,
    `${phase[AT - 1]} -> ${phase[AT]}`)
  check('retrig off: no reset pulse', reset.every(v => !v))
}

{
  const {phase, reset} = await gated(1)

  // Restarted at 0, then that sample's increment
  check('retrig on: the phase restarts at the gate edge',
    Math.abs(phase[AT] - dp) < 1e-6, `${phase[AT - 1]} -> ${phase[AT]}`)
  check('retrig on: one reset pulse, on the edge',
    reset[AT] === 1 && reset.reduce((a, b) => a + b) === 1)
}


done('phasegen')
