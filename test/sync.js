// Sync Phase: the transport-locked phase producer.  Driven directly, with its
// own transport, so the phase can be read sample by sample -- what a modulated
// rate does to it is invisible in a mix and obvious here.
//
// The Waveshaper's polyBLEP increment is checked here too: a reset is what
// makes it read a jump as a rate.
//
//   test/build.sh && node test/sync.js
import {readFileSync} from 'fs'
import {join}         from 'path'
import {driver}       from './driver.js'
import {WORK}         from './harness.js'

const w = p => join(WORK, p)
const {default: libraries, expandRefs} = await import(w('engine/Libraries.js'))
const {normalizeCompound}              = await import(w('engine/Compound.js'))
const {hoistConfig}                    = await import(w('engine/CompoundMap.js'))

const BLOCK = 128
const RATE  = 48000
const BPM   = 120

// Beats per sample.  Rounded to float32 because that is what ctx.bps holds and
// what the component accumulates: an f64 one here drifts a few ULPs inside a
// block, which is enough to miss an exact match against the closed form.
const BPS = Math.fround(BPM / 60 / RATE)

// The phase bus is float32, so a step read off it carries a rounding of this
// much.  Every bound below is one increment plus one of these.
const EPS = 1.2e-7

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// A Sync Phase with a transport: driver's ctx carries none, so bps goes in by
// hand and ctx.beat is advanced a block at a time.  The beat is ACCUMULATED
// sample by sample, as the processor accumulates it, so the beat a test works
// out for a sample is the same f64 the component saw.
async function sync(div = '1/4', rate = 1, beat0 = 0, values = {}) {
  const d = await driver('SyncPhase', {div, rate, ...values},
    {voices: values.voices ?? 1})
  d.ctx.bps  = new Float32Array(BLOCK).fill(BPS)
  d.ctx.beat = beat0

  // `rateAt(beat)` and `resetAt(beat, voice)` supply the two signals per
  // sample.  Returns channel 0's phase, the gate, and each sample's beat.
  d.play = (blocks, rateAt, resetAt) => {
    const n     = blocks * BLOCK
    const nv    = d.ctx.voices.length
    const phase = Array.from({length: nv}, () => new Float64Array(n))
    const gate  = new Float32Array(n)
    const beats = new Float64Array(n)
    let beat    = d.ctx.beat

    for (let b = 0; b < blocks; b++) {
      d.ctx.beat = beat

      for (let s = 0; s < BLOCK; s++) {
        beats[b * BLOCK + s] = beat

        for (let vo = 0; vo < nv; vo++) {
          if (rateAt)  d.inputs.rate[vo][s]  = rateAt(beat, vo)
          if (resetAt) d.inputs.reset[vo][s] = resetAt(beat, vo)
        }

        beat += BPS
      }

      d.comp.process(d.inputs, d.outputs, d.ctx)
      for (let vo = 0; vo < nv; vo++)
        phase[vo].set(d.outputs.phase[vo][0], b * BLOCK)
      gate.set(d.outputs.gate[0], b * BLOCK)
    }

    d.ctx.beat = beat
    return {phase: phase[0], voices: phase, gate, beats}
  }

  return d
}


// The largest step the phase takes, forward and backward, with a wrap unwound.
// A ramp that only ever rises has `back` at 0 and `fwd` at one increment.
function steps(phase) {
  const at = []
  let fwd = 0, back = 0

  for (let i = 1; i < phase.length; i++) {
    let d = phase[i] - phase[i - 1]
    if (d < -0.5) {d += 1; at.push(i)}     // A wrap, unwound

    if (fwd < d) fwd = d
    if (d < back) back = d
  }

  return {fwd, back, at, wraps: at.length}
}


// A rate wobbling 1..2 over a beat, and its integral in cycles
const MOD  = beat => 1.5 - 0.5 * Math.cos(beat * 2 * Math.PI)
const HIGH = 2


