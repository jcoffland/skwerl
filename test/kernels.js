// The WASM kernels against the JS they replace, in dB.
//
//   node test/kernels.js
//
// A SIMD kernel cannot be checked for sample equality the way the rest of the
// engine is -- it works in f32 with a fixed-point phase where the JS path uses
// f64 -- so it is held to a tolerance instead, and the tolerance is the test.
// See docs/Engine_Architecture.md on why that is a deliberate trade.
import {installGlobals, Engine, WORK} from './harness.js'
import {ALL} from './graphs.js'
import {join} from 'path'

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))

await installGlobals()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// The same graph with the kernel on and off.  Turning the module off is what
// a browser without SIMD looks like, so this covers the fallback too.
async function both(blocks, script) {
  const saved = WaveKernel.module

  const withK = new Engine()
  await withK.load(ALL.unison())
  const a = withK.run(blocks, script)

  WaveKernel.attach(null)
  const withoutK = new Engine()
  await withoutK.load(ALL.unison())
  const b = withoutK.run(blocks, script)
  WaveKernel.attach(saved)

  const used = withK.graph.components.get('wt').comp.kernel
  const none = withoutK.graph.components.get('wt').comp.kernel
  return {a, b, used, none}
}


const dB = (a, b) => {
  let err = 0, peak = 0

  for (let ch = 0; ch < a.length; ch++)
    for (let i = 0; i < a[ch].length; i++) {
      err  = Math.max(err, Math.abs(a[ch][i] - b[ch][i]))
      peak = Math.max(peak, Math.abs(b[ch][i]))
    }

  return peak ? 20 * Math.log10(err / peak) : -Infinity
}


check('the kernel is built and loads', !!WaveKernel.module)

// One block, before any phase difference has had time to accumulate.  This is
// the tight one: a structural mistake shows here, where the long run below
// would hide it under the drift it is meant to bound.
{
  const {a, b, used, none} = await both(6, {0: e => e.noteOn(48)})
  const d = dB(a, b)

  check('the component uses it, and drops it when absent', !!used && !none)
  check('...and a fresh note matches the JS reader', d < -100, `${d.toFixed(1)} dB`)
}

// Held notes, long enough for the fixed-point phase to settle into its offset
// from the f64 one.  The point is that it SETTLES -- an unbounded drift would
// blow through this.
{
  const {a, b} = await both(900, {2: e => {e.noteOn(48); e.noteOn(55)}})
  const d = dB(a, b)
  check('...and 2.4s of held notes stays bounded', d < -70, `${d.toFixed(1)} dB`)
}


// Every spread against every stack size.  This is the one that matters: the
// unbounded `octave` and `fifth` spreads put lanes 31 octaves up, where the
// phase increment is past what an f32 can carry a fraction of, and the kernel
// went its own way from the JS reader -- by 11 dB at a full stack.  A sweep
// over `even` alone never saw it.
{
  const one = (spread, knob) => ({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      wt:   {type: 'Wavetable', x: 8, y: 0, inputs: {unison: {value: knob},
        detune: {value: 18}, width: {value: 0.8}, phspread: {value: 0.4},
        spread: {value: spread}, index: {value: 0.35}}},
      vsum: {type: 'VoiceSum', x: 14, y: 0},
      out:  {type: 'AudioOut', x: 18, y: 0},
    },
    connections: [
      con('midi', 'freq', 'ph', 'freq'), con('midi', 'gate', 'ph', 'gate'),
      con('midi', 'gate', 'wt', 'gate'), con('ph', 'phase', 'wt', 'phase'),
      con('wt', 'signal', 'vsum', 'audio'), con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  let worst = -Infinity, at = ''

  for (const spread of ['even', 'center', 'random', 'octave', 'fifth'])
    for (const knob of [1, 3, 7, 15, 23, 31]) {
      const saved = WaveKernel.module
      const script = {2: e => e.noteOn(48)}

      const w = new Engine()
      await w.load(one(spread, knob))
      const a = w.run(40, script)

      WaveKernel.attach(null)
      const j = new Engine()
      await j.load(one(spread, knob))
      const b = j.run(40, script)
      WaveKernel.attach(saved)

      const d = dB(a, b)
      if (worst < d) {worst = d; at = `${spread} at ${knob * 2 + 1} lanes`}
    }

  check('every spread and stack size tracks the JS reader', worst < -70,
    `worst ${worst.toFixed(1)} dB (${at})`)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nkernels ok')
process.exit(failed ? 1 : 0)
