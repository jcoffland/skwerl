// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The `note` port type: gate, freq, vel and pres on one wire.
//
//   node test/note.js
//
// Run test/build.sh first.  What is being checked here is that ONE wire does
// what four used to, and that nothing about the four changed while both exist
// -- see docs/Note_Signal.md.
import {installGlobals, Engine} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const load = async (components, connections) => {
  for (const c of Object.values(components)) {
    c.inputs  ??= {}
    c.outputs ??= {}
    c.state   ??= {}
  }

  const e = new Engine()
  await e.load({components, connections})
  return e
}

const GATE = 0, FREQ = 1, VEL = 2, PRES = 3

// The plan is compiled by walking back from the SINKS, so a component with no
// path to one is never in it and its buffers stay at rest (see
// BufferEngine.compile).  These graphs are about what a wire carries rather
// than about what comes out, so each gets the shortest tail that makes it run.
const TAIL = {
  tph:  {type: 'PhaseGen',   x: 40, y: 0},
  tws:  {type: 'Waveshaper', x: 44, y: 0, inputs: {mode: {value: 'saw'}}},
  tvs:  {type: 'VoiceSum',   x: 48, y: 0},
  tout: {type: 'AudioOut',   x: 52, y: 0},
}

const tail = (id, port) => [
  con(id, port, 'tph', 'note'),
  con('tph', 'phase', 'tws', 'phase'),
  con('tws', 'signal', 'tvs', 'audio'),
  con('tvs', 'audio', 'tout', 'audio'),
]


// ---- One wire feeds every lane --------------------------------------------
// The whole point of the type.  A Phase Gen declares `freq` and `gate` with the
// lane each takes, so a note wired into its `note` port reaches both -- and the
// component's own `process` reads exactly the ports it always read.
console.log('\nOne wire, every lane')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    vsum: {type: 'VoiceSum', x: 12, y: 0},
    out:  {type: 'AudioOut', x: 16, y: 0},
  }, [
    con('midi', 'note', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ])

  e.run(2)
  e.noteOn(69, 0.8)          // A4 = 440 Hz
  e.run(4)

  const ph = e.graph.components.get('ph')

  check('a note into `note` carries the pitch',
    Math.abs(ph.inputs.note[0][FREQ][0] - 440) < 0.01, ph.inputs.note[0][FREQ][0])
  check('...and the gate, on the same wire',
    ph.inputs.note[0][GATE][0] === 1, ph.inputs.note[0][GATE][0])
  check('...and the port reports itself wired', ph.inputs.note.connected)
}


// ---- A single lane drives a note port -----------------------------------
// A component that deals in one lane keeps that lane as its port, so a note
// port has to take one directly -- an envelope's gate has to be able to start
// an instrument.  Which lane it IS comes from the source port's own spec, and
// the other three rest at 0, since one port takes one source.
console.log('\nA single lane into a note')
{
  const e = await load({
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 330}}},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    out:  {type: 'AudioOut', x: 12, y: 0},
  }, [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'out', 'audio'),
  ])

  e.run(4)

  const ph = e.graph.components.get('ph')
  check('a pitch wired into a note port lands on the pitch lane',
    Math.abs(ph.inputs.note[0][FREQ][0] - 330) < 0.01, ph.inputs.note[0][FREQ][0])
  check('...and the lanes it did not name rest at 0',
    ph.inputs.note[0][GATE][0] === 0 && ph.inputs.note[0][VEL][0] === 0)
}


// ---- A source's bundle and its lanes are one buffer ------------------------
// Nothing is copied per block and there is no second write to keep in step:
// what `process` writes to the four outputs IS the bundle.
console.log('\nThe bundle and its lanes')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    ns:   {type: 'NoteSplit', x: 4, y: 0},
    ...TAIL,
  }, [con('midi', 'note', 'ns', 'note'), ...tail('ns', 'freq')])

  e.run(2)
  e.noteOn(69, 0.5)
  e.run(4)

  const midi = e.graph.components.get('midi')
  const ns   = e.graph.components.get('ns')

  check('a source publishes one port and nothing beside it',
    !!midi.outputs.note && !midi.outputs.gate && !midi.outputs.freq,
    Object.keys(midi.outputs).join(' '))

  check('Note Split takes the bundle apart',
    Math.abs(ns.outputs.freq[0][0] - 440) < 0.01 &&
    ns.outputs.gate[0][0] === 1 &&
    Math.abs(ns.outputs.vel[0][0] - 0.5) < 0.01,
    `${ns.outputs.freq[0][0].toFixed(1)}Hz gate ${ns.outputs.gate[0][0]} ` +
    `vel ${ns.outputs.vel[0][0].toFixed(2)}`)

  check('...including the lane nothing wrote', ns.outputs.pres[0][0] === 0)
}


