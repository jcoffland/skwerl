// The Waveshaper's unison stack, against the Wavetable's.
//
// The two share algo/unison.js, so the claim is not that each is plausible on
// its own -- it is that they AGREE.  What is checked is the layout they both
// read (identical by construction, so a copy of the formula could not catch a
// disagreement) and then the properties the shared code is responsible for:
// the stack is level, a count that moves does not click, and a stack of one is
// exactly the plain reader it always was.
//
//   test/build.sh && node test/wsunison.js
import {installGlobals, WORK} from './harness.js'
import {driver} from './driver.js'
import {join} from 'path'

await installGlobals()

const {UNISON_MAX, lanesFor, MAX, cents} =
  await import(join(WORK, 'algo/unison.js'))

const BLOCK = 128
const RATE  = 48000
const HZ    = 220

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

// The phase bus is an f32 buffer, so what the component reads is the ROUNDED
// ramp.  Anything reproducing its arithmetic has to round the same way: the
// polyBLEP divides by the increment, and an f32 epsilon on a phase comes back
// out of that division 200x bigger -- 1.3e-5 on the residual, which is far
// enough above f32 noise to read as a real disagreement.
const ramp = (ch, s, b) => Math.fround((HZ * (b * BLOCK + s) / RATE) % 1)

const ws = (vals, opts) => driver('Waveshaper',
  {detune: 25, width: 0.5, smooth: 1, bipolar: 1, mode: 'saw', ...vals},
  {audio: 'phase', out: 'signal', ...opts})

const wt = (vals, opts) => driver('Wavetable',
  {detune: 25, width: 0.5, smooth: 1, bipolar: 1, index: 0, ...vals},
  {audio: 'phase', out: 'signal', ...opts})

const slope = (out, from, to) => {
  let m = 0
  for (let i = Math.max(1, from); i < to; i++)
    m = Math.max(m, Math.abs(out[i] - out[i - 1]))
  return m
}

const peak = (out, from, to) => {
  let m = 0
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(out[i]))
  return m
}

const rms = (out, from, to) => {
  let s = 0
  for (let i = from; i < to; i++) s += out[i] * out[i]
  return Math.sqrt(s / (to - from))
}


console.log('\nWaveshaper unison: the layout is the Wavetable\'s')
{
  for (const spread of ['even', 'center', 'random', 'octave', 'fifth']) {
    const a = await ws({unison: 7, spread})
    const b = await wt({unison: 7, spread})
    a.run(1, ramp)
    b.run(1, ramp)

    const la = a.comp.uni.at(0)
    const lb = b.comp.uni.at(0)
    let worst = 0

    for (let u = 0; u < lanesFor(7); u++)
      worst = Math.max(worst, Math.abs(la.ratio[u] - lb.ratio[u]),
        Math.abs(la.gl[u] - lb.gl[u]), Math.abs(la.gr[u] - lb.gr[u]),
        Math.abs(la.off[u] - lb.off[u]))

    check(`${spread}: same ratios, gains and phases`, worst == 0,
      `worst ${worst.toExponential(1)}`)
  }
}


console.log('\nWaveshaper unison: a stack of one is the plain reader')
{
  // At unison 0 the stack path is skipped entirely, so what comes out has to
  // be exactly what the reader alone produces -- computed here from the
  // component's own `_sample` over the phase that was fed in.  That is what
  // lets the cheap path stay for the patches that never stack.
  const N = 40

  for (const mode of ['sine', 'triangle', 'saw', 'square']) {
    const d   = await ws({unison: 0, mode, pw: 0.5})
    const out = d.run(N, ramp)
    let lp = 0, worst = 0

    for (let b = 0; b < N; b++)
      for (let s = 0; s < BLOCK; s++) {
        const p  = ramp(0, s, b)
        let dt   = p - lp
        if (dt < 0) dt += 1
        lp = p

        const want = d.comp._sample(mode, p, 0.5, true, dt < 0.5 ? dt : 0)
        worst = Math.max(worst, Math.abs(out[0][b * BLOCK + s] - want))
      }

    check(`${mode}: unison 0 is the reader alone`, worst < 1e-6,
      `worst ${worst.toExponential(1)}`)
  }
}


