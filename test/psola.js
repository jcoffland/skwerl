// TD-PSOLA, measured directly.  Three traps make the obvious oracles lie
// here: a pure sine is worthless (the grain's one spectral line misses the
// output comb, so a correct shift reads as silence); an autocorrelation f0
// picks 2P as readily as P, putting octave errors in the MEASUREMENT; and on
// an octave shift the input's harmonic series is a subset of the target's, so
// series energy alone cannot say whether the shift happened.  Hence: a
// harmonically rich source, a comb oracle over a bounded grid, series energy
// on the DISJOINT harmonics for ordinary shifts, and the odd/even balance of
// the target series for the octave.
//
//   test/build.sh && node test/psola.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {dftMag, cents}  from './measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

const {default: PSOLA} = await import(join(here, '.work/algo/PSOLA.js'))

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// Bandlimited saw: rich enough to carry a comb, no aliasing to confuse it
function saw(ph, n = 24) {
  let x = 0
  for (let k = 1; k <= n; k++) x += Math.sin(2 * Math.PI * k * ph) / k
  return x * 0.5
}


// Run a saw at `freq` through a fresh shifter, handing it the true period --
// the tracker that supplies it live is measured in pitchtrack.js, and the
// integrated pair in autotune.js.  Keep the settled second half.
function run(freq, semisAt, secs = 0.8) {
  const p      = new PSOLA()
  const period = freq ? RATE / freq : 0
  const nb     = Math.floor(secs * RATE / BLOCK)
  const inp    = new Float32Array(BLOCK)
  const out    = new Float32Array(BLOCK)
  const pit    = new Float32Array(BLOCK)
  const all    = new Float32Array(nb * BLOCK)
  let ph = 0, t = 0

  for (let b = 0; b < nb; b++) {
    for (let s = 0; s < BLOCK; s++) {
      inp[s] = saw(ph)
      ph += freq / RATE
      if (1 <= ph) ph -= 1
      pit[s] = semisAt(t)
      t += 1 / RATE
    }
    p.process(inp, out, pit, period)
    all.set(out, b * BLOCK)
  }
  return all.subarray(all.length >> 1)
}


// Energy summed over a harmonic series, skipping bins within 3% of `avoid`'s
const series = (x, f, avoid = 0) => {
  let e = 0
  for (let k = 1; k * f < 5000 && k <= 12; k++) {
    const g = k * f
    if (avoid && Math.abs(g / avoid - Math.round(g / avoid)) < 0.03) continue
    e += dftMag(x, 0, x.length, g) ** 2
  }
  return e
}


// Comb pitch: strongest harmonic series on a ±60c grid around `want`
function combF0(x, want) {
  let best = 0, bestF = want
  for (let c = -60; c <= 60; c += 3) {
    const f = want * 2 ** (c / 1200)
    let e = 0
    for (let k = 1; k * f < 5000 && k <= 8; k++)
      e += dftMag(x, 0, x.length, k * f)
    if (best < e) {best = e; bestF = f}
  }
  return bestF
}


// Odd/even balance of the series on `f`: an octave-down that really happened
// fills the odd harmonics the input never had
function oddEven(x, f) {
  let odd = 0, even = 0
  for (let k = 1; k * f < 5000; k++) {
    const m = dftMag(x, 0, x.length, k * f) ** 2
    if (k % 2) odd += m
    else even += m
  }
  return 10 * Math.log10((odd + 1e-30) / (even + 1e-30))
}


const rms = x => {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / x.length)
}

const finite = x => x.every(Number.isFinite)

function dryRms(freq) {
  let s = 0, ph = 0
  for (let i = 0; i < 40000; i++) {
    s += saw(ph) ** 2
    ph += freq / RATE
    if (1 <= ph) ph -= 1
  }
  return Math.sqrt(s / 40000)
}


