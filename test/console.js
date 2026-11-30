// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A growing component through the worker: the UI builds its graph from what the
// worker echoes back, so that echo is what decides how much of a Console is
// drawn.  Loading, growing, copying and saving all go through it, and each one
// has to come back showing the strips the data asks for.
//
// The bug this exists for: a component whose size follows its contents has no
// `resize`, so AudioComponent used to discard the stored width and keep the
// class's -- a Console saved at six cells came back at two, with every strip
// past the first laid out outside the box.
//
//   node test/console.js       (regenerate test/.work first: test/build.sh)
import {readFileSync} from 'fs'
import {join, dirname} from 'path'
import {fileURLToPath} from 'url'
import {fail, done} from './lib/check.js'

const here = dirname(fileURLToPath(import.meta.url))
const WORK = join(here, '.work')

globalThis.sampleRate = 48000

const load = path => import(join(WORK, path))
const wasm = path => WebAssembly.compile(readFileSync(join(WORK, path)))

const FFT = (await load('algo/FFT.js')).default
FFT.attach(await wasm('algo/pffft.wasm'))
const WK = (await load('algo/WaveKernel.js')).default
WK.attach(await wasm('algo/wavetable.wasm'))

const {default: AudioGraph}     = await load('engine/AudioGraph.js')
const {default: VoiceManager}   = await load('engine/VoiceManager.js')
const {default: AudioComponent} = await load('engine/AudioComponent.js')
const {growShown, growCount}    = await load('engine/grow.js')
const {stripsTo}                = await load('engine/strips.js')
const {buildFace}               = await load('engine/faces.js')


class FakeMsgIdx {
  constructor() {this.next = 1; this.map = new Map()}
  add(key, cb) {const i = this.next++; this.map.set(i, cb ?? null); return i}
  get(i) {return this.map.get(i)}
  del(i) {this.map.delete(i)}
  reset() {this.next = 1; this.map.clear()}
}


const ctx = {
  debug: false, nVoices: 4, rate: 48000, invRate: 1 / 48000,
  midiCH: 0, seed: 0.5,
  nextSeed: (await load('algo/seed.js')).default(12345),
  bps: new Float32Array(128), bpm: new Float32Array(128),
  bpmOut: new Float32Array(128), phase: new Float32Array(128), beat: 0,
  grooveOut: new Float32Array(128), groove: new Float32Array(128),
  update: () => {}, warn: () => {},
}

new VoiceManager(ctx)

const graph  = new AudioGraph(new FakeMsgIdx(), ctx)
const echoes = []
graph.addListener((cmd, data) => echoes.push({cmd, data}))


// What the UI would draw from a config, and how big it thinks it is.
//
// The face is laid out here because that is where it is laid out for real: the
// worker echoes a schema and nothing else, and the UI puts a face over it as
// the config arrives (see engine/faces.js and CompGraphHistory.onAddComponent).
function drawn(cfg) {
  if (cfg?.type) buildFace(cfg.type, cfg)

  const shown = (cfg?.ui ?? []).filter(el => growShown(cfg, el))

  return {
    strips: growCount(cfg),
    width:  cfg?.layout?.width,
    faders: shown.filter(e => e.ui == 'fader').length,
    meters: shown.filter(e => e.ui == 'meter').length,
  }
}


// `strips` channels means that many faders and meters plus the master's, and a
// cell each plus the master's own
function check(label, cfg, strips) {
  const got  = drawn(cfg)
  const want = {strips, width: strips + 1, faders: strips + 1,
    meters: strips + 1}
  const ok   = JSON.stringify(got) == JSON.stringify(want)

  if (!ok) fail()
  console.log(`  ${label.padEnd(38)} ${ok ? 'ok' : 'FAILED'} ` +
    `${got.strips} strips, ${got.width} cells, ${got.faders} faders`)
  if (!ok) console.log(`  ${''.padEnd(38)} wanted ${JSON.stringify(want)}`)
}


const echoed =() => echoes.findLast(e => e.cmd == 'add-comp')?.data?.config
const saved  = cfg => JSON.parse(JSON.stringify(cfg,
  (k, v) => k.startsWith('_') ? undefined : v))

// A project holding a Console that had grown to three channels
const stored = AudioComponent.getConfig('Console')
stored.layout = {x: 0, y: 0, width: 4}
stored.data  = {strips: 3, labels: ['kick', 'bass', 'hat']}

console.log('a Console through the worker')

graph.command('load', {components: {mix: stored}, connections: []})
check('loaded at three channels', echoed(), 3)

// Growing it, exactly as Grid.resize() emits: the count and the ports that come
// with it (see engine/strips.js), then the footprint.  Live, the width is set
// explicitly; on the way back in it is derived (see AudioComponent) -- and the
// two have to agree.
const grow = stripsTo(graph.graph.components.mix, 5)
graph.command('edit', {id: 'mix', desc: 'strips', ...grow})
graph.command('rsz-comp',
  {id: 'mix', width: 6, height: 5, oldWidth: 4, oldHeight: 5})

const grown = graph.graph.components.mix
check('grown to five', grown, 5)

// A ctrl-drag copy structured-clones the config the UI holds and adds it
graph.command('add-comp', {id: 'mix2', config: structuredClone(saved(grown))})
check('a copy of it', echoed(), 5)

// ...and a save and reload of the same thing
const reload = new AudioGraph(new FakeMsgIdx(), ctx)
const back   = []
reload.addListener((cmd, data) => back.push({cmd, data}))
reload.command('load',
  {components: {mix: saved(grown)}, connections: []})

check('saved and loaded again',
  back.findLast(e => e.cmd == 'add-comp')?.data?.config, 5)

done('console')
