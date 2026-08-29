// De-Click: the AR detector and the LSAR repair.  What a declicker has to get
// right is not the click -- it is everything that is NOT one.  So the checks
// that matter here are the negative ones: clean audio must come out
// bit-identical (the repair path is never entered, so anything else is a false
// detection), a noise burst must pass untouched, and silence must stay silent.
//
// Every comparison is against the reference DELAYED by LOOK.  Judging the
// output against the undelayed input measures the lookahead, not the repair.
//
//   test/build.sh && node test/declick.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'
import {driver}         from './driver.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

await installGlobals()
const {lookFor} = await import(join(here, '.work/algo/DeClicker.js'))

// The lookahead follows the width setting, so the delay a test must line up
// against is the one for the width it asked for
const lookAt = secs => lookFor(Math.round(secs * RATE))
const LOOK   = lookAt(0.00015)      // the port default

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(50)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


const db = (x, ref) => 20 * Math.log10(x / ref + 1e-30)


function rms(x, from = 0, to = x.length) {
  let s = 0
  for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / (to - from))
}


// A bandlimited saw plus a fifth, with a noise floor: predictable enough to
// have a real residual floor, unpredictable enough that the floor is not zero.
function music(n, noise = 0.003, f = 220) {
  const x = new Float32Array(n)
  let seed = 12345

  for (let i = 0; i < n; i++) {
    const t = i / RATE
    let v = 0

    for (let k = 1; k <= 20; k++)
      v += (Math.sin(2 * Math.PI * k * f * t) +
        0.6 * Math.sin(3 * Math.PI * k * f * t)) / k

    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    x[i] = 0.3 * v + noise * (seed / 0x3fffffff - 1)
  }

  return x
}


// One block at a time, so `removed` and `gate` can be read as they come
function play(d, x) {
  const n    = Math.floor(x.length / BLOCK) * BLOCK
  const out  = new Float32Array(n)
  const rem  = new Float32Array(n)
  const gate = new Float32Array(n)

  for (let at = 0; at < n; at += BLOCK) {
    d.run(1, (ch, s) => x[at + s])
    out.set(d.outputs.audio[0][0], at)
    rem.set(d.outputs.removed[0][0], at)
    gate.set(d.outputs.gate[0], at)
  }

  return {out, rem, gate, n}
}


// `spots` clicks of `wid` samples at `amp`, on top of `x`
function addClicks(x, spots, amp = 0.6, wid = 1) {
  const y = Float32Array.from(x)
  let sign = 1

  for (const at of spots) {
    for (let i = 0; i < wid; i++) y[at + i] += sign * amp
    sign = -sign
  }

  return y
}


// Two different promises, and both are worth holding.  At 18dB the repair path
// is never entered at all, so anything but a bit-identical output is a false
// detection and the number is exact.  The DEFAULT is more sensitive than that
// on purpose -- it has to be, to catch a click quieter than the music -- and
// what it owes is not silence but a bound: whatever it does to undamaged audio
// stays far enough down to be inaudible.
console.log(`\nDe-Click: clean audio (LOOK ${LOOK})`)
{
  const x = music(RATE)
  const d = await driver('DeClick', {thresh: 18})
  const {out, rem, gate, n} = play(d, x)

  let bad = 0, first = -1
  for (let i = LOOK; i < n; i++)
    if (out[i] !== x[i - LOOK]) {bad++; if (first < 0) first = i}

  check('at 18dB, bit-identical delayed by LOOK', !bad,
    bad ? `${bad} samples differ, first at ${first}` : '')
  check('...nothing removed',  !rem.some(v => v),  '')
  check('...gate never opens', !gate.some(v => v), '')
  check('the first LOOK samples are the priming zeros',
    !out.subarray(0, LOOK).some(v => v))

  const dd = await driver('DeClick')
  const r2 = play(dd, x)
  const err = new Float32Array(r2.n - LOOK)
  for (let i = LOOK; i < r2.n; i++) err[i - LOOK] = r2.out[i] - x[i - LOOK]

  const harm = db(rms(err), rms(x))
  check('at the default, harm stays under -60dB', harm <= -60,
    `${harm.toFixed(1)}dB`)
}


