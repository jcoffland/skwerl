// The RBJ shelf's slope term: that its poles stay inside the unit circle, and
// that the knob that sets them reaches all the way at every gain.
//
// `res` on a shelf is RBJ's slope S, and the slope term reaches zero at an S
// the port can hold -- 1.90 at 24dB of gain.  At zero the shelf's a0 and a2 are
// identical, so |pole| is 1 EXACTLY: an impulse into `hs` 1kHz +24dB `res` 10
// used to peak at 15.6 and still be at 3.8 twenty seconds later, finite the
// whole way, so the NaN backstop never saw it.  See algo/rbj.js.
//
//   test/build.sh && node test/filter.js
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './driver.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const RATE  = 48000
const BLOCK = 128

const {shelfExp, shelfSlope, RES_MAX} = await import(join(WORK, 'algo/rbj.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(54)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const AofG   = g => Math.pow(10, g / 40)
const slope  = (A, res) => shelfSlope(A + 1 / A, shelfExp(A + 1 / A), res)

// What shipped before the map: S straight off the knob, floored at zero
const wasSlope = (A, res) =>
  Math.sqrt(Math.max(0, (A + 1 / A) * (1 / res - 1) + 2))

const FREQS = [20, 50, 100, 500, 1000, 5000, 20000]
const GAINS = [-24, -18, -12, -8, -7, -3, 0, 3, 7, 8, 12, 18, 24]
const RESS  = [0.1, 0.25, 0.5, 0.7071, 1, 1.2, 1.5, 1.9, 2, 3, 5, RES_MAX]

// |pole| is sqrt(a2/a0), and the shelf's a0/a2 differ only in the sign of the
// slope term -- which is why a zero slope puts them on the circle
function radius(mode, f, g, res) {
  const w  = 2 * Math.PI * Math.min(f, RATE * 0.49) / RATE
  const A  = AofG(g)
  const u  = mode == 'ls' ? (A + 1) + (A - 1) * Math.cos(w)
    : (A + 1) - (A - 1) * Math.cos(w)
  const v  = 2 * Math.sqrt(A) * (Math.sin(w) / 2) * slope(A, res)

  return Math.sqrt((u - v) / (u + v))
}

console.log('\nshelf poles')
{
  let worst = 0, at = null
  for (const mode of ['ls', 'hs'])
    for (const f of FREQS) for (const g of GAINS) for (const r of RESS) {
      const p = radius(mode, f, g, r)
      if (worst < p) { worst = p; at = [mode, f, g, r] }
    }

  // Not from Math.log alone: a pole AT 1 gives -Infinity, which is under any
  // bound the check might set
  const t60 = worst < 1 ? 1000 * Math.log(0.001) / Math.log(worst) / RATE
    : Infinity

  check('every pole is inside the unit circle', worst < 1,
    `max ${worst.toFixed(8)} at ${at.join(' ')}`)
  check('...by enough to decay', t60 < 5000, `T60 ${t60.toFixed(0)}ms`)
}


console.log('\nthe map is the identity where it has to be')
{
  let low = true, one = true, under = true
  for (const g of GAINS) {
    const A = AofG(g)
    if (1e-12 < Math.abs(slope(A, 1) - wasSlope(A, 1))) one = false

    for (const r of RESS) {
      const same = Math.abs(slope(A, r) - wasSlope(A, r)) <= 1e-12
      if (r <= 1 && !same) low = false
      if (Math.abs(g) < 7.9 && !same) under = false
    }
  }

  check('res 1 is still slope 1, at every gain', one)
  check('res under 1 is untouched, at every gain', low)
  check('...as is every res under 7.9dB of gain', under)
}


console.log('\nthe map keeps the knob live')
{
  let bad = 0
  for (const g of GAINS) {
    let prev = Infinity
    for (let i = 0; i <= 400; i++) {
      const s = slope(AofG(g), 0.1 * Math.pow(100, i / 400))
      if (prev + 1e-12 < s) bad++
      prev = s
    }
  }
  check('the slope falls as res rises, at every gain', !bad, `${bad} steps up`)

  // The whole point of the map: at 24dB the shipped code was flat from 1.9 up
  const A = AofG(24)
  const now = [2, 5, RES_MAX].map(r => slope(A, r))
  const was = [2, 5, RES_MAX].map(r => wasSlope(A, r))

  check('the top of the travel used to be dead', was.every(v => v == 0),
    was.join(' '))
  check('...and now every step of it differs',
    now[0] > now[1] && now[1] > now[2] && 0 < now[2],
    now.map(v => v.toFixed(3)).join(' '))
}


console.log('\nand the filters themselves do not ring on')
for (const cls of ['FilterSVF', 'Filter']) {
  const d = await driver(cls, {type: 'hs', freq: 1000, gain: 24, res: RES_MAX,
    drive: 1}, {rate: RATE})

  const secs = 4
  const l = d.run(RATE * secs / BLOCK, (ch, s, b) => (b == 0 && s == 0) ? 1 : 0)[0]

  let peak = 0, tail = 0, finite = true
  for (let i = 0; i < l.length; i++) {
    if (!Number.isFinite(l[i])) { finite = false; break }
    peak = Math.max(peak, Math.abs(l[i]))
    if (RATE * (secs - 1) < i) tail = Math.max(tail, Math.abs(l[i]))
  }

  check(`${cls}: an impulse stays finite`, finite)
  check(`${cls}: ...and is gone a second later`, tail < 1e-6,
    `peak ${peak.toFixed(3)}, tail ${tail.toExponential(2)}`)
}


console.log('\nFilterSVF: trim is a plain output gain, and nothing saturates')
{
  const {driver}       = await import('./driver.js')
  const {peak, dftMag} = await import('./measure.js')
  const LEN = 16384
  const F   = Math.round(300 * LEN / RATE) * RATE / LEN
  const tone = amp => (ch, s, b) =>
    amp * Math.sin(2 * Math.PI * F * (b * BLOCK + s) / RATE)

  // An lp24 well above the tone is unity in its passband, so what is left in
  // the output is the trim and nothing else
  for (const db of [-24, -6, 0, 6, 12, 34]) {
    const d   = await driver('FilterSVF', {type: 'lp24', freq: 18000, trim: db})
    const out = d.run(64, tone(0.5))
    const got = 20 * Math.log10(peak(out[0].subarray(4096)) / 0.5)

    check(`trim ${String(db).padStart(3)}dB`, Math.abs(got - db) < 0.15,
      `${got.toFixed(3)}dB`)
  }

  // The tanh is gone: a loud input with a big trim comes out loud and clean.
  // Measured on an exact DFT bin -- 300Hz is 102.4 cycles of this frame, and a
  // rectangular window leaks that to the third harmonic at -57dB, which reads
  // as distortion that is not there.
  const d   = await driver('FilterSVF', {type: 'lp24', freq: 18000, trim: 12})
  const out = d.run(200, tone(0.9))
  const top = peak(out[0].subarray(8192))
  const h3  = 20 * Math.log10(dftMag(out[0], 8192, LEN, 3 * F, RATE) /
    dftMag(out[0], 8192, LEN, F, RATE))

  check('a loud input is passed, not clipped', 3.5 < top,
    `peak ${top.toFixed(3)}`)
  check('...and stays clean', h3 < -100, `h3 ${h3.toFixed(0)}dB`)
}


console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