console.log('\nSync Phase: a static rate is the transport, closed-form')
{
  // Exactly `beat * rate / bpc`, wrapped -- what it has always been, and what
  // makes it exact after a seek and under a tempo change.
  for (const [div, bpc] of
      [['1/4', 1], ['1/16', 0.25], ['1/1', 4], ['1/8T', 0.5 * 2 / 3]])
    for (const rate of [1, 2, 0.25, 3]) {
      const d = await sync(div, rate, 137.5)
      const {phase, beats} = d.play(8)
      let worst = 0

      for (let i = 0; i < phase.length; i++) {
        const want = Math.fround((beats[i] * rate / bpc) % 1)
        const err  = Math.abs(phase[i] - want)
        if (worst < err) worst = err
      }

      check(`${div.padEnd(5)} x${String(rate).padEnd(4)} is beat * rate / bpc`,
        worst == 0, worst ? `off by ${worst.toExponential(2)}` : '')
    }
}


console.log('\nSync Phase: synced, a modulated rate holds the grid')
{
  // The default, and what it costs: the cycle is a POSITION, so a rate that
  // moves sweeps the phase both ways -- 130 beats in, at sixty times its own
  // speed.  It is exact against the closed form the whole way, which is the
  // thing being bought.
  for (const beat0 of [0, 130.25]) {
    const d = await sync('1/4', 1, beat0)
    const {phase, beats} = d.play(1024, MOD)
    let worst = 0

    for (let i = 0; i < phase.length; i++) {
      const want = Math.fround((beats[i] * Math.fround(MOD(beats[i]))) % 1)
      const err  = Math.abs(phase[i] - want)
      if (worst < err) worst = err
    }

    // How far back it goes grows with the beat: the term is beat * drate, so
    // the same modulation costs 13 increments at beat 0 and 422 at beat 130.
    const {back} = steps(phase)
    check(`from beat ${String(beat0).padEnd(8)} stays on the grid`, worst == 0,
      worst ? `off by ${worst.toExponential(2)}` : '')
    check(`from beat ${String(beat0).padEnd(8)} and does run backwards`,
      back < -EPS, `${(-back / BPS).toFixed(0)} increments at once`)
  }
}


console.log('\nSync Phase: unsynced, a modulated rate only moves forward')
{
  // The other half of the toggle: cycles elapsed is the integral of the rate,
  // so the phase advances and nothing else.
  const inc = HIGH * BPS / 1        // Biggest per-sample increment, bpc = 1

  for (const beat0 of [0, 130.25, 4096]) {
    const d = await sync('1/4', 1, beat0, {sync: 0})
    const {phase, gate, beats} = d.play(1024, MOD)
    const {fwd, back, wraps} = steps(phase)
    const from = `from beat ${String(beat0).padEnd(8)}`

    check(`${from} never steps back`, back == 0,
      back ? `${back.toExponential(2)} of a cycle` : '')
    check(`${from} steps at most one increment`, fwd <= inc + EPS,
      `${(fwd / inc).toFixed(4)} increments`)

    let want = 0
    for (const beat of beats) want += MOD(beat) * BPS
    check(`${from} wrapped ${wraps} times`, Math.abs(wraps - want) <= 1,
      `integral says ${want.toFixed(3)}`)

    let gates = 0
    for (const g of gate) if (g) gates++
    check(`${from} gate marks every wrap`, gates == wraps,
      `${gates} pulses, ${wraps} wraps`)
  }
}


console.log('\nSync Phase: sync coming back on re-locks')
{
  // Turned off, modulated, turned back on: the offset the modulation left is
  // given up at the edge, and the grid is the transport's again.
  const d = await sync('1/4', 1, 8, {sync: 0})
  d.play(512, MOD)

  // MOD again, not nothing: play() only writes the rate signal it is given, so
  // dropping it would leave the previous block's values under a new beat.
  d.set('sync', 1)
  const {phase, beats} = d.play(1, MOD)
  check('back on the transport grid',
    phase[0] == Math.fround((beats[0] * Math.fround(MOD(beats[0]))) % 1),
    phase[0].toFixed(6))
}


