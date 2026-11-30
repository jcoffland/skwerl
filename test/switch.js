// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The two-way switches: two inputs onto one output, and one input onto two
// outputs (see src/audio/InputSwitch.js and OutputSwitch.js).  `gate` is a
// LEVEL -- 0 is the first path, anything above it the second -- so unlike the
// selectors there is no edge to catch and no order to arrive in.
//
//   node test/switch.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: InputSwitch}  = await import(join(WORK, 'audio/InputSwitch.js'))
const {default: OutputSwitch} = await import(join(WORK, 'audio/OutputSwitch.js'))
const {configFor}    = await import(join(WORK, 'engine/faces.js'))
const {PORT_PX}      = await import(join(WORK, 'engine/portConfig.js'))
const {portStack, PX_STACK} = await import(join(WORK, 'algo/portSwitch.js'))
// The UI's half of the lamp, straight from src as the grid-side tests do
const {marksOf} = await import('../src/ui/voiceValues.js')

const same = (name, got, want) =>
  check(name, JSON.stringify(got) == JSON.stringify(want), JSON.stringify(got))

const BLOCK = 128
const VOICES = 2

// A port of each shape, per voice: what the engine hands a component once the
// auto ports have resolved (see AudioComponent, AutoBuffer)
const signal = () => Array.from({length: VOICES}, () => new Float32Array(BLOCK))
const audio  = () => Array.from({length: VOICES},
  () => [new Float32Array(BLOCK), new Float32Array(BLOCK)])
const scalar = () => new Array(VOICES).fill(0)

const wire = (buf, connected = true) => Object.assign(buf, {connected})


function ctxOf() {
  const ctx = makeCtx(48000, VOICES)
  ctx.voices = Array.from({length: VOICES}, () => ({active: true, on: true}))
  return ctx
}


// Fill a port with `v`, whatever shape it is.  Audio takes -v on the right, so
// a test can tell a dropped channel from a copied one.
function fill(buf, v) {
  for (let vo = 0; vo < VOICES; vo++)
    if (typeof buf[vo] == 'number') buf[vo] = v
    else if (Array.isArray(buf[vo])) {buf[vo][0].fill(v); buf[vo][1].fill(-v)}
    else buf[vo].fill(v)

  return buf
}


// --- Two in, one out --------------------------------------------------------

// An Input Switch whose two inputs hold 1 and 2, so the output says which one
// the gate landed on
function inSw(make = signal) {
  const ctx    = ctxOf()
  const comp   = new InputSwitch(ctx)
  const inputs = {
    gate:    wire(signal(), false),
    signal0: fill(wire(make()), 1),
    signal1: fill(wire(make()), 2),
    fade:    scalar(),
  }

  return {ctx, comp, inputs, outputs: {signal: wire(make())}}
}


// Which input each sample came from, for one voice
const heard = (s, vo = 0) => {
  const out = s.outputs.signal[vo]
  return typeof out == 'number' ? [out]
    : Array.isArray(out) ? Array.from(out[0]) : Array.from(out)
}


console.log('the gate is a level, not an edge')
{
  const s = inSw()

  // Held high for the middle of the block: it is on the second input for
  // exactly as long as the gate is up, and back on the first after
  for (let i = 0; i < BLOCK; i++) s.inputs.gate[0][i] = 32 <= i && i < 96 ? 1 : 0
  s.inputs.gate.connected = true
  s.comp.process(s.inputs, s.outputs, s.ctx)

  same('it follows the level sample by sample',
    [31, 32, 95, 96].map(i => heard(s)[i]), [1, 2, 2, 1])

  // ...and again with the gate never moving: an edge-driven switch would have
  // stepped on the first sample of the second block
  s.comp.process(s.inputs, s.outputs, s.ctx)
  same('a second block with the same gate is the same',
    [31, 32, 95, 96].map(i => heard(s)[i]), [1, 2, 2, 1])
}