console.log('\nDe-Click: an impulse is taken out')
{
  const clean = music(RATE)
  const spots = []
  for (let at = 8000; at < RATE - 2000; at += 3000) spots.push(at)

  const x = addClicks(clean, spots)
  const d = await driver('DeClick', {thresh: 18})
  const {out, rem, gate, n} = play(d, x)

  // Error against the delayed clean signal, before and after the repair
  let was = 0, is = 0
  for (let i = LOOK; i < n; i++) {
    was += (x[i - LOOK] - clean[i - LOOK]) ** 2
    is  += (out[i] - clean[i - LOOK]) ** 2
  }

  const gain = 10 * Math.log10(was / (is + 1e-30))
  check('error down by 20dB or more', 20 <= gain, `${gain.toFixed(1)}dB`)

  let found = 0
  for (const at of spots) {
    let hit = false
    for (let i = at - 2; i <= at + 4; i++) if (gate[i + LOOK]) hit = true
    if (hit) found++
  }
  check('every click found', found == spots.length,
    `${found}/${spots.length}`)

  // The repair path is the only thing that writes a difference, so `removed`
  // outside a gate would mean the two disagree
  let leak = 0
  for (let i = 0; i < n; i++) if (rem[i] && !gate[i]) leak++
  check('`removed` is empty wherever the gate is shut', !leak, `${leak}`)

  const peak = Math.max(...Array.from(out.subarray(LOOK)).map(Math.abs))
  check('no repair overshoots', peak < 1.2, `peak ${peak.toFixed(3)}`)
}


// A silent gap is interpolated while it is short.  Past about ORDER samples of
// silence it is not, and cannot be by this route: inside a long enough run of
// zeros the neighbours a sample is judged by are themselves zeros, so silence
// predicts silence and the middle of the gap reads as perfectly healthy.  What
// matters there is that it is passed rather than half-repaired -- a wrong guess
// is worse than the gap.
console.log('\nDe-Click: a silent gap, while it is short enough to see')
{
  const clean = music(RATE)

  for (const [wid, want] of [[4, 20], [8, 20], [12, 6], [32, -1]]) {
    const x = Float32Array.from(clean)
    const at = 20000
    for (let i = 0; i < wid; i++) x[at + i] = 0

    const d = await driver('DeClick', {width: 0.0006})
    const {out} = play(d, x)
    const look = lookAt(0.0006)

    const ref = clean.subarray(at, at + wid)
    const err = new Float32Array(wid)
    for (let i = 0; i < wid; i++) err[i] = out[at + look + i] - ref[i]

    const snr = -db(rms(err), rms(ref))
    check(`${String(wid).padStart(2)} samples: `
      + (want < 0 ? 'left alone, not made worse' : `${want}dB SNR or better`),
      want <= snr, `${snr.toFixed(1)}dB`)
  }
}


console.log('\nDe-Click: a transient is not a click')
{
  // A 20ms noise burst: broadband for far longer than any repair may cover
  const x = music(RATE, 0.0005)
  const from = 20000, to = from + Math.round(0.02 * RATE)
  let seed = 999

  for (let i = from; i < to; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    x[i] += 0.7 * (seed / 0x3fffffff - 1)
  }

  const d = await driver('DeClick')
  const {out, gate, n} = play(d, x)

  let touched = 0
  for (let i = from; i < to; i++)
    if (out[i + LOOK] !== x[i] || gate[i + LOOK]) touched++

  check('the burst passes untouched', !touched, `${touched} samples`)

  // ...and the detector recovers behind it rather than staying blind
  let after = 0
  for (let i = to + LOOK; i < n; i++) if (gate[i]) after++
  check('the detector is alive again behind it', after < 0.02 * n, `${after}`)
}


