// The two selectors: N inputs onto one output, and one input onto N outputs
// (see src/audio/InputSelect.js and OutputSelect.js).  A rising gate steps
// through the ports; a wired phase names one outright and wins.
//
// The face they wear is algo/portSwitch.js, shared with the two-way switches
// (see test/switch.js), so what a slot is worth is read off that and never
// written down twice.
//
//   node test/select.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, makeCtx, Engine, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: InputSelect}  = await import(join(WORK, 'audio/InputSelect.js'))
const {default: OutputSelect} = await import(join(WORK, 'audio/OutputSelect.js'))
const {configFor}      = await import(join(WORK, 'engine/faces.js'))
const {stripsNeeded}   = await import(join(WORK, 'engine/strips.js'))
// The face all four port switches wear, and the one place its pitch lives
const {CELL_STACK}     = await import(join(WORK, 'algo/portSwitch.js'))
const {growSize, growCount, growShown, stripsFor} =
  await import(join(WORK, 'engine/grow.js'))
const {PORT_PX} = await import(join(WORK, 'engine/portConfig.js'))
const {uiCell, GRID_SIZE} = await import(join(WORK, 'engine/Compound.js'))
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


// An Input Select over `n` inputs, each filled with its own constant so the
// output says which one is on
function inSel(n, make = signal) {
  const ctx  = ctxOf()
  const comp = new InputSelect(ctx)
  comp.onEdit({data: {ins: n}, grow: InputSelect.config.grow})

  const inputs = {gate: wire(signal(), false), phase: wire(signal(), false)}

  for (let i = 0; i < n; i++) {
    const buf = wire(make())
    for (let vo = 0; vo < VOICES; vo++)
      if (make == scalar) buf[vo] = i + 1
      else if (make == audio) {buf[vo][0].fill(i + 1); buf[vo][1].fill(-(i + 1))}
      else buf[vo].fill(i + 1)

    inputs[`in${i}`] = buf
  }

  return {ctx, comp, inputs, outputs: {out: wire(make())}}
}


// Which input each sample came from, for one voice
const heard = (s, vo = 0) => {
  const out = s.outputs.out[vo]
  return typeof out == 'number' ? [out] : Array.from(out)
}


console.log('stepping through the inputs')
{
  const s = inSel(3)

  // Low to start with, then a rising edge every 32 samples: the switch is on
  // the first input until something moves it
  for (let i = 0; i < BLOCK; i++)
    s.inputs.gate[0][i] = 16 <= i && (i % 32) < 16 ? 1 : 0
  s.inputs.gate.connected = true

  s.comp.process(s.inputs, s.outputs, s.ctx)
  // Before the first edge, then after each of the three
  const heardAt = [0, 40, 70, 100].map(i => heard(s)[i])

  same('it sits on the first input, and each edge steps it on',
    heardAt, [1, 2, 3, 1])
}


console.log('\nthe phase names one outright')
{
  const s = inSel(4)
  s.inputs.phase.connected = true

  // 0..1 across the block: a quarter each, and the top belongs to the last
  for (let i = 0; i < BLOCK; i++) s.inputs.phase[0][i] = i / (BLOCK - 1)

  s.comp.process(s.inputs, s.outputs, s.ctx)
  const at = heard(s)

  same('0..1 divides evenly between them',
    [at[0], at[32], at[64], at[96], at[127]], [1, 2, 3, 4, 4])

  // ...and it wins: the same gate that was stepping before changes nothing
  for (let i = 0; i < BLOCK; i++) s.inputs.gate[0][i] = (i % 32) < 16 ? 1 : 0
  s.inputs.gate.connected = true
  s.comp.process(s.inputs, s.outputs, s.ctx)

  same('a gate under it changes nothing',
    [heard(s)[0], heard(s)[64]], [1, 3])
}


console.log('\nevery voice has its own switch')
{
  const s = inSel(3)
  s.inputs.gate.connected = true

  // Voice 0 gets two edges, voice 1 gets one
  for (let i = 0; i < BLOCK; i++) {
    s.inputs.gate[0][i] = (i % 32) < 16 ? 1 : 0
    s.inputs.gate[1][i] = i < 64 ? 1 : 0
  }

  s.comp.process(s.inputs, s.outputs, s.ctx)

  // Voice 0 has had four edges by the end and voice 1 one, so they are only
  // on the same input by the arithmetic -- half way through they are not
  same('each voice steps on its own gate',
    [heard(s, 0)[64], heard(s, 1)[64]], [1, 2])
  same('...and they wrap on their own count',
    [heard(s, 0)[127], heard(s, 1)[127]], [2, 2])
}