console.log('\nSync Phase: reset restarts the cycle')
{
  // At the edge, and nowhere else.  It works in both modes: in sync mode it is
  // the one thing that moves the origin.
  for (const mode of [1, 0]) {
    const d = await sync('1/4', 1, 8.4, {sync: mode})
    const at = 8.4 + 300 * BPS
    const {phase, gate, beats} = d.play(4, null, beat => at <= beat ? 1 : 0)
    const on = beats.findIndex(b => at <= b)

    check(`sync ${mode}: phase is 0 at the edge`, phase[on] == 0,
      phase[on].toFixed(6))
    check(`sync ${mode}: was not 0 before it`, 1e-3 < phase[on - 1],
      phase[on - 1].toFixed(6))
    check(`sync ${mode}: the gate marks it`, gate[on] == 1 && !gate[on + 1])
    check(`sync ${mode}: it rises from there`,
      phase[on + 1] > 0 && steps(phase.subarray(on)).back == 0)
  }
}


console.log('\nSync Phase: reset is per voice')
{
  // A mono trigger is broadcast to every voice by the engine (voiceMap: a
  // 1-wide source hands voice 0 to all of them), so per-voice here covers both
  // -- one button restarts every voice, a note gate restarts only its own.
  const d = await sync('1/4', 1, 8.4, {voices: 2})
  const at = 8.4 + 300 * BPS
  const {voices, beats} = d.play(4, null, (beat, vo) =>
    (vo == 0 && at <= beat) ? 1 : 0)
  const on = beats.findIndex(b => at <= b)

  check('the voice that got the edge restarted', voices[0][on] == 0)
  check('the other one carried on', 1e-3 < voices[1][on])
}


console.log('\nSync Phase: a seek lands where the transport is')
{
  const d = await sync('1/4', 2, 0)
  d.play(50)
  d.ctx.beat = 512.25
  const {phase} = d.play(1)

  check('an untouched rate survives it',
    phase[0] == Math.fround((512.25 * 2) % 1), phase[0].toFixed(6))

  // Unsynced, a modulated rate carries an offset from the grid.  The seek is
  // where it goes: nothing else re-locks it, and a jump there costs nothing.
  const e = await sync('1/4', 1, 4, {sync: 0})
  const mod = beat => beat < 5 ? 1 + (beat - 4) : 2
  const {phase: p} = e.play(1024, mod)
  const off = (p[p.length - 1] - Math.fround((e.ctx.beat - BPS) * 2 % 1) + 1) % 1

  check('a modulated one was off the grid', 1e-3 < off && off < 1 - 1e-3,
    `by ${off.toFixed(4)} of a cycle`)

  e.ctx.beat = 512.25
  const {phase: q} = e.play(1)
  check('and the seek re-locks it', q[0] == Math.fround((512.25 * 2) % 1),
    q[0].toFixed(6))
}


console.log('\nSync Phase: unsynced, a rate that settles runs at the new rate')
{
  // Turning the knob keeps the cycle where it is -- no jump -- and the cycle
  // that follows is the new rate's length.
  const d = await sync('1/4', 1, 8, {sync: 0})
  const mod = beat => beat < 9 ? 1 + (beat - 8) : 2
  const inc = 2 * BPS

  const {phase} = d.play(1024, mod)
  const {back, fwd, at} = steps(phase)

  check('no jump where the rate settles', back == 0 && fwd <= inc + EPS,
    `back ${back}, fwd ${(fwd / inc).toFixed(4)} increments`)

  const span = (at.at(-1) - at.at(-2)) * BPS
  check('cycle is bpc / rate beats long', Math.abs(span - 0.5) < 1e-3,
    `${span.toFixed(5)} beats`)
}