console.log('\nan unwired gate rests on the first input')
{
  const s = inSw()
  s.comp.process(s.inputs, s.outputs, s.ctx)
  same('nothing on the gate is signal0', [heard(s)[0], heard(s)[127]], [1, 1])

  // Anything above 0 is the second path, however small
  const t = inSw()
  t.inputs.gate.connected = true
  for (let vo = 0; vo < VOICES; vo++) t.inputs.gate[vo].fill(1e-6)
  t.comp.process(t.inputs, t.outputs, t.ctx)
  check('any value above 0 selects the second', heard(t)[0] == 2, heard(t)[0])

  // ...and 0 itself is the first, so the port's own minimum rests there
  const u = inSw()
  u.inputs.gate.connected = true
  u.comp.process(u.inputs, u.outputs, u.ctx)
  check('0 itself is the first', heard(u)[0] == 1, heard(u)[0])
}


console.log('\nevery voice has its own switch')
{
  const s = inSw()
  s.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) {
    s.inputs.gate[0][i] = 1
    s.inputs.gate[1][i] = 0
  }

  s.comp.process(s.inputs, s.outputs, s.ctx)
  same('each voice reads its own gate',
    [heard(s, 0)[64], heard(s, 1)[64]], [2, 1])
}


console.log('\nwhatever shape the ports took')
{
  const st = inSw(scalar)
  st.inputs.gate.connected = true
  for (let vo = 0; vo < VOICES; vo++) st.inputs.gate[vo].fill(1)
  st.comp.process(st.inputs, st.outputs, st.ctx)
  check('a scalar switch is one value a block',
    st.outputs.signal[0] == 2, `${st.outputs.signal[0]}`)

  const au = inSw(audio)
  au.inputs.gate.connected = true
  for (let vo = 0; vo < VOICES; vo++) au.inputs.gate[vo].fill(1)
  au.comp.process(au.inputs, au.outputs, au.ctx)
  check('an audio switch keeps both channels',
    au.outputs.signal[0][0][7] == 2 && au.outputs.signal[0][1][7] == -2,
    `${au.outputs.signal[0][0][7]}, ${au.outputs.signal[0][1][7]}`)

  // A signal into a switch whose output resolved to audio: the one value is
  // read into both channels rather than landing on the left alone
  const mix = inSw(audio)
  mix.inputs.signal1 = fill(wire(signal()), 9)
  mix.inputs.gate.connected = true
  for (let vo = 0; vo < VOICES; vo++) mix.inputs.gate[vo].fill(1)
  mix.comp.process(mix.inputs, mix.outputs, mix.ctx)

  check('a mono input through a stereo switch is centred',
    mix.outputs.signal[0][0][7] == 9 && mix.outputs.signal[0][1][7] == 9,
    `${mix.outputs.signal[0][0][7]}, ${mix.outputs.signal[0][1][7]}`)
}


// --- One in, two out --------------------------------------------------------

function outSw(make = signal) {
  const ctx    = ctxOf()
  const comp   = new OutputSwitch(ctx)
  const inputs = {
    gate:   wire(signal(), false),
    signal: fill(wire(make()), 5),
    fade:   scalar(),
  }

  return {ctx, comp, inputs,
    outputs: {signal0: wire(make()), signal1: wire(make())}}
}


const on = (s, i, at, vo = 0) => {
  const buf = s.outputs[`signal${i}`][vo]
  return typeof buf == 'number' ? buf : Array.isArray(buf) ? buf[0][at] : buf[at]
}


console.log('\none input, two outputs')
{
  const s = outSw()
  s.comp.process(s.inputs, s.outputs, s.ctx)
  same('an unwired gate feeds the first',
    [on(s, 0, 7), on(s, 1, 7)], [5, 0])

  const t = outSw()
  t.inputs.gate.connected = true
  for (let vo = 0; vo < VOICES; vo++) t.inputs.gate[vo].fill(1)
  t.comp.process(t.inputs, t.outputs, t.ctx)
  same('a gate above 0 feeds the second',
    [on(t, 0, 7), on(t, 1, 7)], [0, 5])
}


