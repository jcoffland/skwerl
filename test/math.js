// The Math component's auto ports: what each pairing of operand types resolves
// to, and that a stereo side against a mono one keeps its channels apart --
// which is the whole point, since as a signal node this was a VCA that folded
// everything through it to mono.
//
//   node test/math.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, Engine, WORK} from './harness.js'

await installGlobals()

const {default: MathComp} = await import(join(WORK, 'audio/Math.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

// Each operand's type comes from what feeds it, so one source per type:
// stereo noise for audio, an LFO knob for signal, a Constant for scalar.
const SOURCE = {
  audio:  {type: 'Noise',        inputs: {stereo: {value: 1}}, port: 'audio'},
  signal: {type: 'LowFreqKnob',  inputs: {freq: {value: 3}},   port: 'freq'},
  scalar: {type: 'Constant',     inputs: {value: {value: 0.5}}, port: 'value'},
}


// One Math with the given operand types wired in, run for a block.  `null`
// leaves that side unwired, which is what its own value is for.
async function run(xType, yType, op = 'x', blocks = 1) {
  const components = {
    math: {type: 'Math', x: 4, y: 0, inputs: {op: {value: op}}},
    out:  {type: 'AudioOut', x: 8, y: 0},
  }
  const connections = [con('math', 'signal', 'out', 'audio')]

  for (const [side, type] of [['x', xType], ['y', yType]]) {
    if (!type) continue
    const {port, ...cfg} = SOURCE[type]
    components[`src${side}`] = {...cfg, x: 0, y: side == 'x' ? 0 : 4}
    connections.push(con(`src${side}`, port, 'math', side))
  }

  const e = new Engine()
  await e.load({components, connections})
  e.run(blocks)

  return {e, math: e.graph.components.get('math'),
    srcx: e.graph.components.get('srcx'), srcy: e.graph.components.get('srcy')}
}


const typeOf = cfg => cfg._type ?? cfg.type

// The buffers are f32, so what is expected is the f32 round of the product --
// the difference against the f64 one is 1e-7 on a signal this size
const isnt = (got, want) => got !== Math.fround(want)


console.log('Type resolution')

for (const [x, y, want] of [
  ['audio',  'signal', 'audio'],     // stereo against a mono envelope
  ['signal', 'audio',  'audio'],     // ...and the same the other way round
  ['audio',  'audio',  'audio'],
  ['signal', 'signal', 'signal'],
  ['scalar', 'scalar', 'scalar'],
  ['audio',  'scalar', 'audio'],
  ['scalar', 'signal', 'signal'],
  ['audio',  null,     'audio'],     // an unwired side does not narrow it
  [null,     'audio',  'audio'],
  [null,     null,     'signal'],    // nothing wired: the declared fallback
]) {
  const {math} = await run(x, y)
  const got    = typeOf(math.config.outputs.signal)

  check(`${String(x).padEnd(6)} . ${String(y).padEnd(6)} -> ${want}`,
    got == want && typeOf(math.config.inputs.x) == (x ?? 'signal') &&
    typeOf(math.config.inputs.y) == (y ?? 'signal'), got)
}


console.log('\nStereo against mono')
{
  const {math, srcx, srcy} = await run('audio', 'signal')
  const out = math.outputs.signal[0]
  const nz  = srcx.outputs.audio[0]
  const lfo = srcy.outputs.freq[0]

  let bad = 0, same = 0
  for (let ch = 0; ch < 2; ch++)
    for (let s = 0; s < 128; s++) {
      if (isnt(out[ch][s], nz[ch][s] * lfo[s])) bad++
      if (ch && out[0][s] == out[1][s]) same++
    }

  check('every sample is its own channel times the mono side', !bad, `${bad} off`)
  check('the channels stay apart', same < 4, `${same}/128 equal`)
}


console.log('\nMono against stereo')
{
  const {math, srcx, srcy} = await run('signal', 'audio')
  const out = math.outputs.signal[0]
  const lfo = srcx.outputs.freq[0]
  const nz  = srcy.outputs.audio[0]

  let bad = 0
  for (let ch = 0; ch < 2; ch++)
    for (let s = 0; s < 128; s++)
      if (isnt(out[ch][s], lfo[s] * nz[ch][s])) bad++

  check('the mono side runs against each channel', !bad, `${bad} off`)
}


console.log('\nNarrower shapes')
{
  const {math, srcx, srcy} = await run('signal', 'signal', '+')
  const out = math.outputs.signal[0]
  const bad = out.some ? 0 : 1

  let off = 0
  for (let s = 0; s < 128; s++)
    if (isnt(out[s], srcx.outputs.freq[0][s] + srcy.outputs.freq[0][s])) off++

  check('a signal pair is one buffer per voice', !bad && out.length == 128)
  check('and holds the sum', !off, `${off} off`)
}

{
  const {math} = await run('scalar', 'scalar', '+')
  check('a scalar pair is one value per voice',
    Math.abs(math.outputs.signal[0] - 1) < 1e-9, math.outputs.signal[0])
}


console.log('\nThe op table')
{
  const m = new MathComp()
  check('atan2 takes both operands',
    m.op('atan2', 1, 2) == Math.atan2(1, 2), m.op('atan2', 1, 2))

  // A stereo VCA is the reason for all of this; check it end to end
  const {e} = await run('audio', 'signal', 'x', 4)
  const buf = e.block()
  check('the engine output is stereo',
    buf[0].some((v, i) => v != buf[1][i]))
}


console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