console.log('\nwhatever shape the ports took')
{
  const st = inSel(2, scalar)
  st.inputs.phase.connected = true
  st.inputs.phase[0].fill(0.9)
  st.inputs.phase[1].fill(0.9)
  st.comp.process(st.inputs, st.outputs, st.ctx)
  check('a scalar switch is one value a block', st.outputs.out[0] == 2,
    `${st.outputs.out[0]}`)

  const au = inSel(2, audio)
  au.inputs.phase.connected = true
  au.inputs.phase[0].fill(0.9)
  au.inputs.phase[1].fill(0.9)
  au.comp.process(au.inputs, au.outputs, au.ctx)
  check('an audio switch keeps both channels',
    au.outputs.out[0][0][7] == 2 && au.outputs.out[0][1][7] == -2,
    `${au.outputs.out[0][0][7]}, ${au.outputs.out[0][1][7]}`)

  // A signal into a switch whose output resolved to audio: the one value is
  // read into both channels rather than landing on the left alone
  const mix = inSel(2, audio)
  mix.inputs.in1 = wire(signal())
  for (let vo = 0; vo < VOICES; vo++) mix.inputs.in1[vo].fill(9)
  mix.inputs.phase.connected = true
  mix.inputs.phase[0].fill(0.9)
  mix.inputs.phase[1].fill(0.9)
  mix.comp.process(mix.inputs, mix.outputs, mix.ctx)

  check('a mono input through a stereo switch is centred',
    mix.outputs.out[0][0][7] == 9 && mix.outputs.out[0][1][7] == 9,
    `${mix.outputs.out[0][0][7]}, ${mix.outputs.out[0][1][7]}`)
}


// --- One in, N out ---------------------------------------------------------

function outSel(n, make = signal) {
  const ctx  = ctxOf()
  const comp = new OutputSelect(ctx)
  comp.onEdit({data: {outs: n}, grow: OutputSelect.config.grow})

  const src = wire(make())
  for (let vo = 0; vo < VOICES; vo++)
    if (make == scalar) src[vo] = 5
    else if (make == audio) {src[vo][0].fill(5); src[vo][1].fill(-5)}
    else src[vo].fill(5)

  const inputs  = {in: src, gate: wire(signal(), false),
    phase: wire(signal(), false)}
  const outputs = {}
  for (let i = 0; i <= n; i++) outputs[`out${i}`] = wire(make())

  return {ctx, comp, inputs, outputs}
}


const on = (s, i, at, vo = 0) => {
  const buf = s.outputs[`out${i}`][vo]
  return typeof buf == 'number' ? buf : Array.isArray(buf) ? buf[0][at] : buf[at]
}


console.log('\none input, N outputs')
{
  const s = outSel(3)
  s.inputs.phase.connected = true
  s.inputs.phase[0].fill(0.5)
  s.inputs.phase[1].fill(0.5)
  s.comp.process(s.inputs, s.outputs, s.ctx)

  same('the phase picks the output it names',
    [on(s, 0, 7), on(s, 1, 7), on(s, 2, 7)], [0, 5, 0])

  // The switch moves mid-block: what an output holds is what it was given
  // while the switch was on it, and silence for the rest
  const g = outSel(2)
  g.inputs.gate.connected = true
  for (let i = 0; i < BLOCK; i++) g.inputs.gate[0][i] = i < 64 ? 0 : 1
  g.comp.process(g.inputs, g.outputs, g.ctx)

  same('a gate edge moves it part way through the block',
    [on(g, 0, 10), on(g, 0, 100), on(g, 1, 10), on(g, 1, 100)], [5, 0, 0, 5])
}


console.log('\nan output nobody is on')
{
  const s = outSel(2)
  s.inputs.phase.connected = true
  s.inputs.phase[0].fill(0)
  s.inputs.phase[1].fill(0)

  s.comp.process(s.inputs, s.outputs, s.ctx)
  check('carries the input', on(s, 0, 7) == 5, `${on(s, 0, 7)}`)

  // ...and once the switch has left it, it does not hold what it had
  s.inputs.phase[0].fill(0.9)
  s.inputs.phase[1].fill(0.9)
  s.comp.process(s.inputs, s.outputs, s.ctx)

  check('is silent, not holding its last sample', on(s, 0, 7) == 0,
    `${on(s, 0, 7)}`)
  check('...and the one it moved to carries', on(s, 1, 7) == 5,
    `${on(s, 1, 7)}`)
}


// --- The face and the ports ------------------------------------------------

