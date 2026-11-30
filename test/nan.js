// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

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
import {installGlobals, Engine, summarize} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

// A stack detuned through a divide, so a spread value of 0 divides by zero
const graph = values => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ns:   {type: 'NoteSplit', x: 2, y: 4},
    stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
    spr:  {type: 'VoiceSpread', x: 4, y: 8,
      data: {mode: 'free', bipolar: false, values}},
    math: {type: 'Math', x: 8, y: 8, inputs: {op: {value: '÷'}}},
    nj:   {type: 'NoteJoin', x: 10, y: 4},
    ph:   {type: 'PhaseGen', x: 12, y: 0},
    ws:   {type: 'Waveshaper', x: 16, y: 0, inputs: {mode: {value: 'sine'}}},
    vsum: {type: 'VoiceSum', x: 20, y: 0},
    dly:  {type: 'Delay', x: 24, y: 0, inputs: {feedback: {value: 0.5}}},
    out:  {type: 'AudioOut', x: 28, y: 0},
  },
  connections: [
    con('midi', 'note', 'ns', 'note'),
    con('ns', 'freq', 'stk', 'signal'),
    con('stk', 'signal', 'math', 'x'),
    con('spr', 'signal', 'math', 'y'),
    con('math', 'signal', 'nj', 'freq'),
    con('midi', 'note', 'nj', 'gate'),
    con('nj', 'note', 'ph', 'note'),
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


// A port can also be poisoned on the way IN, which is a different bug: the
// component named is the one that read it, and its DSP is blameless.
//
// `offset` with no depth is the one that turned up.  The control's dialog shows
// an unset depth as a placeholder 0, so a port sits in a mode whose depth is
// missing, and `base + signal * undefined` was NaN for every sample of the
// block -- the ADSR downstream was named for a number the transfer handed it.
{
  const e = new Engine()
  await e.load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'sine'}}},
      env:  {type: 'ADSREnvelope', x: 12, y: 0,
        inputs: {decay: {modMode: 'offset'}}},
      out:  {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      con('midi', 'note', 'ph', 'note'), con('midi', 'note', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'), con('ws', 'signal', 'env', 'audio'),
      con('midi', 'note', 'env', 'gate'), con('midi', 'note', 'env', 'decay'),
      con('env', 'audio', 'out', 'audio'),
    ],
  })

  e.noteOn(60)
  e.ctx.debug = false     // the eager check is the same job by another route
  const s = summarize(e.run(20))
  const env = e.graph.components.get('env')

  check('a mode with no depth does not poison the port',
    !s.nan && e.graph.findBad() === null, `${s.nan} bad`)

  // ...and it is the depth that is missing, not the modulation that is broken:
  // no depth means the signal does not move it, so the knob's own value stands
  check('...it holds the value the control shows',
    Math.abs(env.inputs.decay[0][0] - env.config.inputs.decay.value) < 1e-6,
    `${env.inputs.decay[0][0]}`)

  // Should one arrive on an input anyway, that is what the report has to say --
  // the consumer's own output is bad too, and naming that sends you reading DSP
  // which did exactly what it was told
  for (const vo of [0]) env.inputs.decay[vo].fill(NaN)
  const bad = e.graph.findBad()

  check('a port poisoned on the way in names the input',
    bad?.id === 'env' && bad?.port === 'decay' && bad?.input === true,
    bad ? `${bad.id}.${bad.port}${bad.input ? ' (input)' : ''}` : 'nothing found')
}


// An FM depth of a kilohertz is ordinary, and it used to stop the oscillator
// dead: `Math.pow(2, fmSig)` overflows a little past 2^1023, and the
// exponential term was computed even at `fmMode` 0, where `0 * Infinity` is
// NaN.  The phase is an accumulator, so it froze there for every block after.
{
  const {driver} = await import('./lib/driver.js')
  const BLOCK    = 128

  const span = b => {
    let lo = b[0], hi = b[0]
    for (const x of b) {lo = Math.min(lo, x); hi = Math.max(hi, x)}
    return hi - lo
  }

  for (const fm of [1000, 1023, 4000]) {
    const d = await driver('PhaseGen', {freq: 440, fmMode: 0, fm, sync: 0})
    d.ctx.phase = new Float32Array(BLOCK)
    d.comp.process(d.inputs, d.outputs, d.ctx)

    check(`linear FM of ${fm}Hz keeps a PhaseGen running`,
      0.5 < span(d.outputs.phase[0][0]))
  }

  // One non-finite block, then a clean input for ever after
  const d = await driver('PhaseGen', {freq: 440, fmMode: 0, fm: 0, sync: 0})
  d.ctx.phase = new Float32Array(BLOCK)

  let ran = true
  for (let b = 0; b < 6; b++) {
    d.set('fm', b == 1 ? Infinity : 0)
    d.comp.process(d.inputs, d.outputs, d.ctx)
    if (1 < b) ran = ran && 0.5 < span(d.outputs.phase[0][0])
  }

  check('a Phase Gen survives one non-finite block', ran)
}


done('nan')