console.log('\nPSOLA: the shift lands on pitch, at level')
for (const f of [110, 220, 440]) {
  const dry = dryRms(f)

  for (const st of [-12, -7, -3, 0, 3, 7, 12]) {
    const want = f * 2 ** (st / 12)
    const y    = run(f, () => st)
    const c    = cents(combF0(y, want), want)
    const dB   = 20 * Math.log10(rms(y) / dry)

    check(`${f}Hz ${String(st).padStart(3)}st pitch`, Math.abs(c) <= 10,
      `${c.toFixed(0)}c`)

    // Formant preservation reads the 1/f envelope at the SHIFTED comb, so a
    // saw honestly loses ~0.5dB/semitone going up.  What the bound catches
    // is a broken window: silence, or a doubling.
    const floor = st < 0 ? -5 : -5 - 0.3 * st
    check(`${f}Hz ${String(st).padStart(3)}st level`, floor <= dB && dB <= 1,
      `${dB.toFixed(1)}dB`)

    // The series really moved: on a non-octave shift the two combs are
    // mostly disjoint, and the target's disjoint part must dominate
    if (st && Math.abs(st) != 12)
      check(`${f}Hz ${String(st).padStart(3)}st shifted`,
        4 * series(y, f, want) < series(y, want, f))
  }
}


console.log('\nPSOLA: an octave down is not a passthrough')
for (const f of [110, 220, 440]) {
  const y  = run(f, () => -12)
  const oe = oddEven(y, f / 2)
  check(`${f}Hz -12st odd/even`, -6 <= oe, `${oe.toFixed(1)}dB (dry ~ +5)`)
}


console.log('\nPSOLA: ratio 1 is an identity')
{
  // The output is the input delayed exactly 2*maxPeriod once the grid fills
  const p   = new PSOLA()
  const nb  = 300
  const inp = new Float32Array(BLOCK)
  const out = new Float32Array(BLOCK)
  const pit = new Float32Array(BLOCK)
  const x   = new Float32Array(nb * BLOCK)
  const y   = new Float32Array(nb * BLOCK)
  let ph = 0

  for (let i = 0; i < nb * BLOCK; i++) {
    x[i] = saw(ph)
    ph += 220.5 / RATE
    if (1 <= ph) ph -= 1
  }
  for (let b = 0; b < nb; b++) {
    inp.set(x.subarray(b * BLOCK, (b + 1) * BLOCK))
    p.process(inp, out, pit, RATE / 220.5)
    y.set(out, b * BLOCK)
  }

  let se = 0, ss = 0
  for (let i = 20000; i < nb * BLOCK; i++) {
    const e = y[i] - x[i - 1600]
    se += e * e
    ss += x[i - 1600] * x[i - 1600]
  }
  const snr = 10 * Math.log10(ss / (se + 1e-30))
  check('0st reconstructs the input exactly', 60 <= snr,
    `${snr.toFixed(0)}dB`)
}


console.log('\nPSOLA: a shift modulating through zero never glitches')
{
  // ±2st at 3Hz crosses zero every 167ms; ratio 1 is nothing special to the
  // grid, so the output must stay clean -- no clicks where the sign flips
  const y = run(220, t => 2 * Math.sin(2 * Math.PI * 3 * t), 1.2)

  let xm = 0
  const x = []
  let ph = 0
  for (let i = 0; i < 2000; i++) {
    x.push(saw(ph))
    ph += 220 / RATE
  }
  for (let i = 1; i < x.length; i++)
    xm = Math.max(xm, Math.abs(x[i] - x[i - 1]))

  let clicks = 0
  for (let i = 1; i < y.length; i++)
    if (xm * 1.5 < Math.abs(y[i] - y[i - 1])) clicks++

  check('no clicks through zero', !clicks, `${clicks}`)
  check('vibrato finite', finite(y))
  check('ramp finite', finite(run(220, t => Math.min(12, 12 * t), 1.2)))
}


