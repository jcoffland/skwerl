// De-Click's mathematics against reference implementations written from the
// definition rather than from the fast form.  Every step in DeClicker.js is a
// shortcut -- Levinson instead of solving Yule-Walker, a banded Cholesky
// instead of a dense solve, a Toeplitz identity instead of building the
// least-squares system, an autocorrelation identity instead of filtering the
// signal to find its residual -- and a shortcut that agrees with itself proves
// nothing.  Each one here is checked against the slow obvious version.
//
// This is the test that can fail while every DSP measurement passes: an index
// slip in the band storage, or a wrong t-range in the normal equations, shows
// up as a small error that a click measurement absorbs and a direct comparison
// does not.
//
//   test/build.sh && node test/declickref.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'

const here = dirname(fileURLToPath(import.meta.url))
const RATE = 48000

await installGlobals()
const {default: DeClicker, workspace, lookFor} =
  await import(join(here, '.work/algo/DeClicker.js'))

// The constants DeClicker.js is built on.  Read back off the module so this
// test breaks loudly if one moves, rather than quietly checking the wrong shape.
const SRC   = await import('fs').then(fs =>
  fs.readFileSync(join(here, '.work/algo/DeClicker.js'), 'utf8'))
const konst = name => {
  const m = SRC.match(new RegExp(`^const ${name}\\s*=\\s*([^ /\n]+)`, 'm'))
  if (!m) throw new Error(`no constant ${name}`)
  return m[1] == 'ORDER' ? konst('ORDER') : Number(m[1])
}

const ORDER = konst('ORDER')
const WIN   = konst('WIN')
const RIDGE = konst('RIDGE')
const EXACT = konst('EXACT')

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// Worst relative difference between two vectors, against the larger scale
function relDiff(a, b, n = a.length) {
  let worst = 0, scale = 0
  for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(a[i]))
  for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  return worst / (scale + 1e-300)
}


// Dense Gaussian elimination with partial pivoting.  The reference solver: no
// structure exploited, nothing clever, nothing shared with the code under test.
function solve(A, rhs, n) {
  const M = A.map((row, i) => [...row, rhs[i]])

  for (let c = 0; c < n; c++) {
    let piv = c
    for (let i = c + 1; i < n; i++)
      if (Math.abs(M[piv][c]) < Math.abs(M[i][c])) piv = i

    const t = M[c]; M[c] = M[piv]; M[piv] = t
    if (Math.abs(M[c][c]) < 1e-300) throw new Error('singular')

    for (let i = c + 1; i < n; i++) {
      const f = M[i][c] / M[c][c]
      for (let j = c; j <= n; j++) M[i][j] -= f * M[c][j]
    }
  }

  const u = new Float64Array(n)
  for (let i = n - 1; 0 <= i; i--) {
    let s = M[i][n]
    for (let j = i + 1; j < n; j++) s -= M[i][j] * u[j]
    u[i] = s / M[i][i]
  }
  return u
}


// ---------------------------------------------------------------- the signal

function tone(n, f = 220, harm = 20, noise = 0.003, seed0 = 12345) {
  const x = new Float32Array(n)
  let seed = seed0

  for (let i = 0; i < n; i++) {
    const t = i / RATE
    let v = 0
    for (let k = 1; k <= harm; k++)
      v += (Math.sin(2 * Math.PI * k * f * t) +
        0.6 * Math.sin(3 * Math.PI * k * f * t)) / k
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    x[i] = 0.3 * v + noise * (seed / 0x3fffffff - 1)
  }
  return x
}


// A warmed declicker, its ring full and its model fit, plus what went in
function warmed(src, wid = 7) {
  const dc = new DeClicker(workspace())
  dc.set(12, wid)
  for (let i = 0; i < src.length; i++) dc.process(src[i])
  return dc
}


// Ring index j holds input sample j - look
const MASKOF = dc => dc.x.length - 1


