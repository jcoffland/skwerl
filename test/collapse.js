// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Voice Sums the engine puts in itself (see VoiceDomains.sums): a linear
// component, told the same in every voice, whose output is summed anyway runs
// once on the sum of its voices -- and anything that tells its voices apart
// keeps it per voice.
//
//   node test/collapse.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, Engine} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const load = async graph => {
  const e = new Engine()
  await e.load(graph)
  return e
}

const width  = (e, id) => e.graph.components.get(id).pool.voices.length
const hidden = e => [...e.graph.components.keys()].filter(k => k.includes('~'))

// Three notes of a saw through an envelope, into `tail` -- components and the
// wires from `env` on
const voiced = (tail, wires) => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    env:  {type: 'ADSREnvelope', x: 12, y: 0, inputs: {attack: {value: 0.01},
      decay: {value: 0.1}, sustain: {value: 0.6}, release: {value: 0.05}}},
    out:  {type: 'AudioOut', x: 30, y: 0},
    ...tail,
  },
  connections: [
    con('midi', 'note', 'ph', 'note'),
    con('midi', 'note', 'env', 'gate'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'env', 'audio'),
    ...wires,
  ],
})

const play = e => e.run(80, {2: x => {x.noteOn(60); x.noteOn(64)},
  10: x => x.noteOn(67), 40: x => x.noteOff(64), 60: x => x.noteOff(60)})

const filter = {flt: {type: 'FilterSVF', x: 16, y: 0,
  inputs: {freq: {value: 2000}}}}


console.log('summed anyway')
{
  const e = await load(voiced(filter,
    [con('env', 'audio', 'flt', 'audio'), con('flt', 'audio', 'out', 'audio')]))

  check('a filter whose output is summed runs once',
    width(e, 'flt') == 1 && 1 < width(e, 'env'),
    `${width(e, 'env')} -> ${width(e, 'flt')}`)
  check('...behind a Voice Sum of the engine`s own', hidden(e).length == 1,
    hidden(e).join(' '))
  check('...that is not in the graph the user sees',
    !Object.keys(e.graph.graph.components).some(k => k.includes('~')))

  // The same graph with the Voice Sum wired by hand, sample for sample
  const byHand = await load(voiced({...filter,
    vsum: {type: 'VoiceSum', x: 14, y: 0}}, [
    con('env', 'audio', 'vsum', 'audio'), con('vsum', 'audio', 'flt', 'audio'),
    con('flt', 'audio', 'out', 'audio')]))

  const a = play(e), b = play(byHand)
  const same = a.every((ch, c) => ch.every((v, i) => v === b[c][i]))
  check('...and sounds exactly as one wired by hand', same)
  check('...which is not silence', a[0].some(v => 0.01 < Math.abs(v)))
}


// A per-voice control keeps the component per voice: a random source takes the
// width of what it drives (see VoiceDomains.repull), and that is decided
// before anything is collapsed
console.log('\ntold apart per voice')
{
  const rand = {rw: {type: 'RandomWalk', x: 12, y: 8}}
  const mix  = {mix: {type: 'Console', x: 16, y: 0, data: {strips: 1}}}

  const e = await load(voiced({...rand, ...mix}, [
    con('env', 'audio', 'mix', 'audio0'), con('rw', 'signal', 'mix', 'gain0'),
    con('mix', 'audio', 'out', 'audio')]))
  check('a Random LFO on a Console fader keeps it per voice',
    width(e, 'mix') == width(e, 'env') && width(e, 'rw') == width(e, 'env'),
    `${width(e, 'mix')} wide`)

  const plain = await load(voiced({...rand, ...mix}, [
    con('env', 'audio', 'mix', 'audio0'), con('mix', 'audio', 'out', 'audio')]))
  check('...where without it the Console runs once', width(plain, 'mix') == 1)

  const f = await load(voiced({...rand, ...filter}, [
    con('env', 'audio', 'flt', 'audio'), con('rw', 'signal', 'flt', 'freq'),
    con('flt', 'audio', 'out', 'audio')]))
  check('...and one on a filter`s cutoff', 1 < width(f, 'flt') &&
    width(f, 'rw') == width(f, 'flt'), `${width(f, 'flt')} wide`)
  check('...with no Voice Sum put in', !hidden(e).length && !hidden(f).length)

  const g = await load(voiced({...filter, env2: {type: 'ADSREnvelope', x: 12,
    y: 12}}, [con('midi', 'note', 'env2', 'gate'),
    con('env', 'audio', 'flt', 'audio'), con('env2', 'env', 'flt', 'freq'),
    con('flt', 'audio', 'out', 'audio')]))
  check('a per-voice envelope on the cutoff keeps the filter per voice',
    1 < width(g, 'flt'), `${width(g, 'flt')} wide`)
}


