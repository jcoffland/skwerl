// The `mute` input on ADSR and Curve: silencing a voice that is still sounding,
// which a gate alone cannot say.  A closed hat cutting an open one.
//
//   node test/choke.js
//
// Run test/build.sh first.  What is checked is the shape of the fade and what
// it leaves behind:
//
//  - a mute reaches silence in CHOKE_SEC and stays there
//  - it is a RAMP, so nothing steps by more than a fade's worth in one sample
//  - a choked voice is idle, so the pool gets it back
//  - a pulse shorter than the ramp ducks the note and lets it come back
//  - nothing is wired: bit-identical to the code that had no mute at all
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: ADSREnvelope} =
  await import(join(WORK, 'audio/ADSREnvelope.js'))
const {default: Curve}        = await import(join(WORK, 'audio/Curve.js'))
const {CHOKE_SEC}             = await import(join(WORK, 'algo/Choke.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE  = 48000
const BLOCK = 128

const mk     = () => new Float32Array(BLOCK)
const signal = (v, wired = true) => Object.assign(
  [Float32Array.from(new Array(BLOCK).fill(v))], {connected: wired})
// A steady 1 to be gated, so the output IS the envelope
const audio  = () => Object.assign(
  [[Float32Array.from(new Array(BLOCK).fill(1)),
    Float32Array.from(new Array(BLOCK).fill(1))]], {connected: true})


function setup(Klass, inputs) {
  const ctx = makeCtx(RATE, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(120 / (60 * RATE))
  ctx.bpm.fill(120)

  return {ctx, comp: new Klass(ctx), outputs: {audio: [[mk(), mk()]],
    env: [mk()]}, inputs}
}


// Run `blocks`, collecting every sample of `env` and whether the voice was
// held live.  `set` is called with the block index, for moving the gates.
function run(s, blocks, set = () => {}) {
  const env  = []
  const live = []

  for (let b = 0; b < blocks; b++) {
    set(b, s)
    s.ctx.voices[0].live = false
    s.comp.process(s.inputs, s.outputs, s.ctx)
    env.push(...s.outputs.env[0])
    live.push(!!s.ctx.voices[0].live)
    s.ctx.time += BLOCK / RATE
  }

  return {env, live}
}


const adsr = (mute = 0, wired = true) => setup(ADSREnvelope, {
  audio: audio(),
  gate:  signal(1),
  mute:  signal(mute, wired),
  // A long flat note: sustain 1 with no decay, so anything that moves is the
  // choke and nothing else
  attack: signal(0), decay: signal(0), sustain: signal(1), release: signal(1),
})

// A curve is its own envelope, so the shape has to be flat for the same reason.
// `trigger` rather than `loop`: only the finite modes hold a voice live, so it
// is the mode where a choke has a voice to release.  A minute-long cycle means
// the run never leaves the first point of it.
const flat = pts => {
  const c = setup(Curve, {
    timebase: 'Sec', play: 'trigger',
    audio: audio(), gate: signal(1), mute: signal(0, false),
    phase: signal(0, false), rate: signal(60),
    bipolar: Object.assign(Float32Array.from([0]), {connected: false}),
  })
  c.comp.onEdit({data: {frames: [{kind: 'spline', points: pts}]}})
  return c
}

const curve = (mute = 0, wired = true) => {
  const c = flat([{t: 0, v: 1, c: 0}, {t: 1, v: 1, c: 0}])
  c.inputs.mute = signal(mute, wired)
  return c
}

// Where the ramp should land, and the most one sample may move
const RAMP = Math.round(CHOKE_SEC * RATE)
const STEP = 1 / RAMP


for (const [name, mk] of [['adsr', adsr], ['curve', curve]]) {
  // Silent by the end of the ramp, and still silent after it
  {
    const {env} = run(mk(1), 8)
    const ms = (CHOKE_SEC * 1000).toFixed(0)
    check(`${name}: mute reaches silence in ${ms} ms`,
      env.slice(RAMP + 1).every(v => !v),
      `at ${RAMP} = ${env[RAMP].toExponential(1)}`)
    check(`${name}: nothing before the ramp is out`, 0 < env[RAMP - 2])
  }

  // A ramp, not a cut.  Half a sample of slack for the f32 arithmetic.
  {
    const {env} = run(mk(1), 8)
    let worst = 0
    for (let i = 1; i < env.length; i++)
      worst = Math.max(worst, Math.abs(env[i] - env[i - 1]))

    check(`${name}: fades rather than steps`, worst <= STEP * 1.5,
      `worst step ${worst.toExponential(2)} vs ${STEP.toExponential(2)}`)
  }

  // Once it is out, the voice is nobody's.  Held live on the way there, or the
  // check passes on a voice that was never held in the first place.
  {
    const {live} = run(mk(1), 8)
    check(`${name}: a choked voice is released`, live[0] && !live.at(-1),
      `live ${live[0]} -> ${live.at(-1)}`)
  }

  // Shorter than the ramp: a duck, and the note carries on
  {
    const s = mk(0)
    const {env} = run(s, 8, (b, s) => s.inputs.mute = signal(b == 2 ? 1 : 0))
    const dip = Math.min(...env.slice(2 * BLOCK, 3 * BLOCK))

    check(`${name}: a pulse under the ramp only ducks`, 0 < dip && dip < 0.5,
      `dip to ${dip.toFixed(3)}`)
    check(`${name}: ...and the note comes back`,
      0.999 < env.at(-1) && env.at(-1) <= 1)
  }

  // Nothing wired is the code that had no mute at all
  {
    const a = run(mk(0, false), 8).env
    const b = run(mk(1, false), 8).env   // a value nothing reads
    check(`${name}: unwired mute changes nothing`,
      a.every((v, i) => v === b[i] && v === 1))
  }
}


// A gate held through a choke does NOT come back: the ramp ran out, so the note
// is over and only a new edge starts another.  That is what a choke means.
{
  const s = adsr(0)
  const {env} = run(s, 12, (b, s) => s.inputs.mute = signal(2 <= b && b < 6))
  check('adsr: a note choked out stays out', !env.at(-1))
}

// ...and a fresh edge starts it again
{
  const s = adsr(0)
  const {env} = run(s, 16, (b, s) => {
    s.inputs.mute = signal(2 <= b && b < 6)
    s.inputs.gate = signal(b < 8 ? 1 : b < 10 ? 0 : 1)
  })
  check('adsr: a new gate edge starts it again', 0.999 < env.at(-1))
}


console.log(failed ? `\n${failed} check(s) failed` : '\nall ok')
process.exit(failed ? 1 : 0)