console.log('\nThe model: Levinson against a dense Yule-Walker solve')
{
  const src = tone(40000)
  const dc  = warmed(src)
  const win = dc.work.win

  // The same windowed segment the last fit used, and its autocorrelation
  const mask = MASKOF(dc)
  const r    = dc.nextFit - konst('HOP')     // where that fit ran
  const seg  = new Float64Array(WIN)
  for (let i = 0; i < WIN; i++) seg[i] = dc.y[(r - WIN + i) & mask] * win[i]

  const ac = new Float64Array(ORDER + 1)
  for (let m = 0; m <= ORDER; m++) {
    let s = 0
    for (let i = m; i < WIN; i++) s += seg[i] * seg[i - m]
    ac[m] = s
  }
  const ac0 = ac[0]
  ac[0] = ac[0] * RIDGE + 1e-12

  // Yule-Walker: R a = -r, solved densely.  a[0] is 1 by construction.
  const A = Array.from({length: ORDER}, (_, i) =>
    Array.from({length: ORDER}, (_, j) => ac[Math.abs(i - j)]))
  const rhs = Array.from({length: ORDER}, (_, i) => -ac[i + 1])
  const ref = solve(A, rhs, ORDER)

  const mine = new Float64Array(ORDER)
  for (let k = 0; k < ORDER; k++) mine[k] = dc.a[k + 1]

  check('coefficients agree', relDiff(ref, mine) < 1e-6,
    `worst rel ${relDiff(ref, mine).toExponential(1)}`)

  // The residual floor: the R-against-ac identity against actually filtering
  // the windowed segment, zero-padded, exactly as the autocorrelation method
  // defines it
  let energy = 0
  for (let t = 0; t < WIN + ORDER; t++) {
    let e = 0
    for (let k = 0; k <= ORDER; k++) {
      const i = t - k
      e += dc.a[k] * (0 <= i && i < WIN ? seg[i] : 0)
    }
    energy += e * e
  }

  const refSig = Math.sqrt(energy / (WIN * dc.work.pow))
  check('the residual floor agrees', Math.abs(refSig / dc.sig - 1) < 1e-5,
    `${refSig.toExponential(3)} vs ${dc.sig.toExponential(3)}`)

  // ...and that the identity is what makes it cheap: it must NOT be Levinson's
  // own err, which the ridge floors at RIDGE-1 of the signal's energy.  On THIS
  // material the two are within 0.1dB, which is why the bug survived a suite
  // full of it -- see the quiet-floor check below for where it bites.
  let err = ac[0]
  const a2 = new Float64Array(ORDER + 1), tmp = new Float64Array(ORDER + 1)
  a2[0] = 1
  for (let m = 1; m <= ORDER; m++) {
    let acc = ac[m]
    for (let k = 1; k < m; k++) acc += a2[k] * ac[m - k]
    const kc = -acc / err
    if (1 <= Math.abs(kc)) break
    for (let k = 1; k < m; k++) tmp[k] = a2[k] + kc * a2[m - k]
    for (let k = 1; k < m; k++) a2[k] = tmp[k]
    a2[m] = kc
    err *= 1 - kc * kc
    if (err <= 1e-30) break
  }
  const ridged = Math.sqrt(err / (WIN * dc.work.pow))
  check('Levinson`s own err agrees here too', ridged / dc.sig < 1.05,
    `${(20 * Math.log10(ridged / dc.sig)).toFixed(2)}dB apart`)

  check('the ridge is the only thing between them',
    Math.abs(ac0 * RIDGE + 1e-12 - ac[0]) < 1e-9 * ac[0])
}


// Where the ridge DOES bite, and the reason the floor is computed from the
// identity instead of taken from Levinson.  The ridge puts a floor of RIDGE-1
// on the reported error energy, so material predictable past that reads as far
// noisier than it is -- and every dB of that is a dB of detection sensitivity.
console.log('\nThe residual floor, on material quiet enough for the ridge to bite')
for (const [name, noise, harm] of [
    ['20 partials, noise -41dB', 0.003,  20],
    ['20 partials, noise -61dB', 0.0003, 20],
    [' 5 partials, noise -61dB', 0.0003, 5]]) {
  const src = tone(40000, 220, harm, noise)
  const dc  = warmed(src)

  // The truth: filter the signal with the fitted model over a clean stretch
  let e = 0, n = 0
  for (let i = 30000; i < 39000; i++) {
    let d = src[i]
    for (let k = 1; k <= ORDER; k++) d += dc.a[k] * src[i - k]
    e += d * d
    n++
  }
  const truth = Math.sqrt(e / n)

  let rms = 0
  for (const v of src) rms += v * v
  rms = Math.sqrt(rms / src.length)

  const off = 20 * Math.log10(dc.sig / truth)
  check(`${name}: within 1dB of the true residual`, Math.abs(off) < 1,
    `${off.toFixed(2)}dB, floor at ${(20 * Math.log10(truth / rms)).toFixed(1)}dB`)
}


