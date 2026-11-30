// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Wall-clock comparison between two engine trees on the same graph.
//
//   test/build.sh && test/build.sh HEAD && node test/tools/bench.js HEAD
//
// "% core" is the fraction of one core needed to keep up with realtime.
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {run} from '../lib/harnessFor.js'
import {ALL, SCRIPTS} from '../lib/graphs.js'

const here   = dirname(fileURLToPath(import.meta.url))
const ref    = process.argv[2] ?? 'HEAD'
const BLOCKS = 4000
const RATE   = 48000
const budget = BLOCKS * 128 / RATE * 1000

const trees = {
  after:  join(here, '..', '.work'),
  before: join(here, '..', `.work-${ref.replace(/\//g, '_')}`),
}

// A poly patch with modulation is what the engine actually spends its time on
const heavy = () => {
  const g = {components: {}, connections: []}
  const add = (id, cfg) => g.components[id] = {inputs: {}, outputs: {},
    state: {}, x: 0, y: 0, ...cfg}

  add('midi', {type: 'MIDIIn'})
  // The rate goes through a knob: PhaseGen's `freq` declares no default, so a
  // value set straight on it is discarded and the LFO sits at 0 Hz -- which is
  // what this graph did, benching static cutoffs it claimed were modulated.
  add('lfoHz', {type: 'LowFreqKnob', inputs: {freq: {value: 3}}})
  add('lfoP', {type: 'PhaseGen'})
  add('lfo',  {type: 'Waveshaper', inputs: {mode: {value: 'sine'}}})
  g.connections.push(
    {srcID: 'lfoHz', srcPort: 'freq', dstID: 'lfoP', dstPort: 'freq'},
    {srcID: 'lfoP', srcPort: 'phase', dstID: 'lfo', dstPort: 'phase'})

  add('mix', {type: 'Mixer'})
  for (let i = 0; i < 4; i++) {
    add(`ph${i}`, {type: 'PhaseGen'})
    add(`ws${i}`, {type: 'Waveshaper', inputs: {mode: {value: 'saw'}}})
    add(`flt${i}`, {type: 'FilterSVF', inputs: {
      freq: {value: 800 + i * 400, mod: 0.5}, res: {value: 1.2, mod: -0.3}}})
    g.connections.push(
      {srcID: 'midi', srcPort: 'freq', dstID: `ph${i}`, dstPort: 'freq'},
      {srcID: `ph${i}`, srcPort: 'phase', dstID: `ws${i}`, dstPort: 'phase'},
      {srcID: `ws${i}`, srcPort: 'signal', dstID: `flt${i}`, dstPort: 'audio'},
      {srcID: 'lfo', srcPort: 'signal', dstID: `flt${i}`, dstPort: 'freq'},
      {srcID: 'lfo', srcPort: 'signal', dstID: `flt${i}`, dstPort: 'res'},
      {srcID: `flt${i}`, srcPort: 'audio', dstID: 'mix',
        dstPort: `audio${i}`})
  }
  add('vsum', {type: 'VoiceSum'})
  add('dly',  {type: 'Delay'})
  add('out',  {type: 'AudioOut'})
  g.connections.push(
    {srcID: 'mix', srcPort: 'audio', dstID: 'vsum', dstPort: 'audio'},
    {srcID: 'vsum', srcPort: 'audio', dstID: 'dly', dstPort: 'audio'},
    {srcID: 'dly', srcPort: 'audio', dstID: 'out', dstPort: 'audio'})
  return g
}

const notes = {0: e => {e.noteOn(48); e.noteOn(55); e.noteOn(60); e.noteOn(64)}}

const cases = {...ALL, heavy}

console.log(`${'graph'.padEnd(12)} ${'before'.padStart(9)} ${'after'.padStart(9)}` +
  `  speedup   (% core before -> after)`)

for (const [name, build] of Object.entries(cases)) {
  const script = name == 'heavy' ? notes : (SCRIPTS[name] ?? {})
  const times  = {}

  for (const [label, work] of Object.entries(trees)) {
    await run(work, build(), script, 200)              // warm
    const t = process.hrtime.bigint()
    await run(work, build(), script, BLOCKS)
    times[label] = Number(process.hrtime.bigint() - t) / 1e6
  }

  const pc = ms => (100 * ms / budget).toFixed(2) + '%'
  console.log(`${name.padEnd(12)} ${times.before.toFixed(0).padStart(7)}ms ` +
    `${times.after.toFixed(0).padStart(7)}ms   ` +
    `${(times.before / times.after).toFixed(2)}x    ` +
    `${pc(times.before)} -> ${pc(times.after)}`)
}