console.log('\nPSOLA: voicing boundaries do not zap')
{
  // Tone bursts with silence gaps: every onset re-anchors the mark chain,
  // which must land on the period grid -- an anchor beside the previous
  // mark makes 2-sample grains at 4-sample steps, a zap at every boundary
  const p   = new PSOLA()
  const nb  = 500
  const inp = new Float32Array(BLOCK)
  const out = new Float32Array(BLOCK)
  const pit = new Float32Array(BLOCK).fill(-12)
  const y   = new Float32Array(nb * BLOCK)
  let ph = 0, xm = 0

  // The gate carries a 2ms fade so the INPUT has no click of its own --
  // otherwise the detector flags the input's edge arriving through the
  // identity path
  const FADE = 96
  let gate = 0

  for (let b = 0; b < nb; b++) {
    // 200ms on, 100ms off
    const on = (b % 113) < 75
    for (let s = 0; s < BLOCK; s++) {
      gate += on ? 1 / FADE : -1 / FADE
      gate = Math.max(0, Math.min(1, gate))
      inp[s] = gate * saw(ph)
      ph += 220 / RATE
      if (1 <= ph) ph -= 1
    }
    p.process(inp, out, pit, on ? RATE / 220 : 0)
    y.set(out, b * BLOCK)
  }

  let dm = 0
  for (let i = 1; i < 2000; i++) {
    ph = i * 220 / RATE
    dm = Math.max(dm, Math.abs(saw(ph % 1) - saw((ph - 220 / RATE) % 1)))
  }
  let clicks = 0
  for (let i = 1; i < y.length; i++)
    if (dm * 1.5 < Math.abs(y[i] - y[i - 1])) clicks++

  check('gated tone at -12st, no clicks', !clicks, `${clicks}`)
  check('gated tone finite', finite(y))
}


console.log('\nPSOLA: ring-stale audio never re-enters')
{
  // A LOW tone (period > 2/3 maxPeriod) that stops while the period keeps
  // being fed: a mark near the write head with a full-period fall would
  // read a lap-stale copy of the dead tone back in -- the background
  // zipper under bass
  const p   = new PSOLA()
  const S   = 250 * BLOCK
  const nb  = 400
  const inp = new Float32Array(BLOCK)
  const out = new Float32Array(BLOCK)
  const pit = new Float32Array(BLOCK).fill(-3)
  const y   = new Float32Array(nb * BLOCK)
  let ph = 0

  for (let b = 0; b < nb; b++) {
    for (let s = 0; s < BLOCK; s++) {
      const t = b * BLOCK + s
      inp[s] = t < S - 480 ? saw(ph) : t < S ? saw(ph) * (S - t) / 480 : 0
      ph += 75 / RATE
      if (1 <= ph) ph -= 1
    }
    p.process(inp, out, pit, RATE / 75)
    y.set(out, b * BLOCK)
  }

  const tail = rms(y.subarray(S + 2600, S + 4900))
  check('a dead bass note stays dead', tail < 0.01, tail.toFixed(4))
}


console.log('\nPSOLA: unvoiced input passes through at fixed latency')
{
  const p   = new PSOLA()
  const n   = 4000
  const x   = new Float32Array(n)
  const out = new Float32Array(n)
  const pit = new Float32Array(BLOCK).fill(7)
  let seed  = 1

  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    x[i] = (seed / 0x3fffffff - 1) * 0.1
  }

  for (let b = 0; b < n / BLOCK; b++)
    p.process(x.subarray(b * BLOCK, (b + 1) * BLOCK),
      out.subarray(b * BLOCK, (b + 1) * BLOCK), pit, 0)

  let match = true
  for (let i = 1600; i < 3900; i++)
    if (1e-7 < Math.abs(out[i] - x[i - 1600])) {match = false; break}

  check('noise delayed exactly 2*maxPeriod', match)
  check('silence in, silence out', !rms(run(0, () => 0, 0.4)))
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