console.log('\nWaveshaper: a restart is not an increment')
{
  // A saw with the polyBLEP on, handed a phase that is forced back to 0 from
  // 0.2.  Sized off that jump the residual is a whole -1, so the reset sample
  // reads 0 instead of -1 -- half of full scale, one sample wide.
  const d   = await driver('Waveshaper', {mode: 'saw', smooth: 1, bipolar: 1})
  const inc = 100 / RATE
  const cut = 64

  for (let ch = 0; ch < 2; ch++)
    for (let s = 0; s < BLOCK; s++)
      d.inputs.phase[0][ch][s] = s < cut ? 0.2 - (cut - 1 - s) * inc
        : (s - cut) * inc

  d.comp.process(d.inputs, d.outputs, d.ctx)
  const out = d.outputs.signal[0][0]

  check('the reset sample is the waveform', Math.abs(out[cut] + 1) < 1e-6,
    out[cut].toFixed(6))
  check('and the sample before it is too',
    Math.abs(out[cut - 1] - (2 * 0.2 - 1)) < 1e-3, out[cut - 1].toFixed(6))
}


console.log('\nWaveshaper: a real wrap still gets its BLEP')
{
  // The guard must not cost the antialiasing it exists to size: at a genuine
  // wrap the residual is still applied.
  const d   = await driver('Waveshaper', {mode: 'saw', smooth: 1, bipolar: 1})
  const inc = 2000 / RATE
  let p     = 1 - 4 * inc

  for (let s = 0; s < BLOCK; s++) {
    for (let ch = 0; ch < 2; ch++) d.inputs.phase[0][ch][s] = p
    p += inc
    p -= Math.floor(p)
  }

  d.comp.process(d.inputs, d.outputs, d.ctx)
  const out = d.outputs.signal[0][0]
  const raw = s => 2 * d.inputs.phase[0][0][s] - 1
  const at  = []

  // One increment of phase is one sample here, so the residual reaches one
  // sample either side of the wrap -- and lands exactly on the boundary of the
  // trailing half, which is open.  The wrap is at 4; without the guard's `<`
  // reading a real increment as a jump, nothing at all would be corrected.
  for (let s = 0; s < 10; s++) if (1e-3 < Math.abs(out[s] - raw(s))) at.push(s)

  check('the wrap is smoothed', at.length && at[0] == 4,
    `corrected ${at.join(', ') || 'nothing'}`)
  check('by a full residual at the step', Math.abs(out[4]) < 1e-6,
    out[4].toFixed(6))
}


console.log('\nThe shipped LFO: what its face reaches')
{
  // The library file holds the face; the classes hold the ports it refs.  Those
  // two drift apart silently -- a face can name a port no leaf has, and the
  // element simply does nothing -- so the shipped entry is instanced here the
  // way the app instances it and asked what it published.
  libraries.store = () => {}
  libraries.add(JSON.parse(
    readFileSync('media/libraries/default.skwerl-lib', 'utf8')), true)

  const lfo = {type: 'compound', ref: {lib: 'default', name: 'LFO'}, x: 0, y: 0}
  expandRefs(lfo)
  normalizeCompound(lfo)
  const face = hoistConfig(lfo)

  check('the face publishes reset', face.inputs.reset?.type == 'signal',
    face.inputs.reset?.type ?? 'missing')
  check('the face publishes sync', face.inputs.sync?.type == 'scalar',
    face.inputs.sync?.type ?? 'missing')
  check('sync arrives on by default', face.inputs.sync?.value == 1,
    String(face.inputs.sync?.value))

  // Both have to land on the Sync Phase inside, not just exist on the face
  const refOf = port => (lfo.ui.find(e => e.input == port)?.ref)
  const leaf  = port => lfo.data.graph.components[refOf(port)?.id]?.type

  for (const port of ['reset', 'sync'])
    check(`${port} refs the Sync Phase`, leaf(port) == 'SyncPhase',
      `${refOf(port)?.id}.${refOf(port)?.port} -> ${leaf(port)}`)
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll checks passed\n')
process.exit(failed ? 1 : 0)
