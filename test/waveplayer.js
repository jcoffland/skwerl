// Playing a buffer at a length and a pitch that move while it plays.
//
// The offline stretch is checked by what it hands back; this one has to be
// PULLED, a block at a time, so what is checked is the two rates it runs at:
// how fast it consumes the clip, and what comes out the other end.  Those are
// separate -- a stretch changes the first and not the pitch, a shift changes
// the pitch and not the first -- and an implementation that confuses them
// sounds plausible until a stretch quietly transposes.
//
//   node test/waveplayer.js   (regenerate test/.work first: test/build.sh)
import {installGlobals} from './harness.js'

await installGlobals()

const {default: WavePlayer} = await import('./.work/algo/WavePlayer.js')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE  = 48000
const N     = RATE                      // a second of it
const BLOCK = 128

const tone = hz => Float32Array.from({length: N},
  (_, i) => Math.sin(2 * Math.PI * hz * i / RATE))


// Pull `secs` of output, returning it and where the read head ended up
const pull = (wp, secs) => {
  const n   = Math.round(secs * RATE)
  const out = [new Float32Array(n)]
  const buf = [new Float32Array(BLOCK)]

  for (let at = 0; at < n; at += BLOCK) {
    wp.process(buf, BLOCK)
    out[0].set(buf[0].subarray(0, Math.min(BLOCK, n - at)), at)
  }

  return out[0]
}


// The strongest bin, which is the pitch it came out at
const peakHz = (data, lo = 200, hi = 1200) => {
  let best = 0, at = 0

  for (let hz = lo; hz < hi; hz += 0.5) {
    let re = 0, im = 0

    for (let i = 0; i < data.length; i++) {
      const t = 2 * Math.PI * hz * i / RATE
      re += data[i] * Math.cos(t)
      im += data[i] * Math.sin(t)
    }

    if (best < re * re + im * im) {
      best = re * re + im * im
      at   = hz
    }
  }

  return at
}


// The vocoder unless a test says otherwise: these check that a stretch holds
// the pitch, which is the vocoder's job and expressly not resampling's
const player = (stretch = 1, pitch = 0, algo = 'ipl', hz = 440) => {
  const wp = new WavePlayer()

  wp.load([tone(hz)], RATE)
  wp.loop    = true
  wp.stretch = stretch
  wp.pitch   = pitch
  wp.algo    = algo
  wp.seek(0)

  return wp
}


check('a player resamples until it is told otherwise',
  new WavePlayer().algo == 'resample')


// --- How fast the clip is consumed -----------------------------------------
// A stretch of 2 means half a second of clip makes a second of sound
for (const stretch of [0.5, 1, 2, 4]) {
  const wp = player(stretch)

  wp.loop = false
  pull(wp, 0.25)

  const want = 0.25 * RATE / stretch
  const got  = wp.sourcePos

  check(`a stretch of ${stretch} reads the clip at 1/${stretch}`,
    Math.abs(got - want) < RATE * 0.02,
    `${got.toFixed(0)} of ${want.toFixed(0)} samples in`)
}


// --- ...and what comes out --------------------------------------------------
for (const stretch of [0.5, 2, 3]) {
  const out = pull(player(stretch), 0.35).subarray(4096, 4096 + 8192)

  check(`...and does not move the pitch at ${stretch}`,
    Math.abs(peakHz(out) - 440) < 5, `${peakHz(out).toFixed(1)}Hz`)
}


for (const [semis, want] of [[12, 880], [-12, 220], [7, 659.26]]) {
  const out = pull(player(1, semis), 0.35).subarray(4096, 4096 + 8192)
  const got = peakHz(out, 150, 1200)

  check(`a shift of ${semis} lands on ${want.toFixed(0)}Hz`,
    Math.abs(got - want) < want * 0.02, `${got.toFixed(1)}Hz`)
}


// The two together: the shift must not drag the read rate with it
const both = player(2, 12, 'ipl')
both.loop = false
pull(both, 0.25)

check('a shift and a stretch keep their own jobs',
  Math.abs(both.sourcePos - 0.125 * RATE) < RATE * 0.02,
  `${both.sourcePos.toFixed(0)} of ${(0.125 * RATE).toFixed(0)}`)


// --- Nothing that would be heard as a fault --------------------------------
const clean = pull(player(2), 0.4)
let peak = 0
for (const v of clean) peak = Math.max(peak, Math.abs(v))

check('no sample comes back over full scale', peak < 1.2, peak.toFixed(3))

// The priming frames are discarded on seek, so the very first block is sound
let head = 0
for (let i = 0; i < 512; i++) head = Math.max(head, Math.abs(clean[i]))

check('...and it is sounding from the first block', 0.2 < head,
  `${head.toFixed(3)} in the first 512`)


// --- Left alone -------------------------------------------------------------
// At its own length and pitch the clip must come back as itself.  A phase
// vocoder at ratio 1 is not transparent -- it smears transients and leaves a
// phasiness -- so a player that always runs one sounds unlike the same sample
// played by anything else, which is the whole complaint.
{
  const src = tone(440)
  const wp  = new WavePlayer()

  wp.load([src], RATE)
  wp.loop = false
  wp.seek(0)

  const got = pull(wp, 0.2)
  let worst = 0

  for (let i = 0; i < got.length; i++)
    worst = Math.max(worst, Math.abs(got[i] - src[i]))

  check('at unity the clip comes back sample for sample', worst < 1e-6,
    worst.toExponential(2))
}