console.log('\nthe one nobody is on is silent')
{
  const s = outSw()
  s.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) s.inputs.gate[0][i] = i < 64 ? 0 : 1

  s.comp.process(s.inputs, s.outputs, s.ctx)

  // What an output holds is what it was given while the switch was on it, and
  // silence for the rest of the block -- not the sample it was left holding
  same('each holds only its own half',
    [on(s, 0, 7), on(s, 0, 100), on(s, 1, 7), on(s, 1, 100)], [5, 0, 0, 5])

  // A block with the switch never on signal0 clears what the last one left
  for (let i = 0; i < BLOCK; i++) s.inputs.gate[0][i] = 1
  s.comp.process(s.inputs, s.outputs, s.ctx)
  check('and is cleared again next block', on(s, 0, 7) == 0, on(s, 0, 7))
}


console.log('\nwhatever shape the ports took')
{
  const st = outSw(scalar)
  st.comp.process(st.inputs, st.outputs, st.ctx)
  same('a scalar switch is one value a block',
    [st.outputs.signal0[0], st.outputs.signal1[0]], [5, 0])

  const au = outSw(audio)
  au.comp.process(au.inputs, au.outputs, au.ctx)
  check('an audio switch keeps both channels',
    au.outputs.signal0[0][0][7] == 5 && au.outputs.signal0[0][1][7] == -5,
    `${au.outputs.signal0[0][0][7]}, ${au.outputs.signal0[0][1][7]}`)
  check('...and silences both of the other',
    au.outputs.signal1[0][0][7] == 0 && au.outputs.signal1[0][1][7] == 0,
    `${au.outputs.signal1[0][0][7]}, ${au.outputs.signal1[0][1][7]}`)
}


console.log('\nthe fade')
{
  // 1 ms at 48k is 48 samples, from the flip at 32 to settled at 80
  const s = inSw()
  s.inputs.fade[0] = 1
  s.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) s.inputs.gate[0][i] = i < 32 ? 0 : 1
  s.comp.process(s.inputs, s.outputs, s.ctx)

  const at = heard(s)
  check('the input switch crosses rather than cuts',
    at[31] == 1 && 1 < at[56] && at[56] < 3 && at[80] == 2,
    `${at[31]}, ${at[56]}, ${at[80]}`)

  // The other side of the same fade: the input split across both, at equal
  // power, then all on the second
  const o = outSw()
  o.inputs.fade[0] = 1
  o.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) o.inputs.gate[0][i] = i < 32 ? 0 : 1
  o.comp.process(o.inputs, o.outputs, o.ctx)

  const pow = on(o, 0, 56) ** 2 + on(o, 1, 56) ** 2
  check('the output switch splits it at equal power',
    0 < on(o, 0, 56) && Math.abs(pow - 25) < 1e-4, `${pow}`)
  same('...and lands on the second', [on(o, 0, 80), on(o, 1, 80)], [0, 5])
}


// --- The face and the lamps -------------------------------------------------

