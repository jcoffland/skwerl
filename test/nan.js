// No component may put a NaN in the bus -- and if one does, the engine has to
// say which.
//
//   node test/nan.js
//
// Run test/build.sh first.  This is the dim-wav-org-2 failure: a Voice Spread
// value of 0 into a Math divide gave Infinity (not NaN, so the guard there let
// it by), PhaseGen integrated it into a NaN, and the NaN stayed in the phase
// accumulator for ever -- moving the value back off zero did not bring the
// audio back, and nothing said why.
import {installGlobals, Engine, summarize} from './harness.js'

await installGlobals()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

// A stack detuned through a divide, so a spread value of 0 divides by zero
const graph = values => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
    spr:  {type: 'VoiceSpread', x: 4, y: 8,
      data: {mode: 'free', bipolar: false, values}},
    math: {type: 'Math', x: 8, y: 8, inputs: {op: {value: '÷'}}},
    ph:   {type: 'PhaseGen', x: 12, y: 0},
    ws:   {type: 'Waveshaper', x: 16, y: 0, inputs: {mode: {value: 'sine'}}},
    vsum: {type: 'VoiceSum', x: 20, y: 0},
    dly:  {type: 'Delay', x: 24, y: 0, inputs: {feedback: {value: 0.5}}},
    out:  {type: 'AudioOut', x: 28, y: 0},
  },
  connections: [
    con('midi', 'freq', 'stk', 'signal'),
    con('stk', 'signal', 'math', 'x'),
    con('spr', 'signal', 'math', 'y'),
    con('math', 'signal', 'ph', 'freq'),
    con('midi', 'gate', 'ph', 'gate'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'vsum', 'audio'),
    con('vsum', 'audio', 'dly', 'audio'),
    con('dly', 'audio', 'out', 'audio'),
  ],
})

const load = async values => {
  const e = new Engine()
  await e.load(graph(values))
  e.noteOn(60)
  return e
}


// Divide by zero, the whole point
{
  const e = await load([0.5, 0, 0.7, 1])
  const s = summarize(e.run(40))

  check('a divide by zero leaves the bus clean', !s.nan, `${s.nan} bad`)
  check('...and the other voices still sound', 0.01 < s.peak[0],
    s.peak[0].toFixed(4))

  // Infinity, not NaN: this is the sample the old guard let through
  const m = e.graph.components.get('math').outputs.signal
  check('...the divide itself answers with a number',
    [0, 1, 2, 3].every(v => isFinite(m[v][0])),
    [0, 1, 2, 3].map(v => m[v][0].toFixed(1)).join(' '))

  // The phase accumulator is what used to latch it
  const ph = e.graph.components.get('ph').comp.phase
  check('...and the phase accumulator did not latch',
    [...ph].every(isFinite), [...ph].map(p => p.toFixed(3)).join(' '))
}


// Taking the zero away has to bring the audio back.  It did not before: the
// input recovered and every accumulator downstream stayed NaN.
{
  const e = await load([0.5, 0, 0.7, 1])
  e.run(20)
  e.edit('spr', [['set', ['data', 'values'], [0.5, 0.25, 0.7, 1]]])
  const s = summarize(e.run(40))

  check('fixing the value brings the audio back', !s.nan && 0.01 < s.peak[0],
    `${s.nan} bad, peak ${s.peak[0].toFixed(4)}`)
}


// Should a component write one anyway, the engine names it -- the one that
// wrote it, not the first thing downstream to go bad with it.
{
  const e = await load([0.5, 0.25, 0.7, 1])
  const math = e.graph.components.get('math')

  math.comp.process = (inputs, outputs, ctx) => {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) outputs.signal[vo].fill(NaN)
  }

  // The eager per-block check is the same job by another route, and under
  // DEBUG it throws the moment this NaN lands -- before findBad() gets a look.
  // What is under test here is the scan that ships, so run without it.
  e.ctx.debug = false
  e.run(2)
  const bad = e.graph.findBad()

  check('a bad buffer is traced to what wrote it',
    bad?.id === 'math' && bad?.port === 'signal',
    bad ? `${bad.id}.${bad.port}` : 'nothing found')

  // ...and a clean graph reports nothing, however hard it is looked at
  const clean = await load([0.5, 0.25, 0.7, 1])
  clean.run(10)
  check('...and a clean one is not accused', clean.graph.findBad() === null)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nNaN traps ok')
process.exit(failed ? 1 : 0)