console.log('\nWaveshaper unison: each lane runs at its own rate')
{
  // Every lane's polyBLEP residual is sized off ITS increment -- the master's
  // times the lane's ratio -- because that is the rate its edges are moving
  // at.  Checked against BOTH candidate implementations rather than
  // spectrally: the output has to match the per-lane increment exactly and be
  // clearly wrong against the shared one.
  //
  // A spectral test cannot do this job here.  'octave' spreads lanes DOWN as
  // well as up, so a 220Hz stack has a 110Hz lane in it whose harmonics land
  // between the fundamental's -- energy at 330Hz is that lane, not aliasing,
  // and an oracle that calls it aliasing fails a correct stack.
  const N = 24
  const d = await ws({unison: 1, detune: 40, phspread: 0, width: 0,
    mode: 'saw'})

  const out = d.run(N, ramp)
  const l   = d.comp.uni.at(0)
  const n   = l.en

  const expect = perLane => {
    const uph = new Float64Array(n)
    const got = new Float64Array(N * BLOCK)
    let lp = 0

    for (let b = 0; b < N; b++)
      for (let s = 0; s < BLOCK; s++) {
        const p = ramp(0, s, b)
        let dt  = p - lp
        if (dt < 0) dt += 1
        lp = p

        let acc = 0

        for (let u = 0; u < n; u++) {
          const ldt = dt * l.ratio[u]
          uph[u] = (uph[u] + ldt) % 1

          acc += d.comp._sample('saw', uph[u], 0.5, true,
            (perLane ? ldt : dt) < 0.5 ? (perLane ? ldt : dt) : 0) * l.eg[u]
        }

        got[b * BLOCK + s] = acc
      }

    let worst = 0
    for (let i = BLOCK; i < N * BLOCK; i++)
      worst = Math.max(worst, Math.abs(out[0][i] - got[i]))

    return worst
  }

  const mine   = expect(true)
  const shared = expect(false)

  check('matches a per-lane increment', mine < 1e-6,
    `worst ${mine.toExponential(1)}`)
  check('...and not the master\'s', 1e-4 < shared,
    `off by ${shared.toExponential(1)}`)
}


console.log('\nWaveshaper unison: the stack is level across the range')
{
  // 1/sqrt(n) is right for lanes that are INCOHERENT, which detuned lanes
  // become.  What must not happen is the level walking up or down with the
  // count.
  const at = async unison => {
    const d = await ws({unison, detune: 20})
    return rms(d.run(200, ramp)[0], 8192, 25600)
  }

  const one = await at(0)

  for (const unison of [1, 3, 7, 15, 31]) {
    const got = await at(unison)
    const db  = 20 * Math.log10(got / one)

    check(`${lanesFor(unison)} lanes within 3dB of one`, Math.abs(db) < 3,
      `${db.toFixed(2)}dB`)
  }
}


console.log('\nWaveshaper unison: a lane count that moves steps nothing')
{
  const AT = 300
  const N  = 400
  const W  = 32 * BLOCK

  for (const [from, to] of [[3, 4], [3, 2], [0, 1], [1, 0], [7, 8], [15, 0]]) {
    const d   = await ws({unison: from, phspread: 0})
    const out = d.run(N, ramp, b => {if (b == AT) d.set('unison', to)})
    const at  = AT * BLOCK

    const ref = Math.max(slope(out[0], at - W, at),
      slope(out[0], at + 40 * BLOCK, at + 40 * BLOCK + W))
    const now = slope(out[0], at, at + 16)

    check(`${lanesFor(from)} -> ${lanesFor(to)} lanes`, now < ref * 1.5,
      `${now.toFixed(3)} against the waveform's own ${ref.toFixed(3)}`)
  }
}


console.log('\nWaveshaper unison: the onset is spread, not stacked')
{
  const onset = async vals => {
    const d = await ws({unison: UNISON_MAX, detune: 18, ...vals})
    return peak(d.run(32, ramp)[0], 0, 32 * BLOCK)
  }

  const stacked = await onset({phspread: 0})
  const spread  = await onset({})

  check('starting them together is sqrt(n) hot', 4 < stacked / spread,
    `${stacked.toFixed(2)} against ${spread.toFixed(2)}`)
  check('...and the default is not that', spread < 1.5,
    `peak ${spread.toFixed(2)}`)
}


console.log(`\nwsunison: ${failed ? `${failed} FAILED` : 'all ok'}`)
process.exit(failed ? 1 : 0)