// --- Resampling -------------------------------------------------------------
// The other way of stretching: the clip is read at another rate, so its pitch
// comes with it.  That is the difference between the two, and the reason both
// are offered -- a player that held the pitch here would be the wrong one.
{
  const wp = player(0.5, 0, 'resample')
  const out = pull(wp, 0.2).subarray(2048, 2048 + 8192)

  check('resampling takes the pitch with the length',
    Math.abs(peakHz(out, 400, 1200) - 880) < 10,
    `${peakHz(out, 400, 1200).toFixed(1)}Hz`)

  // ...and it never touches a vocoder, however far it is pushed
  const far = player(4, 0, 'resample')
  pull(far, 0.05)
  check('...and is read straight through, whatever the ratio', far.plainly)
}


// --- Crossing unity ---------------------------------------------------------
// A plain read cannot stretch, so leaving unity has to switch to the vocoder.
// Coming back must NOT switch back: a drag wanders over 1x again and again,
// and every crossing would re-prime the overlap-add -- a click each way.
{
  const wp = player(1)

  pull(wp, 0.05)
  check('a run at unity is read straight through', wp.plainly)

  wp.stretch = 1.5
  pull(wp, 0.05)
  check('...and switches when it has to', !wp.plainly)

  wp.stretch = 1
  pull(wp, 0.05)
  check('...but does not switch back mid-run', !wp.plainly)

  // Only starting again puts it back on the straight path
  wp.seek(0)
  check('...until it starts again', wp.plainly)
}


// --- Into more channels than the clip has ------------------------------------
// A ring read CONSUMES, so a mono clip filling a stereo output must not read
// the same ring twice: the second channel would get the next samples instead
// of the same ones, and the ring would drain at twice the rate the player
// thinks.  That is not silence or a click -- it plays, and it sounds wrong.
{
  const wp = player(1)
  const n  = 4096
  const st = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
  const got = [new Float32Array(n), new Float32Array(n)]

  for (let at = 0; at < n; at += BLOCK) {
    wp.process(st, BLOCK)
    got[0].set(st[0], at)
    got[1].set(st[1], at)
  }

  // The player fills what it has; the caller spreads it (see WavePreview)
  let same = true
  for (let i = 0; i < n && same; i++)
    same = got[1][i] == 0 || got[1][i] == got[0][i]

  check('a mono clip does not read its one ring twice', same,
    'second channel is not the next block of samples')

  // ...and what it did produce is still the tone, not every other frame of it
  const mono = pull(player(1), 0.2)
  let worst = 0
  for (let i = 1024; i < 3072; i++)
    worst = Math.max(worst, Math.abs(got[0][i] - mono[i]))

  check('...and the samples it hands over are contiguous', worst < 1e-6,
    worst.toExponential(2))
}


// --- Looping ----------------------------------------------------------------
const lap = player(1)
lap.setRegion(0, RATE / 4)
lap.seek(0)
pull(lap, 0.4)          // past the end of a quarter-second region

check('a region loops rather than running out',
  lap.sourcePos < RATE / 4 && !lap.ended,
  `read head at ${lap.sourcePos.toFixed(0)} of ${RATE / 4}`)

const once = player(1)
once.setRegion(0, RATE / 4)
once.loop = false
once.seek(0)
const tail = pull(once, 0.4)

check('...and stops where it is told not to', once.ended)

let quiet = 0
for (let i = tail.length - 512; i < tail.length; i++)
  quiet = Math.max(quiet, Math.abs(tail[i]))

check('...with silence after it, not the clip again', quiet < 0.01,
  quiet.toFixed(4))

// It has to get there down a ramp: stopping on whatever sample the waveform
// was on is a step, and a step is the click you hear at the end of a clip
let last = 0
for (let i = 0; i < tail.length; i++) if (0.01 < Math.abs(tail[i])) last = i

check('...having faded into it rather than stopped on a step',
  Math.abs(tail[last]) < 0.2,
  `last sound ${Math.abs(tail[last]).toFixed(3)} at ${last}`)

// ...and the fade has to be OVER the clip's own end, not a held sample decayed
// in its place: the last stretch of the clip must still be what plays
{
  const src = tone(440)
  const wp  = new WavePlayer()

  wp.load([src], RATE)
  wp.setRegion(0, 8192)
  wp.loop = false
  wp.seek(0)

  const got = pull(wp, 8192 / RATE)
  let worst = 0

  // Right up to where the fade begins, it is the clip untouched
  for (let i = 0; i < 8192 - 256; i++)
    worst = Math.max(worst, Math.abs(got[i] - src[i]))

  check('...over the clip\'s own end, not a sample held and decayed',
    worst < 1e-6, worst.toExponential(2))

  // And what is in the fade is still the clip, just quieter
  let moving = 0
  for (let i = 8192 - 200; i < 8192 - 40; i++)
    if (got[i] != got[i - 1]) moving++

  check('...with the clip still moving underneath it', 100 < moving,
    `${moving} of 160 samples differ from the one before`)
}


// --- Changed while it plays -------------------------------------------------
// The whole point: a value moves and the next frame uses it, with no reload
const live = player(1)
pull(live, 0.1)
const before = live.sourcePos
live.stretch = 4
pull(live, 0.1)
const after = live.sourcePos - before

check('a stretch changed mid-play takes effect at once',
  Math.abs(after - 0.1 * RATE / 4) < RATE * 0.02,
  `${after.toFixed(0)} of ${(0.1 * RATE / 4).toFixed(0)} samples`)

console.log(failed ? `\nwaveplayer: ${failed} FAILED` : '\nwaveplayer ok')
process.exit(failed ? 1 : 0)
