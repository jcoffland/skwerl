// Modulation modes: what a connected signal does to a port that has a control
// (see BufferEngine.modeOf and _span).
//
//   node test/modes.js
//
// Run test/build.sh first.  The scaler is asked directly rather than through a
// graph: what a mode means is a mapping from one signal value to one port
// value, and a graph around it would only add ways to be wrong about which
// port was read.  test/curve.js separately holds the block form to this one.
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: BufferEngine} = await import(join(WORK, 'engine/BufferEngine.js'))
const {default: AudioComponent} =
  await import(join(WORK, 'engine/AudioComponent.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const be = new BufferEngine({voices: []})

// The port specs these run against, as the components declare them
const PAN   = {type: 'signal', min: -1,  max: 1,   default: 0}
const GAIN  = {type: 'signal', min: -60, max: 20,  default: 0, rest: -60}
const LIN   = {type: 'signal', min: 0,   max: 1,   default: 0}
const CUT   = {type: 'signal', min: 20,  max: 20000, scale: 'log', default: 1000}

// What the port ends up at for `signal`, with the control set to `value`
const at = (spec, mode, value, signal, mod) =>
  be._scaler({...spec, modMode: mode, value, mod}).one(signal)

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol


console.log('raw: the wire itself, in the port\'s own units')
check('the control is ignored', near(at(PAN, 'raw', 0.5, -0.25), -0.25))
check('...and the range still clamps', near(at(CUT, 'raw', 1000, -1), 20))
check('a port with no mode set is raw',
  near(at(PAN, undefined, 0.5, -0.25), -0.25))


console.log('\noffset: the control moves by up to the depth')
check('no signal leaves it where it is set',
  near(at(PAN, 'offset', 0.5, 0, 1), 0.5))
check('a full depth reaches the top',    near(at(PAN, 'offset', 0, 1, 1), 1))
check('...and the bottom',               near(at(PAN, 'offset', 0, -1, 1), -1))
// A depth is a fraction of the TRAVEL, so half of one on a pan is the whole
// right half of it -- which is why this one is asked of a 0..1 port
check('half a depth reaches half the travel',
  near(at(LIN, 'offset', 0, 1, 0.5), 0.5))
check('...which on a pan is hard right',  near(at(PAN, 'offset', 0, 1, 0.5), 1))
check('a negative depth runs backwards', near(at(PAN, 'offset', 0, 1, -1), -1))
check('past the end clamps',             near(at(PAN, 'offset', 0.5, 1, 1), 1))


console.log('\nscale: the control is what a full signal is worth')
check('a centred pan is frozen',       near(at(PAN, 'scale', 0, 1), 0))
check('...whatever the signal does',   near(at(PAN, 'scale', 0, -1), 0))
check('panned right, +1 reaches it',   near(at(PAN, 'scale', 0.5, 1), 0.5))
check('...and -1 mirrors it',          near(at(PAN, 'scale', 0.5, -1), -0.5))
check('...and 0 rests at centre',      near(at(PAN, 'scale', 0.5, 0), 0))
check('half a signal is half way',     near(at(PAN, 'scale', 0.5, 0.5), 0.25))

check('a gain rests at silence, not unity', near(at(GAIN, 'scale', -6, 0), -60))
check('...and a full signal is what it is set to',
  near(at(GAIN, 'scale', -6, 1), -6))
check('...half way in dB, which is the fader\'s taper',
  near(at(GAIN, 'scale', -6, 0.5), -33))

check('a 0..1 gain sweeps from 0',     near(at(LIN, 'scale', 0.5, 0), 0))
check('...to what it is set to',       near(at(LIN, 'scale', 0.5, 1), 0.5))

check('a log port sweeps from its floor', near(at(CUT, 'scale', 1000, 0), 20))
check('...to what it is set to',   near(at(CUT, 'scale', 1000, 1), 1000, 1e-3))

// Geometric, so half the signal lands on the geometric middle -- of the
// SHIFTED range, since `log` offsets by 1 so that a min of 0 still leaves a
// ratio (see portCurve).  A `ratio` port has no shift, and is checked below.
check('...geometrically, not linearly',
  near(at(CUT, 'scale', 1000, 0.5), Math.sqrt(21 * 1001) - 1, 0.01))

const RATIO = {type: 'signal', min: 1, max: 1024, scale: 'ratio', default: 1}
check('a ratio port is geometric outright',
  near(at(RATIO, 'scale', 1024, 0.5), 32, 1e-3))

check('the signal clamps, so it cannot overshoot',
  near(at(LIN, 'scale', 0.5, 2), 0.5))


// A mode only lasts as long as the component holds it.  Stopping and playing
// builds every component again from its config, so anything the constructor
// does not copy across comes back in whatever mode the fallback picks -- which
// for a port carrying a depth is `offset`, on top of where the control is set.
console.log('\nrebuilt from a config, as a stop and play does')
{
  const ctx  = makeCtx(48000, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.mono      = {voices: ctx.voices}

  const port = {value: -6, mod: 0.5, modMode: 'scale'}
  const comp = new AudioComponent('c',
    {type: 'Console', inputs: {gain0: port}}, ctx)
  const cfg  = comp.config.inputs.gain0

  check('the mode survives',  cfg.modMode == 'scale', cfg.modMode)
  check('...and the value',   cfg.value == -6,        cfg.value)
  check('...and the depth',   cfg.mod == 0.5,         cfg.mod)
  check('so it still scales', near(be._scaler(cfg).one(0), -60))
}


console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed')
process.exit(failed ? 1 : 0)