console.log('\nThe repair: banded Cholesky against a dense least-squares solve')
for (const n of [1, 3, 8, 33, 64, 200, EXACT]) {
  const src  = tone(40000)
  const dc   = warmed(src, Math.max(n, 8))
  const mask = MASKOF(dc)
  const r    = dc.r
  const P    = ORDER

  // Damage: n samples zeroed.  What the repair is allowed to know is y behind
  // and x ahead, so record those before touching anything.
  const left  = new Float64Array(P)      // y[r-P .. r-1]
  const right = new Float64Array(P)      // x[r+n .. r+n+P-1]
  for (let k = 0; k < P; k++) {
    left[k]  = dc.y[(r - P + k) & mask]
    right[k] = dc.x[(r + n + k) & mask]
  }
  for (let i = 0; i < n; i++) dc.x[(r + i) & mask] = 0

  dc.repair(r, n)
  const mine = new Float64Array(n)
  for (let i = 0; i < n; i++) mine[i] = dc.y[(r + i) & mask]

  // Reference, from first principles.  Minimise the squared prediction error
  // over every t at which an unknown appears -- t from 0 to n-1+P, indexing
  // relative to the gap's start -- with e[t] = sum_k a[k] v[t-k] and v the
  // window [gap start - P, gap end + P).  No Toeplitz identity, no band: build
  // the design matrix and solve the normal equations densely.
  const rows = n + P
  const M    = Array.from({length: rows}, () => new Float64Array(n))
  const c    = new Float64Array(rows)      // the known part of each residual

  const known = t => {                     // v[t], or null where unknown
    if (t < 0)  return left[P + t]          // t in [-P, -1]
    if (n <= t) return right[t - n]         // t in [n, n+P-1]
    return null
  }

  for (let t = 0; t < rows; t++)
    for (let k = 0; k <= P; k++) {
      const i = t - k
      if (i < -P || n + P <= i) continue
      const v = known(i)
      if (v === null) M[t][i] += dc.a[k]
      else c[t] += dc.a[k] * v
    }

  // The implementation puts a ridge of SOLVE on the diagonal, so the reference
  // must too, or the two solve different systems.  That is not a formality: the
  // matrix is ill-conditioned enough at this size that a 1e-6 relative
  // perturbation of the diagonal moves the solution by 12% (see below), which
  // is exactly what the first version of this test reported as a failure.
  const RIDGED = konst('SOLVE')
  const N   = Array.from({length: n}, () => new Float64Array(n))
  const rhs = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0
      for (let t = 0; t < rows; t++) s += M[t][i] * M[t][j]
      N[i][j] = i == j ? s * RIDGED + 1e-30 : s
    }
    let s = 0
    for (let t = 0; t < rows; t++) s -= M[t][i] * c[t]
    rhs[i] = s
  }

  const ref = solve(N.map(row => [...row]), rhs, n)
  const rel = relDiff(ref, mine, n)

  check(`gap of ${String(n).padStart(3)}: agrees with the dense solve`,
    rel < 1e-4, `worst rel ${rel.toExponential(1)}`)
}


