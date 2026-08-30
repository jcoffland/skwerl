// PSOLA's formant axis, measured on a synthetic vowel: a pulse train at a
// fixed F0 through a fixed resonance, so pitch and envelope have known,
// SEPARATE truths and a change in one is visible against the other.
//
// The envelope is read with measure.formantPeak, which is where the two ways
// of getting that measurement wrong are written down.
//
//   test/build.sh && node test/formant.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'
import {dftMag, rms, vowel, formantPeak} from './measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000
const F0    = 200      // pulse rate: the pitch
const F1    = 800      // resonance: the formant
const LAT   = 2 * 800  // PSOLA's read head, 2*maxPeriod behind the write head

await installGlobals()
const {default: PSOLA} = await import(join(here, '.work/algo/PSOLA.js'))

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(46)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// `input` through one PSOLA at a constant pitch and formant, in semitones
function shift(input, semis, form) {
  const psola = new PSOLA()
  const out   = new Float32Array(input.length)
  const pitch = new Float32Array(BLOCK).fill(semis)
  const fmt   = new Float32Array(BLOCK).fill(form)
  const period = RATE / F0

  for (let b = 0; b + BLOCK <= input.length; b += BLOCK)
    psola.process(input.subarray(b, b + BLOCK), out.subarray(b, b + BLOCK),
      pitch, period, fmt)

  return out
}


const src  = vowel(RATE)
const FROM = 8192
const LEN  = 16384

console.log('PSOLA formant')

// The integer path must still be the integer path: identity through the grid
// is what every other guarantee is built on
{
  const flat = shift(src, 0, 0)
  let worst  = 0
  for (let i = FROM; i < FROM + LEN; i++)
    worst = Math.max(worst, Math.abs(flat[i] - src[i - LAT]))

  check('identity at pitch 0, formant 0', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)
}

const base = formantPeak(src, FROM, LEN, F0)
check('vowel peak at the resonance',
  Math.abs(base - F1) < 60, `${base.toFixed(0)}Hz`)

// The whole point: the envelope moves, the pitch does not
for (const semis of [-7, -4, 4, 7]) {
  const want = Math.pow(2, semis / 12)
  const out  = shift(src, 0, semis)
  const got  = formantPeak(out, FROM, LEN, F0) / base

  check(`formant ${semis > 0 ? '+' : ''}${semis}st moves the envelope`,
    Math.abs(got - want) < 0.08 * want,
    `${got.toFixed(3)}x want ${want.toFixed(3)}x`)

  // F0 is the synthesis spacing's and nothing else's
  const f0Mag = dftMag(out, FROM, LEN, F0, RATE)
  const offs  = dftMag(out, FROM, LEN, F0 * want, RATE)
  check(`  ...and leaves F0 alone`, offs < f0Mag,
    `F0 ${f0Mag.toExponential(1)} vs ${offs.toExponential(1)}`)
}

// Level: the window still sums to 1, so a resampled grain must not change it
for (const semis of [-7, 7]) {
  const out = shift(src, 0, semis)
  const db  = 20 * Math.log10(rms(out, FROM, FROM + LEN) /
    rms(src, FROM - LAT, FROM - LAT + LEN))

  check(`formant ${semis > 0 ? '+' : ''}${semis}st holds level`,
    Math.abs(db) < 3, `${db.toFixed(2)}dB`)
}

// Pitch and formant are independent axes, so shifting both keeps the
// envelope where a plain shift would have LEFT it
{
  const out = shift(src, 7, 0)
  const got = formantPeak(out, FROM, LEN, F0 * Math.pow(2, 7 / 12)) / base
  check('pitch +7st alone preserves the envelope',
    Math.abs(got - 1) < 0.1, `${got.toFixed(3)}x`)
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
