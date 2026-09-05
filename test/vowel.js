// The vowel table, its two axes, and the Formant filter that lays them over
// audio.  The grain source that reads the same table is test/fof.js; how a
// formant is MEASURED out of audio at all is test/formant.js.
//
// The table half checks that the published numbers survived being transcribed,
// and that the interpolator over them lands on a control point when it is asked
// for one and stays sane between them.  The filter half checks that the
// resonances actually land where the table put them, and that the bank is
// exactly a bypass with `depth` at 0 -- which is the property that lets it be
// dropped in front of anything.
//
//   test/build.sh && node test/vowel.js
import {join} from 'path'
import {installGlobals, Engine, WORK} from './harness.js'
import {peak, dftMag, finite} from './measure.js'

await installGlobals()
const {formantsAt, vowelName, registerName, TABLE, TABLES, VOWELS,
  REGISTERS, FORMANTS, STRIDE, FREQ, LEVEL, BW} =
  await import(join(WORK, 'algo/vowels.js'))

const RATE = 48000
const con  = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})
const db   = x => 20 * Math.log10(x + 1e-30)

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


const out  = new Float32Array(FORMANTS * STRIDE)
const at3  = (i, p) => out[i * STRIDE + p]
const at   = at3
const rel  = (got, want) => Math.abs(got - want) / Math.abs(want || 1)

console.log('vowel table')

// A handful of entries by hand, against the published table: this is the one
// check that would catch the whole thing being indexed or pasted wrong, and it
// is deliberately not derived from TABLE
{
  const spot = [
    ['bass', 'a', 0, FREQ, 600], ['bass', 'a', 1, FREQ, 1040],
    ['soprano', 'i', 1, FREQ, 2140], ['soprano', 'u', 4, FREQ, 4950],
    ['tenor', 'o', 3, BW, 130], ['alto', 'e', 1, LEVEL, -24],
    ['countertenor', 'i', 2, FREQ, 2900],
  ]

  let bad = 0
  for (const [reg, v, i, p, want] of spot)
    if (TABLE[reg][v][p][i] != want) {
      bad++
      console.log(`    ${reg} ${v} [${p}][${i}] = ` +
        `${TABLE[reg][v][p][i]}, want ${want}`)
    }

  check('spot values match the published table', !bad)
}


// Every entry is reachable: the spline has to pass THROUGH its control points,
// or a knob at a named vowel is not that vowel.  This is what a plain lerp
// would also give and what an overshooting spline would not.
{
  let worst = 0, where = ''

  for (let r = 0; r < REGISTERS.length; r++)
    for (let v = 0; v < VOWELS.length; v++) {
      const want = TABLE[REGISTERS[r]][VOWELS[v]]
      formantsAt(out, v / (VOWELS.length - 1), r / (REGISTERS.length - 1))

      for (let i = 0; i < FORMANTS; i++)
        for (const p of [FREQ, LEVEL, BW]) {
          const e = rel(at(i, p), want[p][i])
          if (worst < e) {
            worst = e
            where = `${REGISTERS[r]} ${VOWELS[v]} f${i + 1} p${p}`
          }
        }
    }

  check('every control point is landed on exactly', worst < 1e-4,
    `worst ${(worst * 100).toExponential(1)}% at ${where}`)
}


// The register axis is a blend, so between two of them a formant lies between
// theirs.  Geometric, since that is the space the frequencies are held in.
{
  let bad = 0

  for (let r = 0; r + 1 < REGISTERS.length; r++) {
    const lo = TABLE[REGISTERS[r]].a[FREQ]
    const hi = TABLE[REGISTERS[r + 1]].a[FREQ]
    formantsAt(out, 0, (r + 0.5) / (REGISTERS.length - 1))

    for (let i = 0; i < FORMANTS; i++) {
      const want = Math.sqrt(lo[i] * hi[i])
      if (0.001 < rel(at(i, FREQ), want)) {
        bad++
        console.log(`    ${REGISTERS[r]}/${REGISTERS[r + 1]} f${i + 1} ` +
          `${at(i, FREQ).toFixed(1)} want ${want.toFixed(1)}`)
      }
    }
  }

  check('half way between registers is their geometric mean', !bad)
}


// Sweeping the vowel axis: an overshoot that crossed two formants, or left the
// range the table covers, would be a vowel the voice cannot make
{
  let bad = 0, ord = 0, worst = 0

  for (let r = 0; r <= 1; r += 0.125)
    for (let u = 0; u <= 1; u += 0.002) {
      formantsAt(out, u, r)

      if (!out.every(Number.isFinite)) {bad++; continue}

      for (let i = 0; i + 1 < FORMANTS; i++)
        if (at(i + 1, FREQ) <= at(i, FREQ)) ord++

      // Against the widest span any register's table covers for that formant
      for (let i = 0; i < FORMANTS; i++) {
        let lo = Infinity, hi = 0
        for (const reg of REGISTERS)
          for (const v of VOWELS) {
            lo = Math.min(lo, TABLE[reg][v][FREQ][i])
            hi = Math.max(hi, TABLE[reg][v][FREQ][i])
          }

        const f = at(i, FREQ)
        worst = Math.max(worst, f < lo ? lo / f : (hi < f ? f / hi : 1))
      }
    }

  check('the sweep is finite everywhere', !bad)
  check('formants never cross', !ord, `${ord} crossings`)
  check('the sweep stays inside the table', worst < 1.15,
    `overshoot ${((worst - 1) * 100).toFixed(1)}%`)
}