// Only what is summed on its way out: anything after it that is not linear, or
// is told its voices apart, would hear the sum where it heard one voice
console.log('\nnot summed after')
{
  const mix = {mix: {type: 'Console', x: 16, y: 0, data: {strips: 1}}}

  const e = await load(voiced({...mix, shp: {type: 'Shaper', x: 20, y: 0}}, [
    con('env', 'audio', 'mix', 'audio0'), con('mix', 'audio', 'shp', 'audio'),
    con('shp', 'audio', 'out', 'audio')]))
  check('a Console into a Shaper stays per voice', 1 < width(e, 'mix'),
    `${width(e, 'mix')} wide`)

  const f = await load(voiced({...mix, env2: {type: 'ADSREnvelope', x: 12,
    y: 12}, vca: {type: 'MixPan', x: 20, y: 0, data: {strips: 1}}}, [
    con('midi', 'note', 'env2', 'gate'), con('env', 'audio', 'mix', 'audio0'),
    con('mix', 'audio', 'vca', 'audio0'), con('env2', 'env', 'vca', 'gain0'),
    con('vca', 'audio', 'out', 'audio')]))
  check('...and so does one into a per-voice VCA', 1 < width(f, 'mix') &&
    1 < width(f, 'vca'), `${width(f, 'mix')} / ${width(f, 'vca')}`)
}


// The sums come and go with the graph: a wire that stops the output being
// summed takes them out again
console.log('\nedited')
{
  const e = await load(voiced(filter,
    [con('env', 'audio', 'flt', 'audio'), con('flt', 'audio', 'out', 'audio')]))

  e.graph.command('add-comp', {id: 'shp',
    config: {type: 'Shaper', x: 20, y: 0, inputs: {}, outputs: {}, state: {}}})
  e.graph.command('del-con', con('flt', 'audio', 'out', 'audio'))
  e.graph.command('add-con', con('flt', 'audio', 'shp', 'audio'))
  e.graph.command('add-con', con('shp', 'audio', 'out', 'audio'))

  check('a Shaper after it puts the filter back per voice',
    1 < width(e, 'flt') && !hidden(e).length, `${width(e, 'flt')} wide`)
  check('...reading the envelope directly again',
    e.graph.components.get('flt').sourceAt('audio').con.srcID == 'env')

  e.graph.command('del-comp', 'shp')
  e.graph.command('add-con', con('flt', 'audio', 'out', 'audio'))
  check('...and taking it out collapses it again',
    width(e, 'flt') == 1 && hidden(e).length == 1)
  check('...and it still plays', play(e)[0].some(v => 0.01 < Math.abs(v)))
}


// A Meter wired to nothing shows the level of the sum, as one in line does
console.log('\na tap')
{
  const e = await load(voiced({mtr: {type: 'Meter', x: 16, y: 8},
    vsum: {type: 'VoiceSum', x: 16, y: 0}}, [
    con('env', 'audio', 'mtr', 'audio'), con('env', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio')]))
  check('a tap runs once', width(e, 'mtr') == 1)
}


done('collapse')