// Damage the width cap refuses is passed through -- and passing it puts it into
// `y`, which is the forward predictors' own history.  For ORDER samples behind
// a declined run the residual is therefore hot for a reason that has nothing to
// do with the audio there, and since the local floor is taken from the clean
// side the confirmation cannot save it: clean samples were nominated, confirmed
// and "repaired" against predictors still holding the click, for error 4.6dB
// under the signal and an outcome WORSE than leaving the input alone.
//
// Two clicks a few samples apart are what provoke it: together they measure
// wider than the default width, so the pair is declined as one run.
console.log('\nDe-Click: clean audio behind a declined run is untouched')
{
  const clean = music(RATE)

  for (const apart of [8, 12, 20]) {
    const at = 20000
    const x  = Float32Array.from(clean)

    x[at] += 0.6
    x[at + apart] -= 0.6

    const d = await driver('DeClick')
    const {out} = play(d, x)

    let bad = 0, first = -1
    for (let i = at - 200; i < at + 600; i++) {
      if (x[i] !== clean[i]) continue          // the damage itself may differ
      if (out[i + LOOK] === x[i]) continue
      bad++
      if (first < 0) first = i - at
    }

    check(`two clicks ${apart} apart: the audio around them is bit-identical`,
      !bad, bad ? `${bad} samples altered, first at click+${first}` : '')
  }
}


// The case this component lives or dies on in an electronic patch.  A gated
// note begins with a step to full amplitude out of silence, and the model --
// fit over that silence -- cannot predict it, so the per-sample test nominates
// it every time.  What saves it is the local floor: the neighbourhood the step
// is judged against is the note, not the silence, and against the note the
// step is nothing special.
console.log('\nDe-Click: a gated note keeps its attack')
{
  const x = music(RATE, 0.003)
  const at = 20000
  for (let i = at - 4000; i < at; i++) x[i] = 0     // gate shut, then open

  const d = await driver('DeClick')
  const {out, gate} = play(d, x)

  let touched = 0
  for (let i = at - 8; i < at + 64; i++)
    if (out[i + LOOK] !== x[i] || gate[i + LOOK]) touched++

  check('the attack is not repaired', !touched, `${touched} samples`)
  check('the step is still a step',
    out[at + LOOK] === x[at] && !out[at + LOOK - 1],
    `${out[at + LOOK].toFixed(4)} after ${out[at + LOOK - 1].toFixed(4)}`)
}


console.log('\nDe-Click: silence and dither are left alone')
{
  const d = await driver('DeClick')
  const {out, gate} = play(d, new Float32Array(RATE / 2))
  check('silence stays silent', !out.some(v => v) && !gate.some(v => v))

  const dither = new Float32Array(RATE / 2)
  let seed = 7
  for (let i = 0; i < dither.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    dither[i] = 3e-5 * (seed / 0x3fffffff - 1)     // about -90dBFS
  }

  const d2 = await driver('DeClick')
  const r2 = play(d2, dither)
  check('a dither floor is never repaired', !r2.gate.some(v => v))
}


console.log('\nDe-Click: crackle')
{
  const clean = music(RATE)
  const spots = []
  let seed = 4242

  for (let at = 4000; at < RATE - 4000; at += 240) {   // 200 per second
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    spots.push(at + (seed % 120))
  }

  const x = addClicks(clean, spots, 0.4, 2)
  const d = await driver('DeClick', {thresh: 18})
  const {out, n} = play(d, x)

  let was = 0, is = 0
  for (let i = LOOK; i < n; i++) {
    was += (x[i - LOOK] - clean[i - LOOK]) ** 2
    is  += (out[i] - clean[i - LOOK]) ** 2
  }

  const gain = 10 * Math.log10(was / (is + 1e-30))
  check('200 clicks/s, error down by 15dB or more', 15 <= gain,
    `${gain.toFixed(1)}dB`)
}


