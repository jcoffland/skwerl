// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Sample-exact A/B between two engine trees, driven through graph edits that
// would expose a stale execution plan.
//
//   test/build.sh && test/build.sh HEAD && node test/tools/ab.js HEAD
//
// A plan is only correct if every shape change drops it.  These scripts add and
// remove connections, delete components and toggle `disabled` mid-run, then keep
// playing -- so anything the plan cached wrongly shows up as a sample diff.
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {readFileSync} from 'fs'
import {ALL, SCRIPTS, GROW_SCRIPT} from '../lib/graphs.js'

const here = dirname(fileURLToPath(import.meta.url))
const ref  = process.argv[2] ?? 'HEAD'
const BLOCK = 128
const BLOCKS = 120

// Deliberate differences from the reference, with why.  Anything else is a
// regression, and an EXPECTED one that has gone identical is reported too --
// either the reason has lapsed or the reference moved.
// Remove these once the SVF change is committed and the reference moves with
// it -- the "UNEXPECTEDLY identical" report above is what says so.
const svfTables = 'SVF takes tan and tanh from tables (algo/SVF.js): 8.9e-6 ' +
  'relative on the warp at the top of the range, 3.5e-8 below 16 kHz.  ' +
  'Worst measured over 130 mode/input combinations is -116 dB, and that ' +
  'only with drive engaged, where the saturator amplifies it by its own gain.'

const EXPECTED = {
  basic:     svfTables,
  modulated: svfTables,
  poly:      svfTables,
  disabled:  svfTables,
  verb: 'Freeverb and Allpass do not exist in the reference, so the graph ' +
    'cannot be built there.  Remove this once they are committed.',
  fdn: 'FDNReverb does not exist in the reference, so the graph cannot be ' +
    'built there.  Remove this once it is committed.',
  strings: 'StringModel and Pickup do not exist in the reference, so the ' +
    'graph cannot be built there.  Remove this once they are committed.',
  bowed: 'Bowed, Body and OpenStrings do not exist in the reference, so the ' +
    'graph cannot be built there.  Remove this once they are committed.',
}


// Shape edits, applied mid-run.  Every one of these must invalidate the plan.
const EDITS = {
  basic: {
    20: e => e.graph.command('del-con',
      {srcID: 'flt', srcPort: 'audio', dstID: 'out', dstPort: 'audio'}),
    35: e => e.graph.command('add-con',
      {srcID: 'ws', srcPort: 'signal', dstID: 'out', dstPort: 'audio'}),
    55: e => e.graph.command('set-value',
      {id: 'ws', key: 'disabled', end: true}),
    75: e => e.graph.command('set-value',
      {id: 'ws', key: 'disabled', end: false}),
    90: e => e.graph.command('del-comp', 'flt'),
  },
  poly: {
    2:  e => {e.noteOn(60); e.noteOn(64)},
    15: e => e.graph.command('set-value',
      {id: 'flt', key: 'disabled', end: true}),
    30: e => e.noteOn(67),
    45: e => e.graph.command('set-value',
      {id: 'flt', key: 'disabled', end: false}),
    60: e => e.graph.command('del-con',
      {srcID: 'vsum', srcPort: 'audio', dstID: 'dly', dstPort: 'audio'}),
    70: e => e.graph.command('add-con',
      {srcID: 'flt', srcPort: 'audio', dstID: 'dly', dstPort: 'audio'}),
    85: e => e.noteOff(60),
    95: e => e.graph.command('add-comp', {id: 'nz2',
      config: {type: 'Noise', x: 0, y: 20, inputs: {}, outputs: {}, state: {}}}),
    100: e => e.graph.command('add-con',
      {srcID: 'nz2', srcPort: 'audio', dstID: 'dly', dstPort: 'audio'}),
  },
  modulated: {
    20: e => e.setValue('flt', 'freq', 4000),
    30: e => e.graph.command('del-con',
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'freq'}),
    50: e => e.graph.command('add-con',
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'freq'}),
    65: e => e.setValue('sync', 'rate', 2),
    80: e => e.graph.command('set-value',
      {id: 'mix', key: 'disabled', end: true}),
  },
  compound: {
    25: e => e.graph.command('set-value',
      {id: 'comp', key: 'disabled', end: true}),
    50: e => e.graph.command('set-value',
      {id: 'comp', key: 'disabled', end: false}),
    75: e => e.graph.command('del-con',
      {srcID: 'comp', srcPort: 'signal', dstID: 'flt', dstPort: 'audio'}),
  },
  disabled: {
    20: e => e.graph.command('set-value',
      {id: 'flt', key: 'disabled', end: false}),
    45: e => e.graph.command('set-value',
      {id: 'nz', key: 'disabled', end: false}),
    70: e => e.graph.command('set-value',
      {id: 'shp', key: 'disabled', end: true}),
  },
  ports: {
    30: e => e.graph.command('del-con',
      {srcID: 'math', srcPort: 'signal', dstID: 'rat', dstPort: 'numer'}),
    60: e => e.graph.command('del-comp', 'rat'),
  },
  // 120 components added live -- several arena chunk boundaries crossed while
  // the graph is playing.  If a growth invalidated an earlier view, the audio
  // from the components built first would change or stop.
  bigGraph: GROW_SCRIPT,
  // Re-point the `drive` face port from wsA to wsB.  The wire into `drive` was
  // made against wsA's pw, so it has to be moved -- and wsA's pw has to go back
  // to its own value.
  faceEdit: {
    30: e => e.graph.command('edit', {id: 'comp', patch:
      [['set', ['ui', 0, 'ref'], {id: 'wsB', port: 'pw'}]]}),
    60: e => e.graph.command('edit', {id: 'comp', patch:
      [['set', ['ui', 0, 'ref'], {id: 'wsA', port: 'pw'}]]}),
    // and one that fans the port out to both leaves at once
    80: e => e.graph.command('edit', {id: 'comp', patch:
      [['set', ['ui', 0, 'ref'],
        [{id: 'wsA', port: 'pw'}, {id: 'wsB', port: 'pw'}]]]}),
  },
}

