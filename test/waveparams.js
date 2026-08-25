// The values a sample is set to, as opposed to the edits made to it.
//
// The one property everything else rests on: these do not accumulate.  Setting
// a gain twice is the second gain, not both of them; dragging a fade out and
// back to nothing leaves the base untouched.  An implementation that baked them
// would pass every other check here and still be wrong, so the base is compared
// before and after and the same params are applied twice over.
//
//   node test/waveparams.js   (regenerate test/.work first: test/build.sh)
import {installGlobals} from './harness.js'

await installGlobals()

const P = await import('./.work/algo/waveParams.js')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE = 48000
const N    = 12000
const near = (a, b, eps = 1e-4) => Math.abs(a - b) < eps

// Flat ones, so a gain or a fade reads straight off the sample
const flat = () => [new Float32Array(N).fill(1)]

const peak = chans => {
  let hi = 0
  for (const v of chans[0]) hi = Math.max(hi, Math.abs(v))
  return hi
}


// --- Nothing set ------------------------------------------------------------
const none = P.applyParams(flat(), RATE, {})
check('an untouched sample comes back as it was',
  none[0].length == N && none[0][0] == 1 && none[0][N - 1] == 1)

check('...and says it is untouched', P.isDefault({}) && P.isDefault({gain: 0}))
check('...while anything set says so', !P.isDefault({gain: -6}) &&
  !P.isDefault({fadeIn: {len: 10, curve: 1}}))


// --- Not baked --------------------------------------------------------------
// The base handed in must come back out of it untouched, or a second look at
// the same sample is a different sample
const base = flat()
P.applyParams(base, RATE, {gain: -20, fadeIn: {len: 500, curve: 2}})
check('the base is never written to', base[0][0] == 1 && base[0][250] == 1)

// The same values applied to the same base, twice
const once  = P.applyParams(flat(), RATE, {gain: -6})
const twice = P.applyParams(flat(), RATE, {gain: -6})
check('...so applying the same values twice is the same result',
  once[0][0] === twice[0][0], `${once[0][0]}`)

// ...and a bigger value replaces the first rather than adding to it
const more = P.applyParams(flat(), RATE, {gain: -12})
check('...and a changed value replaces it, never stacks on it',
  near(more[0][0], Math.pow(10, -12 / 20)), `${more[0][0].toFixed(5)}`)


// --- Gain -------------------------------------------------------------------
check('gain is dB', near(peak(P.applyParams(flat(), RATE, {gain: -6})),
  Math.pow(10, -6 / 20)))


// --- Fades ------------------------------------------------------------------
const faded = P.applyParams(flat(), RATE,
  {fadeIn: {len: 1000, curve: 1}, fadeOut: {len: 2000, curve: 1}})

check('a fade in starts at silence', faded[0][0] == 0)
check('...is halfway up at its middle', near(faded[0][500], 0.5, 0.01),
  `${faded[0][500].toFixed(3)}`)
check('...and is over where it says', near(faded[0][1000], 1, 0.01))

check('a fade out ends at silence', near(faded[0][N - 1], 0, 0.001),
  `${faded[0][N - 1].toFixed(5)}`)
check('...halfway down at its middle', near(faded[0][N - 1000], 0.5, 0.01),
  `${faded[0][N - 1000].toFixed(3)}`)
check('...and leaves the middle of the sample alone', faded[0][N / 2] == 1)

// The curve, which is what dragging the middle of the line sets
const bent = P.applyParams(flat(), RATE, {fadeIn: {len: 1000, curve: 2}})
check('a bent curve holds back', bent[0][500] < 0.3,
  `${bent[0][500].toFixed(3)} at halfway`)

const fast = P.applyParams(flat(), RATE, {fadeIn: {len: 1000, curve: 0.5}})
check('...and the other way opens fast', 0.6 < fast[0][500],
  `${fast[0][500].toFixed(3)} at halfway`)

// Dragging the middle to a value asks for the curve that goes through it
for (const [t, v] of [[0.5, 0.25], [0.5, 0.8], [0.25, 0.5]]) {
  const k = P.curveFor(t, v)
  check(`a curve through (${t}, ${v}) passes through it`,
    near(P.curveAt(t, k), v, 0.001), `curve ${k.toFixed(3)}`)
}


