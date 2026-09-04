// The unison stack: how a lane's pitch relates to where it is panned, and what
// happens to the sound when the lane count moves.
//
// Both were wrong, and neither looked wrong from the inside:
//
//  - `cents` ran a straight -1..1 across the lane index while the pan law fans
//    the lanes out in PAIRS from a centred first one.  So the two disagreed
//    about which lane was the centre: the -detune extreme landed on the lane
//    panned dead centre, the undetuned lane was panned off to one side, and the
//    interval modes -- already written in pairs -- gave their root a -detune
//    offset.  Every mode still produced a plausible cluster of detunes, which
//    is why it went unnoticed.
//  - nothing about a lane SET was faded.  1/sqrt(n) re-scales every lane
//    already sounding, lanes past the new count stop being summed, and a lane
//    coming back into use resumed from a stale phase at full gain.  The knob
//    used to pick from [1, 3, 5, 7, 15, 31, 63]; counting pairs turned six of
//    those into thirty-one, so a drag became a stream of clicks.
//
//   node test/unison.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './harness.js'
import {driver} from './driver.js'
import {join} from 'path'

await installGlobals()

const {UNISON_MAX, lanesFor} = await import(join(WORK, 'audio/Wavetable.js'))

const BLOCK = 128
const RATE  = 48000
const HZ    = 220

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

// The phase bus PhaseGen would put out, as a function of the sample index
const ramp = (ch, s, b) => (HZ * (b * BLOCK + s) / RATE) % 1

// `phspread` is left off, so a check that does not name it runs at whatever the
// port defaults to
const wt = (vals, opts) => driver('Wavetable',
  {detune: 25, width: 0.5, smooth: 1, bipolar: 1, index: 0, spread: 'even',
    ...vals},
  {audio: 'phase', out: 'signal', ...opts})

// The steepest step the signal takes anywhere in a window.  A click IS a slope
// the signal does not otherwise reach, so this is measured against the same
// signal away from the change rather than against a fixed number -- a unison
// stack beats, so its own slope moves around by several dB over a note.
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


console.log('\nUnison: the lanes fan out in pairs, in pitch as well as in pan')
{
  // Read off the layout the DSP built rather than recomputing it here: the
  // claim is that the two halves of that layout AGREE, and a copy of either
  // formula could not catch them disagreeing.
  const lay = async (vals) => {
    const d = await wt(vals)
    d.run(1, ramp)
    return {l: d.comp.uni.at(0), n: lanesFor(vals.unison)}
  }

  for (const spread of ['even', 'center', 'random', 'octave', 'fifth']) {
    const {l} = await lay({unison: 3, spread})
    check(`${spread}: the centre lane is the root`, l.lr[0] == 0,
      `${(l.lr[0] * 1200).toFixed(1)} cents`)
  }

  // Which side of the image a lane sits on is gr vs gl; which side of the root
  // it sits on is the sign of its detune.  Those have to agree, or the stack is
  // not spread, it is scrambled.  Not `random`, whose whole point is that they
  // are unrelated, and not `fifth`, which climbs rather than pairing.
  for (const spread of ['even', 'center', 'octave']) {
    const {l, n} = await lay({unison: 7, spread})
    let bad = -1

    for (let u = 1; u < n; u++)
      if (Math.sign(l.lr[u]) != Math.sign(l.gr[u] - l.gl[u])) {bad = u; break}

    check(`${spread}: detuned up is panned with its pair`, bad < 0,
      bad < 0 ? `${n} lanes`
        : `lane ${bad} is ${(l.lr[bad] * 1200).toFixed(0)} cents` +
          ` at ${(l.gr[bad] - l.gl[bad]).toFixed(2)}`)
  }

  // ...and the fan still reaches the full detune either side
  const {l, n} = await lay({unison: 7, spread: 'even'})
  let lo = 0, hi = 0
  for (let u = 0; u < n; u++) {
    lo = Math.min(lo, l.lr[u] * 1200)
    hi = Math.max(hi, l.lr[u] * 1200)
  }

  check('the outermost pair is at the full detune',
    Math.abs(lo + 25) < 1e-9 && Math.abs(hi - 25) < 1e-9,
    `${lo.toFixed(1)} .. ${hi.toFixed(1)} cents`)
}


console.log('\nUnison: a lane count that moves steps nothing')
{
  const AT = 300           // far enough in that the stack has drifted apart
  const N  = 400
  const W  = 32 * BLOCK

  for (const [from, to] of [[3, 4], [3, 2], [0, 1], [1, 0], [7, 8], [15, 16],
      [0, 15], [15, 0]]) {
    // At phspread 0, which is the harder case: the lanes are spread only by
    // what the arrival seeds them with
    const d   = await wt({unison: from, phspread: 0})
    const out = d.run(N, ramp, b => {if (b == AT) d.set('unison', to)})
    const at  = AT * BLOCK

    // Both sides of the walk, since the stack the change lands on is a
    // different signal with a slope of its own
    const ref = Math.max(slope(out[0], at - W, at),
      slope(out[0], at + 40 * BLOCK, at + 40 * BLOCK + W))
    const now = slope(out[0], at, at + 16)

    check(`${lanesFor(from)} -> ${lanesFor(to)} lanes`, now < ref * 1.5,
      `${now.toFixed(3)} against the waveform's own ${ref.toFixed(3)}`)
  }
}


