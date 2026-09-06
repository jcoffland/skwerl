// The additive oscillator, the drawn transfer curve, and the phase-swept scope.
//
// What each check is really guarding:
//
//  - Harmonics must put energy at the harmonics the BINS name, at the levels
//    they name, and nowhere else.  A component that merely sounded bright would
//    pass an ear and fail this.
//  - Phase alignment must lower the peak for the same harmonic content.  That
//    is the whole reason the phase row exists, and it is a number, not taste.
//  - Above Nyquist a harmonic must vanish rather than alias down.
//  - Map must be identity on its default diagonal.  A remap that coloured the
//    signal when nothing had been drawn would be worse than no remap.
//  - The scope's phase sweep must land a given phase in the same column at any
//    frequency.  That is the property a level trigger cannot offer.
//
//   test/build.sh && node test/harmonics.js
import {installGlobals, Engine, WORK} from './harness.js'
import {peak, rms, dftMag, finite} from './measure.js'
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

await installGlobals()
const {cycle, binsOf, tableOf, PRESETS, MAX_HARM, SIZE} =
  await import(join(WORK, 'algo/Harmonics.js'))
const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))

libraries.add(JSON.parse(
  readFileSync(join(ROOT, 'media/libraries/bass.skwerl-lib'), 'utf8')))

const RATE  = 48000
const BLOCK = 128
const con   = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})
const db    = x => 20 * Math.log10(x)