// `shift` is one ratio on every frequency and touches nothing else, and `bw`
// is the same for the bandwidths: the two knobs both consumers share
{
  const base = new Float32Array(FORMANTS * STRIDE)
  formantsAt(base, 0.4, 0.6)

  let bad = 0
  for (const semis of [-12, -7, 5, 12]) {
    const want = Math.pow(2, semis / 12)
    formantsAt(out, 0.4, 0.6, semis)

    for (let i = 0; i < FORMANTS; i++) {
      if (0.001 < rel(at(i, FREQ) / base[i * STRIDE + FREQ], want)) bad++
      if (0.001 < rel(at(i, LEVEL), base[i * STRIDE + LEVEL])) bad++
      if (0.001 < rel(at(i, BW), base[i * STRIDE + BW])) bad++
    }
  }

  check('shift moves every formant and nothing else', !bad)

  bad = 0
  for (const scale of [0.25, 0.5, 2, 4]) {
    formantsAt(out, 0.4, 0.6, 0, scale)

    for (let i = 0; i < FORMANTS; i++) {
      if (0.001 < rel(at(i, BW) / base[i * STRIDE + BW], scale)) bad++
      if (0.001 < rel(at(i, FREQ), base[i * STRIDE + FREQ])) bad++
    }
  }

  check('bw scales the bandwidths and nothing else', !bad)
}


// A port can hand this anything -- a modulation mode with no depth behind it
// puts NaN on one -- and an index derived from that must not leave the table
{
  const ends = []
  for (const [v, r] of [[0, 0], [1, 1]]) {
    formantsAt(out, v, r)
    ends.push(Float32Array.from(out))
  }

  let bad = 0
  for (const [v, r, want] of [[-1, -1, 0], [2, 2, 1], [NaN, NaN, 0],
    [-Infinity, NaN, 0], [Infinity, Infinity, 1]]) {
    formantsAt(out, v, r)
    for (let i = 0; i < out.length; i++)
      if (out[i] != ends[want][i]) bad++
  }

  check('out of range and NaN clamp to an end', !bad)
}


// What a control says it is on
{
  check('names land on a vowel', vowelName(0) == 'a' && vowelName(1) == 'u' &&
    vowelName(0.5) == 'i', `${vowelName(0)} ${vowelName(0.5)} ${vowelName(1)}`)
  check('names between two say both', vowelName(0.15) == 'a–e',
    vowelName(0.15))
  check('registers are named too', registerName(0) == 'bass' &&
    registerName(1) == 'soprano', registerName(0.5))
}


// ------------------------------------------------------------ the lama table
// The original Delay Lama's own three formants, kept because that IS the sound
// -- a different voice, not a second opinion about these vowels.
console.log('\nthe lama table')
{
  const at = (v, r) => {
    formantsAt(out, v, r, 0, 1, 'lama')
    return [0, 1, 2].map(i => Math.round(at3(i, FREQ)))
  }

  check('its "a" is the original\'s 280/600/2240',
    at(0, 0.5).join() == '280,600,2240', at(0, 0.5).join())
  check('...and its "i" is 800/1150/2900, which is an /a/',
    at(0.5, 0.5).join() == '800,1150,2900', at(0.5, 0.5).join())

  // No level table at all: the original strikes every one of its three at unit
  // amplitude, which is 0 dB in the units this table is written in
  formantsAt(out, 0, 0.5, 0, 1, 'lama')
  let worst = 0
  for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.abs(at3(i, LEVEL)))
  check('every formant is struck at unit amplitude', worst < 1e-6,
    `worst ${worst.toExponential(1)} dB from flat`)

  // The top two do not exist in it, and must survive nothing
  check('the two it does not have are silent',
    at3(3, LEVEL) <= -60 && at3(4, LEVEL) <= -60)
  check('...and still in order, for anything that walks the set',
    at3(2, FREQ) < at3(3, FREQ) && at3(3, FREQ) < at3(4, FREQ))

  // No voice types: `register` scales the whole set, as the original's
  // `formant_scale` does
  formantsAt(out, 0, 0, 0, 1, 'lama')
  const lo = at3(0, FREQ)
  formantsAt(out, 0, 1, 0, 1, 'lama')
  const hi = at3(0, FREQ)

  check('register scales the set 0.75x to 1.25x',
    Math.abs(lo / 280 - 0.75) < 0.001 && Math.abs(hi / 280 - 1.25) < 0.001,
    `${(lo / 280).toFixed(3)} -> ${(hi / 280).toFixed(3)}`)

  // ...and the two tables are genuinely different voices
  formantsAt(out, 0, 0, 0, 1, 'sung')
  check('it is not the sung table under another name',
    200 < Math.abs(at3(0, FREQ) - lo), `sung ${at3(0, FREQ).toFixed(0)}Hz vs lama ${lo.toFixed(0)}Hz`)
}