// ---- Note Join round-trips -------------------------------------------------
console.log('\nNote Join')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    ns:   {type: 'NoteSplit', x: 4, y: 0},
    nj:   {type: 'NoteJoin', x: 8, y: 0},
    ns2:  {type: 'NoteSplit', x: 12, y: 0},
    ...TAIL,
  }, [
    ...tail('ns2', 'freq'),
    con('midi', 'note', 'ns', 'note'),
    con('ns', 'gate', 'nj', 'gate'), con('ns', 'freq', 'nj', 'freq'),
    con('ns', 'vel',  'nj', 'vel'),  con('ns', 'pres', 'nj', 'pres'),
    con('nj', 'note', 'ns2', 'note'),
  ])

  e.run(2)
  e.noteOn(69, 0.5)
  e.run(4)

  const a = e.graph.components.get('ns')
  const b = e.graph.components.get('ns2')

  check('split then join is the note it started as',
    a.outputs.gate[0][0] === b.outputs.gate[0][0] &&
    a.outputs.freq[0][0] === b.outputs.freq[0][0] &&
    a.outputs.vel[0][0]  === b.outputs.vel[0][0])
}


// ---- An untagged port takes velocity ---------------------------------------
// Modulating a CONTROL from a note applies velocity: the one lane that is about
// the note rather than about the pitch.
console.log('\nThe default lane')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    // `fm` declares no lane, so it gets the default
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    vsum: {type: 'VoiceSum', x: 12, y: 0},
    out:  {type: 'AudioOut', x: 16, y: 0},
  }, [
    con('midi', 'note', 'ph', 'fm'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ])

  e.run(2)
  e.noteOn(69, 0.5)
  e.run(4)

  const ph = e.graph.components.get('ph')
  check('a note into a port naming no lane modulates by velocity',
    Math.abs(ph.inputs.fm[0][0] - 0.5) < 0.01, ph.inputs.fm[0][0])
}


// ---- Nothing but a note builds a note --------------------------------------
// Which lane a bare signal meant is not a question the wire can answer, so it
// is refused and the port rests rather than being guessed at (Note Join is how
// a bundle is built).
console.log('\nWhat a note refuses')
{
  const e = await load({
    // A Constant says nothing about what its value MEANS, so there is no lane
    // to put it on
    c:    {type: 'Constant', x: 0, y: 0, inputs: {value: {value: 0.75}}},
    ns:   {type: 'NoteSplit', x: 4, y: 0},
    ...TAIL,
  }, [con('c', 'value', 'ns', 'note'), ...tail('ns', 'freq')])

  e.run(4)

  const ns = e.graph.components.get('ns')
  check('a source that names no lane is refused',
    ns.outputs.freq[0][0] === 0 && ns.outputs.vel[0][0] === 0,
    `freq ${ns.outputs.freq[0][0]} vel ${ns.outputs.vel[0][0]}`)
  check('...and the port reads as unwired', !ns.inputs.note.connected)
}


// ---- A note through a Voice Stack -----------------------------------------
// The auto port grows to four lanes, and Voice Stack passes as many as the
// buffer has rather than the two an audio pair would.
console.log('\nA note through a Voice Stack')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 2}}},
    ns:   {type: 'NoteSplit', x: 8, y: 0},
    ...TAIL,
  }, [
    con('midi', 'note', 'stk', 'signal'),
    con('stk', 'signal', 'ns', 'note'),
    ...tail('ns', 'freq'),
  ])

  e.run(2)
  e.noteOn(69, 0.5)
  e.run(4)

  const stk = e.graph.components.get('stk')
  const ns  = e.graph.components.get('ns')

  check('an auto port resolves to the note type',
    stk.config.inputs.signal._type == 'note', stk.config.inputs.signal._type)
  check('...and grows a lane for each',
    stk.inputs.signal[0].length == 4, stk.inputs.signal[0].length)
  check('...carrying every lane through the stack',
    Math.abs(ns.outputs.freq[0][0] - 440) < 0.01 &&
    ns.outputs.gate[0][0] === 1 &&
    Math.abs(ns.outputs.vel[0][0] - 0.5) < 0.01,
    `${ns.outputs.freq[0][0].toFixed(1)}Hz gate ${ns.outputs.gate[0][0]} ` +
    `vel ${ns.outputs.vel[0][0].toFixed(2)}`)
}


// ---- A note processor publishes the lanes it did not touch -----------------
// A lane nothing writes holds whatever it held last block, which is a note that
// has already ended -- so a processor that rewrites one lane has to pass the
// rest (see engine/note.js, copyNote).
console.log('\nA processor passes what it does not touch')
{
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 2}}},
    nq:   {type: 'NoteQuantize', x: 4, y: 0, inputs: {scale: {value: 'Major'}}},
    ns:   {type: 'NoteSplit', x: 8, y: 0},
    ...TAIL,
  }, [
    con('midi', 'note', 'nq', 'note'),
    con('nq', 'note', 'ns', 'note'),
    ...tail('ns', 'freq'),
  ])

  e.run(2)
  e.noteOn(69, 0.5)
  e.run(4)

  const ns = e.graph.components.get('ns')
  check('the gate survives a quantizer that only rewrites pitch',
    ns.outputs.gate[0][0] === 1, ns.outputs.gate[0][0])
  check('...and so does the velocity',
    Math.abs(ns.outputs.vel[0][0] - 0.5) < 0.01, ns.outputs.vel[0][0])
  check('...while the pitch is on the scale',
    0 < ns.outputs.freq[0][0], ns.outputs.freq[0][0])
}


done('note')