let fails = 0
const check = (ok, what, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? '   ' + detail : ''}`)
}

// Within `tol` dB of each other
const near = (got, want, tol, what) =>
  check(Math.abs(got - want) < tol, what,
    `${got.toFixed(2)} vs ${want.toFixed(2)} (+/-${tol})`)


// ------------------------------------------------------------------- the algo

console.log('\nbins -> cycle')
{
  // A lone fundamental is a sine, normalized to unity, whatever else is stored
  const one = cycle(...Object.values(binsOf({amps: [1]})).slice(0, 2))
  let worst = 0
  for (let i = 0; i < one.length; i++)
    worst = Math.max(worst, Math.abs(one[i] - Math.sin(2 * Math.PI * i / SIZE)))
  check(worst < 2e-3, 'a single bin is a unit sine', `max err ${worst.toExponential(1)}`)

  // The point of the phase row.  Same three harmonics either way; lined up they
  // peak lower, so more of the waveform's RMS fits under a given ceiling.
  const b = binsOf({amps: [1, 0, 1 / 3, 0, 1 / 5]})
  const aligned = cycle(b.amps, b.phases)
  const scattered = cycle(b.amps,
    Float32Array.from([0, 0, 0.31, 0, 0.62]))

  // Both are peak-normalized, so the comparison is crest factor: RMS under a
  // fixed peak.  Aligned wins, which is the headroom the alignment buys.
  const ca = db(peak(aligned) / rms(aligned, 0, aligned.length))
  const cs = db(peak(scattered) / rms(scattered, 0, scattered.length))
  check(ca < cs - 0.5, 'aligned phases have the lower crest factor',
    `${ca.toFixed(2)} dB aligned vs ${cs.toFixed(2)} dB scattered`)
}


console.log('\npresets')
for (const [name, make] of Object.entries(PRESETS)) {
  const {amps, phases} = make()
  check(amps.length == MAX_HARM && phases.length == MAX_HARM,
    `${name} fills both rows`)
}
{
  // A square's series is odd harmonics at 1/k.  Checked on the table rather
  // than on the bins, so the build is what is being tested.
  const t = tableOf(PRESETS.square())
  const one = t.levels[0]
  let e2 = 0, o2 = 0
  for (let h = 1; h <= 8; h++) {
    const m = dftMag(one, 0, SIZE, h * RATE / SIZE, RATE)
    if (h & 1) o2 += m
    else e2 += m
  }
  check(e2 < o2 * 1e-3, 'square holds odd harmonics only',
    `even/odd ${(e2 / o2).toExponential(1)}`)
}


// -------------------------------------------------------- the oscillator, live

// A sub: fundamental plus the third and fifth, phases aligned
const SUB = {amps: [1, 0, 1 / 3, 0, 1 / 5], phases: []}

const oscGraph = (hz, data) => ({
  components: {
    f:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: hz}}},
    pg:  {type: 'PhaseGen', x: 2, y: 0},
    h:   {type: 'Harmonics', x: 4, y: 0, data, inputs: {}},
    out: {type: 'AudioOut', x: 8, y: 0},
  },
  connections: [
    con('f', 'freq', 'pg', 'freq'),
    con('pg', 'phase', 'h', 'phase'),
    con('h', 'signal', 'out', 'audio'),
  ],
})


async function osc(hz, data, blocks = 400) {
  const e = new Engine({rate: RATE})
  await e.load(oscGraph(hz, data))
  return e.run(blocks)[0]
}


// A frequency whose harmonics land on exact DFT bins for `len`, so a
// rectangular window leaks nothing.  Without this the fundamental's sidelobes
// read as a -36 dB second harmonic and the test measures its own window.
const LEN = 1 << 14
const HZ  = 16 * RATE / LEN     // 46.875, one bin per 16 cycles

console.log('\nHarmonics, in the engine')
{
  const hz  = HZ
  const out = await osc(hz, SUB)
  check(finite([out]), 'finite')

  // Skip the first blocks: the phase starts at 0 and the level selector needs
  // one sample to see an increment at all
  const from = 8 * BLOCK
  const len  = LEN
  const mag  = h => dftMag(out, from, len, h * hz, RATE)
  const f1   = mag(1)

  console.log(`  ${hz} Hz, relative to the fundamental:`)
  for (const h of [1, 2, 3, 4, 5, 6, 7])
    console.log(`    h${h}  ${db(mag(h) / f1).toFixed(1)} dB`)

  near(db(mag(3) / f1), db(1 / 3), 0.5, 'third harmonic at 1/3')
  near(db(mag(5) / f1), db(1 / 5), 0.5, 'fifth harmonic at 1/5')
  check(db(mag(2) / f1) < -60, 'no second harmonic',
    `${db(mag(2) / f1).toFixed(1)} dB`)
  check(db(mag(4) / f1) < -60, 'no fourth harmonic',
    `${db(mag(4) / f1).toFixed(1)} dB`)
  check(db(mag(7) / f1) < -60, 'nothing above the drawn bins',
    `${db(mag(7) / f1).toFixed(1)} dB`)
}

{
  // Band limiting.  Harmonic 21 of 1500 Hz is 31.5 kHz, past Nyquist: it has to
  // be DROPPED, and an alias of it would land at 48000 - 31500 = 16.5 kHz.
  const hz  = 1500
  const amps = new Array(MAX_HARM).fill(0)
  amps[0] = 1
  amps[20] = 1        // harmonic 21
  const out = await osc(hz, {amps, phases: []})

  const from = 8 * BLOCK
  const len  = LEN
  const f1    = dftMag(out, from, len, hz, RATE)
  const alias = dftMag(out, from, len, RATE - 21 * hz, RATE)
  check(db(alias / f1) < -60, 'a harmonic past Nyquist does not alias down',
    `${db(alias / f1).toFixed(1)} dB at ${(RATE - 21 * hz) / 1000} kHz`)
}

{
  // An edit has to reach the sound.  Bins are ordinary data, so this is the
  // `edit` path a UI drag takes, not a reload.
  const e = new Engine({rate: RATE})
  await e.load(oscGraph(HZ, {amps: [1], phases: []}))
  e.run(20)

  const before = e.run(60)[0]
  // The patch is rooted at the component's config, so the bins are under `data`
  // -- exactly the path a UI drag sends (see mediaHolder.dataPath)
  e.edit('h', [['set', ['data', 'amps'], [1, 0, 1 / 3, 0, 1 / 5]]])
  const after = e.run(60)[0]

  const from = 0, len = 1 << 12
  const m3 = b => db(dftMag(b, from, len, 3 * HZ, RATE) /
    dftMag(b, from, len, HZ, RATE))
  check(m3(before) < -60 && -12 < m3(after), 'an edit to the bins is audible',
    `third ${m3(before).toFixed(0)} dB -> ${m3(after).toFixed(0)} dB`)
}


// ---------------------------------------------------------------------- Map

console.log('\nMap')
{
  const graph = (points, bipolar, mix = 1) => ({
    components: {
      lfoHz: {type: 'LowFreqKnob', x: 0, y: 0, inputs: {freq: {value: 4}}},
      pg:    {type: 'PhaseGen', x: 2, y: 0},
      lfo:   {type: 'Waveshaper', x: 4, y: 0,
        inputs: {mode: {value: 'sine'}, bipolar: {value: bipolar ? 1 : 0}}},
      m:     {type: 'Map', x: 8, y: 0,
        data: {frames: [{kind: 'spline', points}]},
        inputs: {bipolar: {value: bipolar ? 1 : 0}, mix: {value: mix}}},
      // A signal has to reach the bus to be measured: use it as a gain
      hz:    {type: 'FreqKnob', x: 0, y: 4, inputs: {freq: {value: 220}}},
      cpg:   {type: 'PhaseGen', x: 2, y: 4},
      car:   {type: 'Waveshaper', x: 4, y: 4, inputs: {mode: {value: 'sine'}}},
      amp:   {type: 'GainPan', x: 10, y: 4,
        inputs: {gain0: {value: 0, mod: 1, modMode: 'scale'}}},
      out:   {type: 'AudioOut', x: 14, y: 4},
    },
    connections: [
      con('lfoHz', 'freq', 'pg', 'freq'),
      con('pg', 'phase', 'lfo', 'phase'),
      con('lfo', 'signal', 'm', 'signal'),
      con('hz', 'freq', 'cpg', 'freq'),
      con('cpg', 'phase', 'car', 'phase'),
      con('car', 'signal', 'amp', 'audio0'),
      con('m', 'signal', 'amp', 'gain0'),
      con('amp', 'audio', 'out', 'audio'),
    ],
  })

  const run = async (points, bipolar, mix) => {
    const e = new Engine({rate: RATE})
    await e.load(graph(points, bipolar, mix))
    return e.run(600)[0]
  }

  const DIAG = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
  // Bent up: everything the curve is fed comes out higher, so the same
  // modulator holds the gain up for longer
  const UP   = [{t: 0, v: 0, c: 0}, {t: 0.5, v: 0.85, c: 0}, {t: 1, v: 1, c: 0}]

  for (const bipolar of [false, true]) {
    const base = await run(DIAG, bipolar, 1)
    const off  = await run(UP, bipolar, 0)
    const same = rms(base, 0, base.length) / rms(off, 0, off.length)
    near(db(same), 0, 0.01,
      `the diagonal is identity (${bipolar ? 'bipolar' : 'unipolar'})`)
  }

  const flat = await run(DIAG, false, 1)
  const bent = await run(UP, false, 1)
  check(rms(flat, 0, flat.length) < rms(bent, 0, bent.length),
    'a curve bent up passes more of the modulator',
    `${db(rms(bent, 0, bent.length) / rms(flat, 0, flat.length)).toFixed(1)} dB`)

  // Mix has to interpolate, not switch
  const half = await run(UP, false, 0.5)
  const r = x => rms(x, 0, x.length)
  check(r(flat) < r(half) && r(half) < r(bent), 'mix blends the two',
    `${db(r(half) / r(flat)).toFixed(2)} of ${db(r(bent) / r(flat)).toFixed(2)} dB`)
}


// -------------------------------------------------------- the phase-swept scope

console.log('\nScope, swept by phase')
{
  // Read the trace out of the state message the component publishes, which is
  // what the plot draws (see ScopePlot for the payload's shape)
  const graph = hz => ({
    components: {
      f:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: hz}}},
      pg:  {type: 'PhaseGen', x: 2, y: 0},
      ws:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'sine'}}},
      sc:  {type: 'SignalScope', x: 8, y: 0, inputs: {cycles: {value: 1}}},
      out: {type: 'AudioOut', x: 12, y: 0},
    },
    connections: [
      con('f', 'freq', 'pg', 'freq'),
      con('pg', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'sc', 'signal'),
      con('pg', 'phase', 'sc', 'phase'),
      con('ws', 'signal', 'out', 'audio'),
    ],
  })

  // The trace of voice 0, as the plot reads it
  async function trace(hz, blocks = 300) {
    const e = new Engine({rate: RATE})
    await e.load(graph(hz))
    let got = null
    e.ctx.update = (_, bytes) => {got = new Float32Array(bytes.buffer.slice(0))}

    for (let b = 0; b < blocks; b++) {
      e.block()
      e.graph.update?.(e.ctx)
    }

    if (!got) return null

    // A column is a min/max pair; its middle is the sample itself wherever it
    // holds one, which a phase sweep at these rates does (see SignalScope)
    const points = got[2] | 0
    const pairs  = got.subarray(4 + 1, 4 + 1 + 2 * points)
    const ring   = new Float32Array(points)
    for (let i = 0; i < points; i++)
      ring[i] = (pairs[2 * i] + pairs[2 * i + 1]) * 0.5

    return {points, ring}
  }

  const t = await trace(46.25)
  check(!!t, 'the scope publishes a trace')

  if (t) {
    // A sine indexed by its own phase is a sine of the COLUMN.  If the sweep
    // were drifting or triggering, this would not hold at all.
    let worst = 0, n = 0
    for (let i = 0; i < t.points; i++) {
      const v = t.ring[i]
      if (!isFinite(v)) continue
      worst = Math.max(worst,
        Math.abs(v - Math.sin(2 * Math.PI * (i + 0.5) / t.points)))
      n++
    }
    check(n == t.points, 'every column was written', `${n}/${t.points}`)
    // 0.05 while a column held whichever sample landed last: the middle of its
    // min/max is the sample it actually spans, and lands an order nearer
    check(worst < 0.01, 'the trace is one stable cycle of the sine',
      `max err ${worst.toFixed(3)}`)

    // ... and the same picture two and a half octaves up.  This is the property
    // the whole feature is for: no rescaling, no retriggering.
    const hi = await trace(262)
    let w2 = 0
    for (let i = 0; i < hi.points; i++) {
      const v = hi.ring[i]
      if (!isFinite(v)) continue
      w2 = Math.max(w2, Math.abs(v -
        Math.sin(2 * Math.PI * (i + 0.5) / hi.points)))
    }
    check(w2 < 0.02, 'and the same cycle at 262 Hz', `max err ${w2.toFixed(3)}`)
  }
}


// ------------------------------------------------------ the library instance

console.log('\nSub Bass, from the library')
{
  // A linked instance, expanded the way renderSong does it -- so what is tested
  // is the entry on disk, not a copy of it written here
  const graph = face => {
    const g = {
      components: {
        f:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: HZ}}},
        g:   {type: 'Button', x: 0, y: 2, inputs: {button: {value: 1}}},
        sb:  {type: 'compound', ref: {lib: 'bass', name: 'Sub Bass'}, x: 4, y: 0,
          inputs: Object.fromEntries(
            Object.entries(face).map(([k, v]) => [k, {value: v}]))},
        out: {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('f', 'freq', 'sb', 'freq'),
        con('g', 'signal', 'sb', 'gate'),
        con('sb', 'audio', 'out', 'audio'),
      ],
    }

    if (!expandRefs({data: {graph: g}}))
      throw new Error('unexpanded library ref')
    return g
  }

  async function play(face, blocks = 500) {
    const e = new Engine({rate: RATE})
    await e.load(graph(face))
    return e.run(blocks)
  }

  const FACE = {vel: 1, noise: -12, rattle: 0.7, drive: 6, warp: 0.5,
    attack: 0.004, decay: 0.12, sustain: 0.9, release: 0.08, tone: 3000}

  const out = await play(FACE)
  check(finite(out), 'finite')
  check(0.01 < rms(out[0], 0, out[0].length), 'it makes a sound',
    `${db(rms(out[0], 0, out[0].length)).toFixed(1)} dBFS`)

  // Stereo: the noise is a stereo stream, so the channels must not be identical.
  // A Math node used as a VCA anywhere in the chain would collapse them.
  let same = true
  for (let i = 0; i < out[0].length && same; i++)
    if (out[0][i] != out[1][i]) same = false
  check(!same, 'the channels differ (the noise stayed stereo)')

  const from = 8 * BLOCK
  const len  = LEN
  const mag  = h => dftMag(out[0], from, len, h * HZ, RATE)
  const f1   = mag(1)

  console.log('  spectrum, relative to the fundamental:')
  for (const h of [1, 2, 3, 5, 7, 9])
    console.log(`    h${h}  ${db(mag(h) / f1).toFixed(1)} dB`)

  check(-16 < db(mag(3) / f1), 'the third harmonic is there',
    `${db(mag(3) / f1).toFixed(1)} dB`)
  check(-30 < db(mag(5) / f1), 'the fifth harmonic is there',
    `${db(mag(5) / f1).toFixed(1)} dB`)
  // The saturator's own contribution: harmonics the bins never named
  check(-60 < db(mag(7) / f1), 'the saturator extends the series',
    `h7 ${db(mag(7) / f1).toFixed(1)} dB`)
  // ... and it is odd-symmetric, so it must NOT have made even ones
  check(db(mag(2) / f1) < db(mag(3) / f1) - 20,
    'and adds no even harmonics', `h2 ${db(mag(2) / f1).toFixed(1)} dB`)

  // The rattle, measured as the AM detector it is.  The noise's LEVEL is
  // multiplied by a unipolar sine at the note's own frequency, so its envelope
  // carries a line there -- which is what "vibrating with the sub" means.
  //
  // The sub itself has to be got out of the way first, and it is 60 dB louder
  // than the noise, so a broadband envelope says nothing at all (the first
  // version of this check compared broadband RMS spread and could not tell the
  // two runs apart).  A second difference is +12 dB/octave: it puts the 47 Hz
  // fundamental 88 dB down and leaves 8 kHz untouched.
  const amAt = (buf, f) => {
    const env = new Float32Array(buf.length)
    for (let i = 2; i < buf.length; i++)
      env[i] = Math.abs(buf[i] - 2 * buf[i - 1] + buf[i - 2])

    let mean = 0
    for (let i = from; i < from + LEN; i++) mean += env[i]
    mean /= LEN

    return dftMag(env, from, LEN, f, RATE) / (mean * LEN / 2)
  }

  const loud = await play({...FACE, noise: -6, rattle: 1})
  const flat = await play({...FACE, noise: -6, rattle: 0})

  const on  = amAt(loud[0], HZ)
  const off = amAt(flat[0], HZ)
  check(off * 4 < on, 'the rattle modulates the noise at the note frequency',
    `AM depth ${off.toFixed(3)} -> ${on.toFixed(3)}`)

  // Velocity, through MIDI -- which is how it arrives, and the only way it can:
  // `vel` drives a scale-mode gain port, and a mod depth only applies to a
  // CONNECTED signal.  Unwired, the port sits at its own value, which is unity,
  // so a Sub Bass with no velocity patched plays at full level.
  const midi = async vel => {
    const g = {
      components: {
        mi:  {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 1}}},
        sb:  {type: 'compound', ref: {lib: 'bass', name: 'Sub Bass'}, x: 4, y: 0,
          inputs: Object.fromEntries(
            Object.entries(FACE).map(([k, v]) => [k, {value: v}]))},
        out: {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('mi', 'freq', 'sb', 'freq'),
        con('mi', 'gate', 'sb', 'gate'),
        con('mi', 'vel', 'sb', 'vel'),
        con('sb', 'audio', 'out', 'audio'),
      ],
    }

    if (!expandRefs({data: {graph: g}}))
      throw new Error('unexpanded library ref')

    const e = new Engine({rate: RATE})
    await e.load(g)
    e.noteOn(30, vel)          // F#1, 46.2 Hz
    return e.run(400)
  }

  const hard = await midi(1)
  const soft = await midi(0.5)
  const r = b => rms(b[0], from, b[0].length)
  check(0.01 < r(hard), 'MIDI drives it', `${db(r(hard)).toFixed(1)} dBFS`)
  near(db(r(soft) / r(hard)), -30, 5,
    'a velocity of 0.5 is about -30 dB (a gain port is linear in dB)')
}


console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