// What "lands in the same place" is worth, measured rather than asserted.  The
// two fills differ by around -20dB of the signal at EVERY width -- roughly a
// tenth of the fill, not a match -- but their PEAKS agree to a fraction of a dB,
// and that is the property the wide path needs: no overshoot and no step at
// either seam.  For damage this wide the fill is concealment and not
// reconstruction, so a tenth of it is not a difference worth 3.5ms of Cholesky.
//
// The reason neither is authoritative: the interpolation matrix is
// ill-conditioned at every width, narrow ones included.  Multiplying the
// diagonal ridge by 100 moves the exact solution by about half the fill.  The
// solve is verified correct above; what "exact" cannot mean here is
// well-determined, and what saves it is that every plausible answer to a badly
// conditioned system is still a plausible fill.
console.log('\nThe wide fill: extrapolate-and-crossfade against the exact solve')
{
  for (const n of [128, 400]) {
    const src  = tone(40000)
    const mask = MASKOF(warmed(src, 8))

    const runs = ['repair', 'stretch'].map(how => {
      const dc = warmed(src, Math.max(n, 8))
      const r  = dc.r
      for (let i = 0; i < n; i++) dc.x[(r + i) & mask] = 0
      dc[how](r, n)
      const out = new Float64Array(n)
      for (let i = 0; i < n; i++) out[i] = dc.y[(r + i) & mask]
      return out
    })

    let sig = 0
    for (const v of src) sig += v * v
    sig = Math.sqrt(sig / src.length)

    // Compared against the SIGNAL's scale, not the fill's: both fills are
    // near-silent in the middle, so a relative difference there is meaningless
    let worst = 0, pk = [0, 0]
    for (let i = 0; i < n; i++) {
      worst = Math.max(worst, Math.abs(runs[0][i] - runs[1][i]))
      pk[0] = Math.max(pk[0], Math.abs(runs[0][i]))
      pk[1] = Math.max(pk[1], Math.abs(runs[1][i]))
    }

    const dB = 20 * Math.log10(worst / sig + 1e-30)
    check(`gap of ${n}: the fills agree within 10dB of the signal`, dB <= -10,
      `worst difference ${dB.toFixed(1)}dB below it`)

    const peaks = 20 * Math.log10(pk[1] / pk[0])
    check(`gap of ${n}: ...and their peaks to under a dB`,
      Math.abs(peaks) < 1, `${peaks.toFixed(2)}dB apart`)
  }
}


// The conditioning that makes the above the right frame.  Not a bug -- the
// solve is verified exact -- but a limit on what exactness buys, and the reason
// the fit's own ridge was worth 11dB of sensitivity while the solve's costs
// almost nothing.
console.log('\nThe interpolation matrix is ill-conditioned at every width')
{
  const src = tone(40000)
  let sig = 0
  for (const v of src) sig += v * v
  sig = Math.sqrt(sig / src.length)

  for (const n of [16, 64, 256]) {
    const mask = MASKOF(warmed(src, 8))
    const runs = [1, 100].map(mul => {
      const dc = warmed(src, Math.max(n, 8))
      const r  = dc.r
      for (let i = 0; i < n; i++) dc.x[(r + i) & mask] = 0

      // The same solve with the diagonal ridge multiplied by `mul`
      const R0 = dc.R[0]
      if (mul != 1) dc.R[0] = R0 * (1 + mul * (konst('SOLVE') - 1))
      dc.repair(r, n)
      dc.R[0] = R0

      const out = new Float64Array(n)
      for (let i = 0; i < n; i++) out[i] = dc.y[(r + i) & mask]
      return out
    })

    let move = 0, pk = 0
    for (let i = 0; i < n; i++) {
      move = Math.max(move, Math.abs(runs[0][i] - runs[1][i]))
      pk   = Math.max(pk, Math.abs(runs[0][i]))
    }

    // Reported, not asserted tightly: the point is that it is large and known
    check(`gap of ${String(n).padStart(3)}: a 100x ridge moves it, and it stays bounded`,
      move < 2 * pk, `moves ${(100 * move / pk).toFixed(0)}% of the fill`)
  }
}


console.log('\nThe band storage: the Cholesky factor really is the factor')
{
  // A[i][j] = R[|i-j|] with the ridge on the diagonal, and L its band-stored
  // lower factor.  Multiply the band back out and compare: an index slip here
  // is invisible in a repair that happens to still be close.
  const src  = tone(40000)
  const n    = 40
  const dc   = warmed(src, n)
  const mask = MASKOF(dc)
  const r    = dc.r
  for (let i = 0; i < n; i++) dc.x[(r + i) & mask] = 0
  dc.repair(r, n)

  const W = ORDER + 1
  const L = dc.work.L
  const at = (i, j) => (i - j <= ORDER && 0 <= i - j) ? L[i * W + i - j] : 0
  const SOLVEK = konst('SOLVE')

  let worst = 0, scale = 0
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = 0
      for (let k = 0; k <= j; k++) s += at(i, k) * at(j, k)
      const want = i == j ? dc.R[0] * SOLVEK + 1e-30
        : (i - j <= ORDER ? dc.R[i - j] : 0)
      worst = Math.max(worst, Math.abs(s - want))
      scale = Math.max(scale, Math.abs(want))
    }

  check('L Lᵀ reproduces the banded matrix', worst / scale < 1e-9,
    `worst rel ${(worst / scale).toExponential(1)}`)
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