console.log('\nUnison: ...and the lanes it adds do not arrive together')
{
  // Seeding an arriving lane at the centre lane's own phase removes the click
  // and replaces it with a swell: 16 lanes walking in coherent measured 10dB
  // over the stack they joined, at every phspread but 1.  They are spread over
  // the same fixed offsets `phspread` scales instead.
  const AT = 300
  const N  = 700

  for (const psp of [0, 0.4, 1]) {
    const d   = await wt({unison: 0, phspread: psp})
    const out = d.run(N, ramp, b => {if (b == AT) d.set('unison', UNISON_MAX)})
    const at  = AT * BLOCK

    const was  = peak(out[0], at - 32 * BLOCK, at)
    const walk = peak(out[0], at, at + 40 * BLOCK)
    const then = peak(out[0], 600 * BLOCK, N * BLOCK)

    check(`1 -> ${lanesFor(UNISON_MAX)} lanes at phspread ${psp}`,
      walk < Math.max(was, then) * 1.3,
      `${walk.toFixed(3)} against ${Math.max(was, then).toFixed(3)}`)
  }
}


console.log('\nUnison: the onset is spread by default, not stacked')
{
  // Every lane starting on the same phase makes the stack n coherent copies
  // summed at its own 1 / sqrt(n), so it comes out sqrt(n) hot until the detune
  // pulls it apart -- and that is a transient, on every note, that nothing
  // after the oscillator can undo.  So the port defaults to full spread.
  const onset = async vals => {
    const d = await wt({unison: UNISON_MAX, detune: 18, ...vals})
    return peak(d.run(32, ramp)[0], 0, 32 * BLOCK)
  }

  const stacked = await onset({phspread: 0})
  const spread  = await onset({})
  const n       = lanesFor(UNISON_MAX)

  check('starting them together is sqrt(n) hot', 4 < stacked / spread,
    `${stacked.toFixed(2)} against ${spread.toFixed(2)} at ${n} lanes`)
  check('...and the default is not that', spread < 1.5,
    `peak ${spread.toFixed(2)}`)
}


console.log('\nUnison: the walk lands exactly on the layout it was going to')
{
  // A walk that stops short leaves every lane at the wrong gain and a departed
  // one still being summed -- quietly, and forever.
  const d = await wt({unison: 3})
  d.run(300, ramp)
  d.set('unison', 8)
  d.run(100, ramp)

  const l = d.comp.uni.at(0)
  let worst = 0
  for (let u = 0; u < l.en; u++)
    worst = Math.max(worst, Math.abs(l.eg[u] - l.gl[u]),
      Math.abs(l.er[u] - l.gr[u]))

  check('the lane count arrives', l.en == lanesFor(8) && 1 <= l.pos,
    `${l.en} lanes at pos ${l.pos}`)
  check('...and so do the gains', worst == 0, `worst ${worst.toExponential(1)}`)
}


console.log('\nUnison: drift moves the ratios and nothing else')
{
  // Off, the layout's own ratios are what the DSP reads -- byte for byte, so
  // the knob at zero cannot cost accuracy either
  const off = await wt({unison: 5, drift: 0})
  off.run(20, ramp)
  const l0 = off.comp.uni.at(0)

  let same = true
  for (let u = 0; u < l0.en; u++) if (l0.ratio[u] != l0.base[u]) same = false
  check('drift 0 leaves ratio == base', same && !l0.drifted)

  // One continuous run, with the knob turned up part way -- as the lane-count
  // checks above do it.  A second run() would restart the phase bus, which the
  // component correctly takes as a hard sync, and the transient from that would
  // be what got measured.
  const AT = 300
  const N  = 800
  const W  = 32 * BLOCK

  const d   = await wt({unison: 5, drift: 0})
  let lr0, gl0

  const out = d.run(N, ramp, b => {
    if (b != AT) return
    const l = d.comp.uni.at(0)
    lr0 = Float64Array.from(l.lr)
    gl0 = Float64Array.from(l.gl)
    d.set('drift', 50)
  })

  const l  = d.comp.uni.at(0)
  const at = AT * BLOCK

  // Every lane has moved, by no more than the knob says, and each by a
  // DIFFERENT amount -- one rate for every lane is one lane's wobble copied,
  // which is not a stack coming apart
  let moved = 0, worst = 0
  const seen = new Set

  for (let u = 0; u < l.en; u++) {
    const cents = 1200 * Math.log2(l.ratio[u] / l.base[u])
    if (1e-9 < Math.abs(cents)) moved++
    worst = Math.max(worst, Math.abs(cents))
    seen.add(l.ratio[u] / l.base[u])
  }

  check('every lane drifts', moved == l.en, `${moved}/${l.en} lanes`)
  check('...by no more than the knob', worst <= 50.0001,
    `worst ${worst.toFixed(1)} cents`)
  check('...and each at its own rate', seen.size == l.en,
    `${seen.size} distinct of ${l.en}`)

  // The level bucketing and the pan law are the layout's, and drift is not
  // allowed anywhere near them
  let lrMoved = false, glMoved = false
  for (let u = 0; u < l.en; u++) {
    if (l.lr[u] != lr0[u]) lrMoved = true
    if (l.gl[u] != gl0[u]) glMoved = true
  }

  check('the level exponents hold still', !lrMoved)
  check('...and so does the pan law', !glMoved)

  // A pitch that moves once a block is still a continuous signal.  Both sides
  // again, since a drifting stack beats differently from a still one.
  const ref = Math.max(slope(out[0], at - W, at),
    slope(out[0], N * BLOCK - W, N * BLOCK))
  const now = slope(out[0], at, at + 16)

  check('turning it up steps nothing', now < ref * 1.5,
    `${now.toFixed(3)} against the waveform's own ${ref.toFixed(3)}`)
}


console.log(`\nunison: ${failed ? `${failed} FAILED` : 'all ok'}`)
process.exit(failed ? 1 : 0)