// Each tree gets its own module registry, so both load side by side
async function runTree(work, name, build, script) {
  const mod = await import(join(here, '..', 'lib', 'harnessFor.js'))
  return mod.run(work, build(), script)
}

let failed = 0
console.log(`comparing working tree against ${ref}\n`)

for (const [name, build] of Object.entries(ALL)) {
  const script = {...(SCRIPTS[name] ?? {}), ...(EDITS[name] ?? {})}
  const merged = {}
  for (const [k, fn] of Object.entries(script)) merged[k] = fn

  const {run} = await import(join(here, '..', 'lib', 'harnessFor.js'))
  let a, b, err
  try {
    a = await run(join(here, '..', '.work'), build(), merged, BLOCKS)
    b = await run(join(here, '..', `.work-${ref.replace(/\//g, '_')}`), build(),
      merged, BLOCKS)
  } catch (e) {err = e}

  // A graph the reference cannot even build -- a new component's first run --
  // is covered by EXPECTED the same way a sample diff is
  if (err) {
    const why = EXPECTED[name]
    if (!why) failed++
    console.log(`  ${name.padEnd(12)} ${why ? 'EXPECTED' : 'ERROR'} cannot run: ${
      err.message ?? err}`)
    if (why) console.log(`               ${why}`)
    continue
  }

  let max = 0, at = -1
  for (let ch = 0; ch < a.length; ch++)
    for (let i = 0; i < a[ch].length; i++) {
      const d = Math.abs(a[ch][i] - b[ch][i])
      if (max < d) {max = d; at = i}
    }

  const ok  = max === 0
  const why = EXPECTED[name]

  if (!ok && !why) failed++
  if (ok && why) {
    failed++
    console.log(`  ${name.padEnd(12)} UNEXPECTEDLY identical`)
  }
  else console.log(`  ${name.padEnd(12)} ${ok ? 'identical'
    : `${why ? 'EXPECTED' : 'DIFFERS'} max ${max.toExponential(3)}` +
      ` at sample ${at} (block ${(at / BLOCK) | 0})`}`)

  if (!ok && why) console.log(`               ${why}`)
}

console.log(failed ? `\n${failed} graph(s) differ` : '\nall graphs as expected')
process.exit(failed ? 1 : 0)