console.log('\nthe port stack')
{
  const blocks = (type, key, n) => {
    const cfg = configFor(type, {[key]: n})
    return growSize(cfg, growCount(cfg)).height
  }

  // How many ports share a block is the stack's to say, so it is read off that
  // rather than written down here: a literal is exactly what went stale when a
  // port stopped being a quarter of one.
  const per = Math.round(1 / CELL_STACK.pitch)

  // What a box has to hold: the count, the ports above it, and the spare -- it
  // is what the next port is wired to, so it needs a slot whether or not there
  // is a strip under it yet.  The Input Select's own two (`gate` and `phase`)
  // sit above its inputs; the Output Select's three inputs are on the other
  // edge and never decide the size.
  const want = (fixed, counts) =>
    counts.map(n => Math.max(1, Math.ceil((fixed + 1 + n) / per)))

  const INS  = [1, 2, 3, 4, 5, 6]
  const OUTS = [1, 2, 3, 4, 5, 8]

  same(`N to 1 takes a block per ${per} ports, the spare among them`,
    INS.map(n => blocks('InputSelect', 'ins', n)), want(2, INS))
  same('...and 1 to N has nothing above its own',
    OUTS.map(n => blocks('OutputSelect', 'outs', n)), want(0, OUTS))

  const cfg = configFor('InputSelect', {ins: 2})
  const at  = name => cfg.ui.find(e => e.input == name || e.output == name)

  check('the ports are one slot of the stack apart',
    Math.abs(at('in1').t - at('in0').t - CELL_STACK.pitch) < 1e-9,
    `${at('in1').t - at('in0').t}`)
  check('...in cells, so they follow the grid',
    at('in0').units == 'cells', at('in0').units)
  // A port is a fixed square wherever it is placed (see UIView.dims), so what
  // has to fit is that, not whatever the element says
  const box  = {...cfg, height: growSize(cfg, 2).height}
  const cell = uiCell(box, GRID_SIZE)
  const top  = e => (e.units == 'cells' ? e.t * cell.h : e.t) + PORT_PX

  check('every port is inside the box',
    cfg.ui.filter(e => e.ui == 'port').every(e => top(e) <= box.height * cell.h),
    `${box.height * cell.h}px`)
  // A port is a fixed square, so no config anywhere may claim a size for one
  check('...and none of them says how big it is',
    cfg.ui.filter(e => e.ui == 'port')
      .every(e => e.w == undefined && e.h == undefined))
}


console.log('\nwhat shows before anything is wired')
{
  const shown = (cfg, wired) => cfg.ui
    .filter(e => e.ui == 'port' && growShown(cfg, e, wired))
    .map(e => e.input ?? e.output)

  const inSel = configFor('InputSelect', {ins: 1})
  same('one input, and no spare until it is used',
    shown(inSel), ['gate', 'phase', 'out', 'in0'])
  same('...and the spare once it is', shown(inSel,
    {in: new Set(['in0']), out: new Set()}),
    ['gate', 'phase', 'out', 'in0', 'in1'])

  const outSel = configFor('OutputSelect', {outs: 1})
  same('one output, and no spare until it is used',
    shown(outSel), ['in', 'gate', 'phase', 'out0'])
  same('...and the spare once it is', shown(outSel,
    {in: new Set(), out: new Set(['out0'])}),
    ['in', 'gate', 'phase', 'out0', 'out1'])
}


console.log('\nwhat the lamps read')
{
  const s = inSel(3)
  s.inputs.phase.connected = true
  s.inputs.phase[0].fill(0.5)     // the middle input, for voice 0
  s.inputs.phase[1].fill(0.9)     // ...and the last one for voice 1
  s.comp.process(s.inputs, s.outputs, s.ctx)

  let sent = null
  s.ctx.lastVoice = 0
  s.ctx.update = (index, bytes) => sent =
    new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)

  s.comp.update({state: {sel: {_index: 7}}}, s.ctx)

  check('the switch says where every voice is',
    sent && sent[1] == 1 && sent[2] == 2, JSON.stringify([...(sent ?? [])]))
  same('...and each sounding voice lights its own port',
    marksOf(sent).map(m => m.value).sort(), [1, 2])
}


console.log('\ngrowing')
{
  const cfg = configFor('InputSelect', {ins: 2})

  check('the spare port exists to be wired', !!cfg.inputs.in2)
  check('...and wiring it holds the next',
    stripsNeeded(cfg, new Set(['in2'])) == 3,
    `${stripsNeeded(cfg, new Set(['in2']))}`)
  check('...while unwiring the top one lets it go',
    stripsNeeded(cfg, new Set(['in0'])) == 1,
    `${stripsNeeded(cfg, new Set(['in0']))}`)
  check('it holds the count and the spare', stripsFor(cfg) == 3,
    `${stripsFor(cfg)}`)

  const out = configFor('OutputSelect', {outs: 2})
  check('an output switch is held by its outputs',
    stripsNeeded(out, new Set(['out2'])) == 3,
    `${stripsNeeded(out, new Set(['out2']))}`)
}


console.log('\nthe output takes the widest input')
{
  const con = (srcID, srcPort, dstID, dstPort) =>
    ({srcID, srcPort, dstID, dstPort})

  const load = async cons => {
    const e = new Engine()
    await e.load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        nz:   {type: 'Noise', x: 4, y: 0},
        sel:  {type: 'InputSelect', x: 8, y: 0, data: {ins: 2}},
        out:  {type: 'AudioOut', x: 12, y: 0},
      },
      connections: cons,
    })
    return e.graph.components.get('sel').config
  }

  const bare = await load([])
  check('unwired it is a signal switch', bare.outputs.out._type == 'signal',
    bare.outputs.out._type)

  const wired = await load([con('nz', 'audio', 'sel', 'in1')])
  check('an audio input on ANY of them makes it audio',
    wired.outputs.out._type == 'audio', wired.outputs.out._type)
  same('...and the inputs keep their own types',
    [wired.inputs.in0._type, wired.inputs.in1._type], ['signal', 'audio'])

  const both = await load([con('nz', 'audio', 'sel', 'in1'),
    con('sel', 'out', 'out', 'audio')])
  check('what it feeds gets the pair', both.outputs.out._type == 'audio',
    both.outputs.out._type)
}


done('select')