// The measurement that matters when clicks get through.  Sensitivity is set by
// the material's own prediction-error floor: a click has to stand `thresh` above
// it, so every dB off the knob reaches a dB further down into the music.  These
// clicks are QUIETER than the signal, which is what real crackle is -- an
// earlier version of this suite only ever tested clicks louder than the music
// and passed while missing everything below it.
console.log('\nDe-Click: clicks quieter than the music')
{
  const clean = music(RATE)
  const level = rms(clean)
  const spots = []
  for (let at = 8000; at < RATE - 4000; at += 2500) spots.push(at)

  for (const [rel, want] of [[-6, 100], [-12, 100]]) {
    const x = addClicks(clean, spots, level * 10 ** (rel / 20))
    const d = await driver('DeClick')
    const {out, n} = play(d, x)

    let found = 0
    for (const at of spots) {
      let was = 0, is = 0
      for (let i = at - 4; i < at + 12; i++) {
        was += (x[i] - clean[i]) ** 2
        is  += (out[i + LOOK] - clean[i]) ** 2
      }
      if (12 <= 10 * Math.log10(was / (is + 1e-30))) found++
    }

    const pct = 100 * found / spots.length
    check(`${String(rel).padStart(3)}dB clicks: ${want}% or more taken`,
      want <= pct, `${pct.toFixed(0)}%`)
  }

  // Below that the default runs out, and the threshold is the way down -- at
  // the cost of the bit-identical guarantee.  Both halves of that trade are
  // measured here, because neither is obvious and the knob is not monotonic:
  // 12 reaches 6dB deeper than 18 yet catches LESS at -12dB, since a lower
  // floor inflates every click's measured extent until the width cap declines
  // it.
  {
    const x = addClicks(clean, spots, level * 10 ** (-20 / 20))
    const deep = []

    for (const thresh of [18, 12]) {
      const d = await driver('DeClick', {thresh})
      const {out} = play(d, x)
      let found = 0

      for (const at of spots) {
        let was = 0, is = 0
        for (let i = at - 4; i < at + 12; i++) {
          was += (x[i] - clean[i]) ** 2
          is  += (out[i + LOOK] - clean[i]) ** 2
        }
        if (12 <= 10 * Math.log10(was / (is + 1e-30))) found++
      }
      deep.push(100 * found / spots.length)
    }

    check('-20dB clicks: out of reach at the default', deep[0] < 20,
      `${deep[0].toFixed(0)}%`)
    check('...and reached by dropping thresh to 12', 50 <= deep[1],
      `${deep[1].toFixed(0)}%`)
  }
}


// What `width` is for at the top of its range.  A 10 or 100ms scratch is not a
// click and no local statistic tells it from a cymbal crash -- so the cap is the
// decision: left at the default anything that wide runs past it and is passed
// untouched, opened up past the damage it is repaired.  The fill is a smooth
// hole rather than a reconstruction, which is the useful answer: the scratch is
// gone and what replaces it fades out of the music and back into it.
console.log('\nDe-Click: wide damage, when the width allows it')
{
  const clean = music(4 * RATE)
  const level = rms(clean)
  const at = 60000

  for (const ms of [10, 100]) {
    const n = Math.round(ms * RATE / 1000)
    const x = Float32Array.from(clean)
    let seed = 777

    for (let i = 0; i < n; i++) {           // a loud broadband scratch
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      x[at + i] += 3.6 * level * (seed / 0x3fffffff - 1)
    }

    // Left at the default it is not this component's business
    const shut = await driver('DeClick')
    const r1 = play(shut, x)
    let same = true
    for (let i = at; i < at + n; i++)
      if (r1.out[i + LOOK] !== x[i]) same = false
    check(`${String(ms).padStart(3)}ms: passed untouched at the default width`,
      same)

    // Opened past it, the scratch goes
    const secs = 1.2 * ms / 1000
    const open = await driver('DeClick', {width: secs})
    const r2 = play(open, x)
    const look = lookAt(secs)

    const got = new Float32Array(n)
    for (let i = 0; i < n; i++) got[i] = r2.out[at + look + i]

    const left = db(rms(got), level)
    check(`     ...and drops 15dB under the music when opened`,
      left <= -15, `${left.toFixed(1)}dB`)

    // ...without a click at either seam, which is what a fill this wide is for
    let step = 0, ref = 0
    for (let i = at + look - 400; i < at + look + n + 400; i++)
      step = Math.max(step, Math.abs(r2.out[i] - r2.out[i - 1]))
    for (let i = 1000; i < clean.length - 1000; i++)
      ref = Math.max(ref, Math.abs(clean[i] - clean[i - 1]))

    check(`     ...and no step the music does not already make`,
      step <= 1.5 * ref, `${(step / ref).toFixed(2)}x`)
  }
}