// --- Length -----------------------------------------------------------------
const long = P.applyParams(flat(), RATE, {stretch: 2})
check('stretch changes the length', long[0].length == 2 * N,
  `${long[0].length}`)

// The fade is over the finished buffer, so it is still on the end after a
// stretch has moved where the end is
const both = P.applyParams(flat(), RATE,
  {stretch: 2, fadeOut: {len: 1000, curve: 1}})

// Only that the fade is ON the new end and shaped: the vocoder's own tail is
// down a little by then, so the level it fades FROM is not exactly 1 (see
// stretchRegion, and the note about ratios past 2)
check('...and a fade still lands on the end it was put on',
  both[0].length == 2 * N && near(both[0][2 * N - 1], 0, 0.01) &&
  Math.abs(both[0][2 * N - 500]) < Math.abs(both[0][2 * N - 900]),
  `${both[0][2 * N - 500].toFixed(3)} half a fade in`)

// Resampling IS the stretch: the clip is read at another rate, so its pitch
// comes with it -- which is the difference between this and the vocoder, and
// the reason it is offered
{
  const N2   = 4800
  const hz   = 400
  const tone = [Float32Array.from({length: N2},
    (_, i) => Math.sin(2 * Math.PI * hz * i / RATE))]

  const half = P.applyParams(tone, RATE, {stretch: 0.5, algo: 'resample'})
  check('a resample stretch is exact, not resynthesised',
    half[0].length == N2 / 2, `${half[0].length}`)

  // Half as long means twice the frequency, sample for sample
  let worst = 0
  for (let i = 0; i < half[0].length; i++)
    worst = Math.max(worst,
      Math.abs(half[0][i] - Math.sin(2 * Math.PI * hz * 2 * i / RATE)))

  check('...and the pitch goes with the length', worst < 0.02,
    worst.toFixed(4))
}

const shifted = P.applyParams(flat(), RATE, {pitch: 12})
check('pitch leaves the length alone', shifted[0].length == N,
  `${shifted[0].length}`)


// --- What gets stored -------------------------------------------------------
const trimmed = P.trimParams(P.paramsOf({gain: -3, pitch: 0, stretch: 1,
  fadeIn: {len: 0, curve: 3}, fadeOut: {len: 200, curve: 2}}))

check('only what is set is written down',
  JSON.stringify(trimmed) ==
  JSON.stringify({gain: -3, fadeOut: {len: 200, curve: 2}}),
  JSON.stringify(trimmed))


// --- Who owns what comes back -----------------------------------------------
// A clip is hundreds of megabytes, so a render with nothing to render hands
// back the base itself.  Everything downstream of applyParams writes to what
// it is given or transfers it, so that one still owns its result.
const raw    = flat()
const shared = P.renderParams(raw, RATE, {})

check('a render with nothing to render is the base itself',
  shared[0] === raw[0])

check('...and a stretch is not', P.renderParams(raw, RATE,
  {stretch: 2})[0] !== raw[0])

const own = P.applyParams(raw, RATE, {})
own[0][0] = 0.25

check('applying always hands back arrays of its own',
  own[0] !== raw[0] && raw[0][0] == 1, `base ${raw[0][0]}`)


// --- The whole derivation ---------------------------------------------------
// Edits first, then the values: an edit that shortens the sample must not move
// the fade off its end
const cut = P.derive(flat(), RATE, [{op: 'delete', at: 0, len: 2000}],
  {gain: -6, fadeOut: {len: 500, curve: 1}})

check('derive cuts, then sets, in that order',
  cut[0].length == N - 2000 && near(cut[0][cut[0].length - 1], 0, 0.01) &&
  near(cut[0][0], Math.pow(10, -6 / 20), 0.001),
  `${cut[0].length} samples, ends at ${cut[0][cut[0].length - 1].toFixed(4)}`)

console.log(failed ? `\nwaveparams: ${failed} FAILED` : '\nwaveparams ok')
process.exit(failed ? 1 : 0)
