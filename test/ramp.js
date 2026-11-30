// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A control's value ramps in rather than stepping, when the control asks for it
// (see engine/portRamp.js): the step is a zipper wherever a small change moves
// the sound a lot.  Through each of the three places a knob value is written:
// an unwired port, a port with a wire under the knob, and a face knob layered
// over a leaf.
//
//   test/build.sh && node test/ramp.js
import {join}                  from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {check, done}           from './lib/check.js'

await installGlobals()

const {default: MsgType} = await import(join(WORK, 'engine/MsgType.js'))

const BLOCK = 128
const MS    = 10
const N     = Math.round(MS * 48000 / 1000)   // samples a ramp takes

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

// A FreqKnob passes its input through, so its output is the port under test.
// Inside a compound, `driven` wires a pad held at 1 under the leaf.  `face` is
// the face port's own modulation, which a wire onto it applies.
const box = ({driven = false, leaf = {}, face = {}} = {}) => ({
  type: 'compound', name: 'Box', x: 3, y: 0,
  inputs: {freq: {type: 'signal', ...face}}, outputs: {out: {type: 'signal'}},
  state: {},
  ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}},
    {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
  data: {graph: {components: {
    k:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 100, ...leaf}}},
    lfo: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
  }, connections: driven ? [con('lfo', 'x', 'k', 'freq')] : []}},
})


// `ext` wires a pad onto the face port, which layers the face knob over the leaf
// A copy of `v` each time: the engine keeps the config it is given, and a
// value sent to one run would be where the next one started
async function load(v, ext) {
  const e = new Engine({rate: 48000})
  v = structuredClone(v)

  await e.load({components: {v, out: {type: 'AudioOut', x: 8, y: 0},
    ...(ext ? {a: {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 0}}}} : {})},
  connections: [con('v', v.type == 'compound' ? 'out' : 'freq', 'out', 'audio'),
    ...(ext ? [con('a', 'x', 'v', 'freq')] : [])]})

  return e
}


// What the port is worth, a block at a time, after `value` arrives from the
// control the UI drives -- `ms` 0 a step
async function trace(v, {ext, value = 1000, ms, blocks = 6, then} = {}) {
  const e    = await load(v, ext)
  const leaf = e.graph.components.get(v.type == 'compound' ? 'v/k' : 'v')
  const cfg  = v.type == 'compound' ? e.graph.graph.components.v.inputs.freq
    : leaf.config.inputs.freq
  const send = (data, aux) =>
    e.msgIdx.get(cfg._index)({type: MsgType.VALUE, data, aux})

  e.run(2)
  send(value, ms)

  const out = new Float32Array(blocks * BLOCK)
  const constant = []

  for (let b = 0; b < blocks; b++) {
    if (b == 1 && then) send(then, ms)
    e.block()
    out.set(leaf.outputs.freq[0], b * BLOCK)
    constant.push(leaf.inputs.freq.constant)
  }

  return {out, constant}
}


const rising = (o, n) => {
  for (let i = 1; i < n; i++) if (!(o[i - 1] < o[i])) return false
  return true
}

const near = (a, b) => Math.abs(a - b) <= 1e-4 * Math.abs(b)


// A wire's port is as constant as the wire, so only the unwired ones settle.
// The layered knob is in offset mode: raw, the wire is the value and the knob
// has no say.
for (const [name, v, ext] of [
  ['an unwired port',          {type: 'FreqKnob', x: 0, y: 0,
    inputs: {freq: {value: 100}}}],
  ['a face knob on an unwired leaf', box()],
  ['a port with a wire under the knob', box({driven: true,
    leaf: {mod: 0.1, modMode: 'offset'}})],
  ['a face knob layered over the leaf',
    box({face: {mod: 0.1, modMode: 'offset'}}), true],
]) {
  const wired = v.data?.graph.connections.length || ext

  console.log(`\n${name}`)

  const step = (await trace(v, {ext, ms: 0})).out
  const goal = step[0]
  const {out, constant} = await trace(v, {ext, ms: MS})

  check('a step lands at once', near(step[step.length - 1], goal), `${goal}`)
  check('a ramp starts on its way, not there',
    out[0] < goal && out[0] > 0, `${out[0]} of ${goal}`)
  check(`...rises every sample for ${N}`, rising(out, N))
  check('...and lands where the step did',
    near(out[N - 1], goal) && near(out[out.length - 1], goal),
    `${out[N - 1]}, ${out[out.length - 1]} of ${goal}`)
  if (!wired) check('...moving while it ramps, constant again once landed',
    constant[0] === false && constant[constant.length - 1] === true,
    constant.join(' '))
}


console.log('\na value arriving mid-ramp')
{
  const v = {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 100}}}
  const {out} = await trace(v, {ms: MS, then: 200})

  // It turns from where the ramp had got to rather than jumping back to the
  // old setting or on to the old target: one step either side of the edge
  // is about what a sample of either ramp moves
  const a = out[BLOCK - 2], b = out[BLOCK - 1], c = out[BLOCK]
  check('no jump at the turn', Math.abs(c - b) < 2 * Math.abs(b - a),
    `${a} ${b} | ${c}`)
  check('...and it lands on the new value', near(out[out.length - 1], 200),
    `${out[out.length - 1]}`)
}


done('ramp')