// Changing the width moves the lookahead, so it moves where the output is read
// from.  That seam is crossfaded rather than jumped -- a declicker that clicks
// when you adjust it would be a poor joke.
console.log('\nDe-Click: the width knob may be turned while it runs')
{
  const x = music(2 * RATE)
  const d = await driver('DeClick')
  const n = Math.floor(x.length / BLOCK) * BLOCK
  const out = new Float32Array(n)

  for (let at = 0; at < n; at += BLOCK) {
    if (at == 24 * BLOCK) d.set('width', 0.02)      // 0.15ms -> 20ms, mid-run
    if (at == 80 * BLOCK) d.set('width', 0.00015)   // ...and back
    d.run(1, (ch, s) => x[at + s])
    out.set(d.outputs.audio[0][0], at)
  }

  let step = 0, ref = 0
  for (let i = 1; i < n; i++) step = Math.max(step, Math.abs(out[i] - out[i-1]))
  for (let i = 1; i < x.length; i++) ref = Math.max(ref, Math.abs(x[i] - x[i-1]))

  check('no step the music does not already make', step <= 1.5 * ref,
    `${(step / ref).toFixed(2)}x`)
  check('and it is still passing audio afterwards',
    0.5 < rms(out, n - 4000, n) / rms(x, 0, 4000),
    `${(rms(out, n - 4000, n) / rms(x, 0, 4000)).toFixed(2)}x`)
}


// Every constant in DeClicker.js was swept against the 220Hz tone above, so
// this is the check that none of them is fitted to it.  A vowel, a drum track
// and a quiet passage, at the shipped defaults: what they are owed is that
// undamaged audio survives and that clicks do not simply stop being found.
console.log('\nDe-Click: material the constants were not tuned on')
{
  const rnd = seed => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x3fffffff - 1
  }
  const N = 2 * RATE

  const KINDS = {
    'a vowel, 3 formants': () => {
      const x = new Float32Array(N), n = rnd(31337)
      const F = [[700, 1], [1220, 0.5], [2600, 0.25]]

      for (let i = 0; i < N; i++) {
        const t  = i / RATE
        const f0 = 120 * (1 + 0.02 * Math.sin(2 * Math.PI * 4 * t))
        let v = 0

        for (let k = 1; k <= 40; k++) {
          const f = k * f0
          let g = 0
          for (const [fc, a] of F) g += a / (1 + ((f - fc) / 120) ** 2)
          v += g * Math.sin(2 * Math.PI * f * t) / Math.sqrt(k)
        }
        x[i] = 0.25 * v + 0.002 * n()
      }
      return x
    },

    'kicks and hats':      () => {
      const x = new Float32Array(N), n = rnd(4242)
      for (let i = 0; i < N; i++) x[i] = 0.002 * n()

      for (let b = 0; b * 12000 < N; b++) {
        const at = b * 12000
        for (let i = 0; i < 6000 && at + i < N; i++)
          x[at + i] += 0.6 * Math.exp(-i / 1400) * Math.sin(
            2 * Math.PI * (55 - 20 * Math.exp(-i / 400)) * i / RATE)

        for (const off of [6000, 9000])
          for (let i = 0; i < 1800 && at + off + i < N; i++)
            x[at + off + i] += 0.25 * Math.exp(-i / 300) * n()
      }
      return x
    },

    'a quiet passage':     () => {
      const x = new Float32Array(N), n = rnd(77)
      for (let i = 0; i < N; i++) {
        const t = i / RATE
        let v = 0
        for (let k = 1; k <= 12; k++) v += Math.sin(2 * Math.PI * k * 330 * t) / k
        x[i] = 0.02 * v + 0.0002 * n()
      }
      return x
    },
  }

  for (const [name, gen] of Object.entries(KINDS)) {
    const clean = gen()
    const level = rms(clean)
    const spots = []
    for (let at = 8000; at < N - 8000; at += 4000) spots.push(at)

    const d1 = await driver('DeClick')
    const r1 = play(d1, clean)
    const err = new Float32Array(r1.n - LOOK)
    for (let i = LOOK; i < r1.n; i++) err[i - LOOK] = r1.out[i] - clean[i - LOOK]

    const harm = db(rms(err), level)
    check(`${name.padEnd(21)} clean audio: harm under -50dB`, harm <= -50,
      `${harm.toFixed(1)}dB`)

    const x = addClicks(clean, spots, level * 10 ** (-12 / 20))
    const d2 = await driver('DeClick')
    const r2 = play(d2, x)

    let found = 0
    for (const at of spots) {
      let was = 0, is = 0
      for (let i = at - 4; i < at + 12; i++) {
        was += (x[i] - clean[i]) ** 2
        is  += (r2.out[i + LOOK] - clean[i]) ** 2
      }
      if (12 <= 10 * Math.log10(was / (is + 1e-30))) found++
    }

    const pct = 100 * found / spots.length
    check(`${' '.repeat(21)} ...and half the clicks are found`, 50 <= pct,
      `${pct.toFixed(0)}%`)
  }
}