// --------------------------------------------------------- the Formant filter

const F0   = 55           // low, so the harmonic grid places a formant finely
const FROM = 16000
const LEN  = 32768

// A saw through the filter, or straight past it when `bypass`
async function filtered(ins, bypass = false) {
  const e = new Engine({rate: RATE})

  await e.load({
    components: {
      f:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: F0}}},
      pg:  {type: 'PhaseGen', x: 2, y: 0},
      ws:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'saw'}}},
      fm:  {type: 'Formant', x: 8, y: 0, inputs: Object.fromEntries(
        Object.entries(ins).map(([k, v]) => [k, {value: v}]))},
      out: {type: 'AudioOut', x: 12, y: 0},
    },
    connections: [
      con('f', 'freq', 'pg', 'freq'),
      con('pg', 'phase', 'ws', 'phase'),
      ...(bypass ? [con('ws', 'signal', 'out', 'audio')]
        : [con('ws', 'signal', 'fm', 'audio'),
          con('fm', 'audio', 'out', 'audio')]),
    ],
  })

  return e.run(500)[0]
}


// The filter's response, measured on the harmonic grid as wet over dry so the
// SOURCE's own tilt cancels out.  Which matters: a saw falls 6dB an octave, so
// a peak-finder run on the wet spectrum alone reports the fundamental every
// time, however far the formant was boosted.
function response(wet, dry, top = 6000) {
  const out = []
  for (let k = 1; k * F0 <= top; k++)
    out.push([k * F0, db(dftMag(wet, FROM, LEN, k * F0, RATE)) -
      db(dftMag(dry, FROM, LEN, k * F0, RATE))])

  return out
}


const peakOf = resp =>
  resp.reduce((best, e) => best[1] < e[1] ? e : best, resp[0])


console.log('\nFormant filter')

// `depth` at 0 is a bank of bells at 0dB, and a bell at 0dB is a bypass.  This
// is what lets the component sit in front of anything untouched, so it is
// asserted as an identity rather than as "close enough"
{
  const dry = await filtered({}, true)
  const wet = await filtered({depth: 0, trim: 0})

  let worst = 0
  for (let i = FROM; i < FROM + LEN; i++)
    worst = Math.max(worst, Math.abs(wet[i] - dry[i]))

  check('depth 0 is exactly a bypass', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)
  check('and nothing is NaN', finite([wet]))
}

const dry = await filtered({}, true)

console.log('\n  ...puts F1 where the table says (bass)')
for (const [name, v] of [['a', 0], ['e', 0.25], ['i', 0.5], ['o', 0.75],
  ['u', 1]]) {
  const wet  = await filtered({vowel: v, depth: 18})
  const got  = peakOf(response(wet, dry))
  const want = formantsAt(out, v, 0)[FREQ]

  check(`vowel ${name}`, Math.abs(got[0] - want) < 0.6 * F0,
    `${got[0]}Hz want ${want.toFixed(0)}Hz (+${got[1].toFixed(1)} dB)`)
}


console.log('\n  ...and follows its other axes')
{
  const lo = peakOf(response(await filtered({register: 0, depth: 18}), dry))
  const hi = peakOf(response(await filtered({register: 1, depth: 18}), dry))
  check('register lifts F1 from bass to soprano', lo[0] + 80 < hi[0],
    `${lo[0]} -> ${hi[0]}Hz`)

  for (const semis of [-7, 7]) {
    const got  = peakOf(response(await filtered({shift: semis, depth: 18}),
      dry))[0] / lo[0]
    const want = Math.pow(2, semis / 12)

    check(`shift ${0 < semis ? '+' : ''}${semis}st`,
      Math.abs(got - want) < 0.15 * want,
      `${got.toFixed(3)}x want ${want.toFixed(3)}x`)
  }

  // `depth` is the boost F1 gets, so it is readable straight off the response
  for (const d of [6, 18, 30]) {
    const got = peakOf(response(await filtered({depth: d}), dry))[1]
    check(`depth ${d}dB arrives as ${d}dB`, Math.abs(got - d) < 4,
      `${got.toFixed(1)} dB`)
  }

  // Widening a resonance spreads its skirts and leaves its peak where it was
  // -- which is what the level normalization in Formant._setBank is for
  const narrow = peakOf(response(await filtered({bw: 0.5, depth: 18}), dry))[1]
  const wide   = peakOf(response(await filtered({bw: 2, depth: 18}), dry))[1]
  check('bw holds the peak while it widens', Math.abs(narrow - wide) < 4,
    `${narrow.toFixed(1)} vs ${wide.toFixed(1)} dB`)
}


console.log('\n  ...and trim is an output level')
{
  const flat = await filtered({depth: 0, trim: 0})
  const up   = await filtered({depth: 0, trim: 6})
  const got  = db(peak(up) / peak(flat))

  check('trim +6dB is +6dB', Math.abs(got - 6) < 0.5,
    `${got.toFixed(2)} dB`)
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