console.log('\nthe face')
for (const [name, type, side] of [['Input Switch', 'InputSwitch', 'input'],
  ['Output Switch', 'OutputSwitch', 'output']]) {
  const cfg   = configFor(type, {})
  const ports = cfg.ui.filter(el => el.ui == 'port')
  const leds  = cfg.ui.filter(el => el.ui == 'led')
  const knobs = cfg.ui.filter(el => el.ui == 'knob')

  check(`${name}: one cell`,
    cfg.layout.width == 1 && cfg.layout.height == 1,
    `${cfg.layout.width}x${cfg.layout.height}`)
  check(`${name}: no strips`, !cfg.grow, JSON.stringify(cfg.grow))
  // A port is reached by its dot, or by the knob a wire is dropped on
  check(`${name}: a dot or a knob for every port`,
    ports.length + knobs.length == Object.keys(cfg.inputs).length +
      Object.keys(cfg.outputs).length, `${ports.length} + ${knobs.length}`)

  // The file is kept by hand, so it is held to the stack's own builders: the
  // knob where the selectors put theirs, the lamps at the stack's inset
  same(`${name}: the fade knob is the stack's`, knobs,
    [portStack(PX_STACK).knob()])
  check(`${name}: the lamps at the stack's inset`,
    leds.every(el => el[side == 'input' ? 'l' : 'r'] == PX_STACK.inset), '')

  // Every dot inside the box it is placed on, or it draws outside the
  // component and the wire lands nowhere near the port
  const box = cfg.layout.height * 85 - 23
  check(`${name}: every dot inside the box`,
    ports.every(el => 0 <= el.t && el.t + PORT_PX <= box),
    ports.map(el => el.t).join(', '))

  same(`${name}: a lamp per path`, leds.map(el => el.index), [0, 1])
  check(`${name}: the lamps read one state`,
    leds.every(el => el.state == 'sel'), leds.map(el => el.state).join(', '))
  check(`${name}: the lamps are square`,
    leds.every(el => el.w == el.h && el.units == 'px'), '')

  // Which side each is on is the whole difference between the two components:
  // `signal0`/`signal1` face the pair, `signal` faces the one.
  const named = n => ports.find(el => (el.input ?? el.output) == n)
  const pair  = [named('signal0'), named('signal1')]

  check(`${name}: the pair are on the ${side} side`,
    pair.every(el => el[side] != undefined), '')

  // ...and each lamp is centred on the port it says is the one
  const mid = el => el.t + (el.ui == 'port' ? PORT_PX : el.h) / 2
  check(`${name}: each lamp is level with its port`,
    leds.every(el => mid(el) == mid(pair[el.index])),
    leds.map(el => `${mid(el)} vs ${mid(pair[el.index])}`).join(', '))
}


// Every data port takes its type from what is wired to it, and an output names
// the inputs it follows -- so a port renamed here without its `from` following
// it would silently resolve to a bare signal (see AudioComponent.resolveTypes)
console.log('\nwhat the ports follow')
{
  const inSw  = configFor('InputSwitch', {})
  const outSw = configFor('OutputSwitch', {})
  const auto  = cfg => Object.entries(cfg)
    .filter(([, c]) => c.type == 'auto').map(([n]) => n)

  same('the input switch: both inputs and the output are auto',
    [auto(inSw.inputs), auto(inSw.outputs)],
    [['signal0', 'signal1'], ['signal']])
  same('...and the output is the wider of the two',
    inSw.outputs.signal.from, ['signal0', 'signal1'])

  same('the output switch: the input and both outputs are auto',
    [auto(outSw.inputs), auto(outSw.outputs)],
    [['signal'], ['signal0', 'signal1']])
  same('...and both outputs follow the input',
    [outSw.outputs.signal0.from, outSw.outputs.signal1.from],
    ['signal', 'signal'])

  // What a disabled switch passes through, as the first operand of a Math is
  same('a disabled switch passes the first path through',
    [inSw.inputs.signal0.bypass, outSw.inputs.signal.bypass],
    ['signal', 'signal0'])

  // A gate with no default carries no value and takes no modulation
  for (const [name, cfg] of [['input', inSw], ['output', outSw]])
    same(`the ${name} switch's gate rests at 0`,
      [cfg.inputs.gate.min, cfg.inputs.gate.max, cfg.inputs.gate.default,
        cfg.inputs.gate.value], [0, 1, 0, 0])
}


console.log('\nthe lamps say where each voice is')
{
  const s = inSw()
  s.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) {
    s.inputs.gate[0][i] = 1
    s.inputs.gate[1][i] = 0
  }
  s.comp.process(s.inputs, s.outputs, s.ctx)

  let sent = null
  s.ctx.lastVoice = 0
  s.ctx.update = (index, bytes) => sent =
    new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)

  s.comp.update({state: {sel: {_index: 7}}}, s.ctx)

  check('the switch says where every voice is',
    sent && sent[1] == 1 && sent[2] == 0, JSON.stringify([...(sent ?? [])]))

  // Newest last, and the current voice is 0 -- so voice 1's path comes first
  same('...and each sounding voice lights its own lamp',
    marksOf(sent).map(m => m.value), [0, 1])
}


done('switch')