// The width knob is in seconds and converts through ctx.rate, so a click of the
// same DURATION must be handled the same at any rate.  The cap inside is in
// samples, which is what could go wrong.
console.log('\nDe-Click: the same click at three sample rates')
for (const rate of [44100, 48000, 96000]) {
  const n = Math.floor(2 * rate / BLOCK) * BLOCK
  const clean = new Float32Array(n)
  let seed = 12345

  for (let i = 0; i < n; i++) {
    const t = i / rate
    let v = 0
    for (let k = 1; k <= 20; k++)
      v += (Math.sin(2 * Math.PI * k * 220 * t) +
        0.6 * Math.sin(3 * Math.PI * k * 220 * t)) / k
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    clean[i] = 0.3 * v + 0.003 * (seed / 0x3fffffff - 1)
  }

  const spots = []
  for (let at = 0.2 * rate; at < n - 0.2 * rate; at += 0.1 * rate)
    spots.push(Math.round(at))

  const x = addClicks(clean, spots, 0.6)
  const d = await driver('DeClick', {}, {rate})
  const look = lookFor(Math.round(0.00015 * rate))
  const out = new Float32Array(n)

  for (let at = 0; at < n; at += BLOCK) {
    d.run(1, (ch, s) => x[at + s])
    out.set(d.outputs.audio[0][0], at)
  }

  let was = 0, is = 0
  for (let i = look; i < n; i++) {
    was += (x[i - look] - clean[i - look]) ** 2
    is  += (out[i] - clean[i - look]) ** 2
  }

  const gain = 10 * Math.log10(was / (is + 1e-30))
  check(`${rate}Hz: clicks down 20dB or more`, 20 <= gain,
    `${gain.toFixed(1)}dB, latency ${(1000 * look / rate).toFixed(2)}ms`)
}


// Each channel gets its own declicker, so damage in one must not move the
// other.  The driver feeds both channels the same thing, so this drives them
// by hand.
console.log('\nDe-Click: damage in one channel stays there')
{
  const left  = music(RATE)
  const right = music(RATE, 0.003, 277)     // a different note, decorrelated
  const at = 20000

  const hit = Float32Array.from(left)
  hit[at] += 0.6

  const d = await driver('DeClick')
  const n = Math.floor(RATE / BLOCK) * BLOCK
  const out = [new Float32Array(n), new Float32Array(n)]

  for (let b = 0; b * BLOCK < n; b++) {
    const off = b * BLOCK
    d.run(1, (ch, s) => (ch ? right : hit)[off + s])
    for (let ch = 0; ch < 2; ch++) out[ch].set(d.outputs.audio[0][ch], off)
  }

  let moved = 0
  for (let i = LOOK; i < n; i++) if (out[1][i] !== right[i - LOOK]) moved++
  check('the undamaged channel is untouched', !moved, `${moved} samples`)

  let was = 0, is = 0
  for (let i = at - 4; i < at + 12; i++) {
    was += (hit[i] - left[i]) ** 2
    is  += (out[0][i + LOOK] - left[i]) ** 2
  }
  check('...and the damaged one is repaired',
    20 <= 10 * Math.log10(was / (is + 1e-30)),
    `${(10 * Math.log10(was / (is + 1e-30))).toFixed(1)}dB`)
}


console.log('\nDe-Click: the threshold decides how much is taken')
{
  const clean = music(RATE)
  const x = addClicks(clean, [10000, 14000, 18000, 22000], 0.12)
  const counts = []

  for (const thresh of [6, 18, 36]) {
    const d = await driver('DeClick', {thresh})
    const {gate} = play(d, x)
    let runs = 0
    for (let i = 1; i < gate.length; i++) if (gate[i] && !gate[i - 1]) runs++
    counts.push(runs)
  }

  check('a higher threshold repairs no more than a lower one',
    counts[2] <= counts[1] && counts[1] <= counts[0], counts.join(' / '))
  check('the lowest threshold finds all four', 4 <= counts[0], `${counts[0]}`)
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
