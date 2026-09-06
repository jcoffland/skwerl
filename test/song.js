// Curve's `Song` time base: one cycle spans the whole arrangement, whatever
// the song's end is set in.
//
//   node test/song.js
//
// Run test/build.sh first.  What is checked is the head's position, read
// straight off the `env` output -- the default shape is a linear 0 -> 1 ramp,
// so with the bipolar switch off the output IS the position:
//
//  - a song in bars: the curve runs 0 -> 1 across its beats, and `rate`
//    multiplies, so 2 is two passes over the same song
//  - a song in time: the same, measured in seconds off the transport rather
//    than the audio clock, whose zero is not the song's
//  - no song end: nothing to span, so it falls back to a whole note instead of
//    dividing by zero
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: Curve} = await import(join(WORK, 'audio/Curve.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE  = 48000
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)   // beats per sample

const mk     = () => new Float32Array(BLOCK)
const signal = (v, wired = true) => Object.assign(
  [Float32Array.from(new Array(BLOCK).fill(v))], {connected: wired})
const audio  = () => Object.assign([[mk(), mk()]], {connected: false})


function setup(timebase, rate = 1) {
  const ctx = makeCtx(RATE, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(BPS)
  ctx.bpm.fill(BPM)

  const curve  = new Curve(ctx)
  const inputs = {
    timebase, play: 'loop',
    audio:   audio(),
    gate:    signal(0, false),
    mute:    signal(0, false),
    phase:   signal(0, false),
    rate:    signal(rate),
    bipolar: Object.assign(Float32Array.from([0]), {connected: false}),
  }
  const outputs = {audio: [[mk(), mk()]], env: [mk()]}

  return {ctx, curve, inputs, outputs, beat: 0}
}


// Run `blocks` blocks and return the position at the end of each one, along
// with the song position it was taken at -- beats, or seconds when timed.  The
// beat is accumulated per sample off ctx.bps, which is f32 and is what the
// component adds up: a closed-form beat drifts from it, and a hundredth of a
// beat either side of a wrap is the difference between 0 and 1.
function run(s, blocks) {
  const {ctx, curve, inputs, outputs} = s
  const out = []
  const bps = ctx.bps[0]

  for (let b = 0; b < blocks; b++) {
    curve.process(inputs, outputs, ctx)

    for (let i = 0; i < BLOCK; i++) s.beat += bps

    out.push({at: ctx.songTimed ? ctx.songTime + (BLOCK - 1) / RATE : s.beat,
      pos: outputs.env[0][BLOCK - 1]})

    ctx.beat     = s.beat
    ctx.songTime += BLOCK / RATE
    ctx.time     += BLOCK / RATE
  }

  return out
}


const frac = x => x - Math.floor(x)

// Both are positions in a cycle, so 0 and 1 are the same place
const close = (a, b, eps = 1e-5) => {
  const d = Math.abs(a - b)
  return d < eps || 1 - eps < d
}

// Every sample of the run lands where the song says, not just the last
const spans = (out, span, rate = 1) =>
  out.every(({at, pos}) => close(pos, frac(at * rate / span)))


// A song in bars: 8 beats, at 120bpm = 4 seconds, so 1500 blocks covers it
// twice over and the wrap is in there too.
{
  const s = setup('Song')
  s.ctx.songLength = 8
  const out = run(s, 1500)

  check('bars: one pass across the song', spans(out, 8),
    `end ${out.at(-1).pos.toFixed(4)}`)

  // Half way through the song is half way through the curve
  const mid = out.find(o => 4 <= o.at)
  check('bars: half a song in is half way', close(mid.pos, frac(mid.at / 8)))
}

// Rate is a multiplier, exactly as it is for a note division
{
  const s = setup('Song', 2)
  s.ctx.songLength = 8
  check('bars: rate 2 is two passes', spans(run(s, 1500), 8, 2))
}

{
  const s = setup('Song', 0.5)
  s.ctx.songLength = 8
  check('bars: rate 0.5 is half the curve', spans(run(s, 1500), 8, 0.5))
}

// A song set in seconds is measured in seconds
{
  const s = setup('Song')
  s.ctx.songLength = 3
  s.ctx.songTimed  = true
  check('time: one pass across the song', spans(run(s, 1500), 3))
}

// The audio clock is not the transport: a curve added mid-session still starts
// its cycle at the song's zero
{
  const s = setup('Song')
  s.ctx.songLength = 8
  s.ctx.time       = 123.456      // the context has been running a while
  const out = run(s, 200)
  check('bars: locked to the song, not the audio clock', spans(out, 8))
}

{
  const s = setup('Song')
  s.ctx.songLength = 3
  s.ctx.songTimed  = true
  s.ctx.time       = 123.456
  check('time: locked to the transport, not the audio clock',
    spans(run(s, 200), 3))
}

// No song end: a whole note, and nothing infinite
{
  const s = setup('Song')
  const out = run(s, 400)
  check('no song end: falls back to a whole note', spans(out, 4))
  check('no song end: stays finite', out.every(o => isFinite(o.pos)))
}

// The note divisions are what they were
{
  const s = setup('1/1')
  s.ctx.songLength = 8
  check('1/1 is still a whole note', spans(run(s, 400), 4))
}


// ---- Sec: a cycle is a DURATION ------------------------------------------
//
// `rate` the other way up -- seconds a cycle rather than cycles a beat -- so an
// envelope drawn here is the length the knob says and a tempo change does not
// stretch it.  What a drum decay is written against.

// Positions against the AUDIO clock, which is what the absolute modes measure.
// Elapsed from the first sample the head saw, since that is where it started.
function secRun(timebase, rate, blocks) {
  const s   = setup(timebase, rate)
  const t0  = s.ctx.time
  const out = []

  for (let b = 0; b < blocks; b++) {
    s.curve.process(s.inputs, s.outputs, s.ctx)
    out.push({at: s.ctx.time - t0 + (BLOCK - 1) / RATE,
      pos: s.outputs.env[0][BLOCK - 1]})
    s.ctx.time += BLOCK / RATE
  }

  return out
}

{
  const out = secRun('Sec', 2, 1200)
  check('sec: rate 2 is a two-second cycle',
    out.every(({at, pos}) => close(pos, frac(at / 2))),
    `end ${out.at(-1).pos.toFixed(4)}`)
}

{
  const out = secRun('Sec', 0.25, 400)
  check('sec: rate 0.25 is a quarter-second cycle',
    out.every(({at, pos}) => close(pos, frac(at / 0.25))))
}

// The two absolute modes are one another's reciprocal, which is the whole of
// what Sec adds: the same cycle, said the way a duration knob reads
{
  const hz  = secRun('Hz', 4, 400)
  const sec = secRun('Sec', 0.25, 400)
  check('sec: 0.25 s is 4 Hz, sample for sample',
    hz.every((o, i) => close(o.pos, sec[i].pos, 1e-6)))
}

// Nothing in Sec mode reads the beat clock
{
  const slow = setup('Sec', 0.5)
  slow.ctx.bps.fill(BPS / 3)
  slow.ctx.bpm.fill(BPM / 3)
  for (let b = 0; b < 200; b++) {
    slow.curve.process(slow.inputs, slow.outputs, slow.ctx)
    slow.ctx.time += BLOCK / RATE
  }

  const same = secRun('Sec', 0.5, 200)
  check('sec: a third of the tempo is the same envelope',
    close(slow.outputs.env[0][BLOCK - 1], same.at(-1).pos, 1e-6))
}


// ---- changing a setting mid-run ------------------------------------------
//
// Changing the time base swaps the clock the head is measured against -- beats
// for seconds, one origin for another -- and changing the play mode changes
// how elapsed distance folds into a position.  Neither is a reason to start the
// curve over: the head carries on from where it is and wraps as it always did.

// One block of the head's own measure: beats for a note division or a song in
// bars, seconds for Hz and for a song in time.  What a cycle spans divides it.
const BEATS = BLOCK * BPS
const SECS  = BLOCK / RATE

// Forward distance around the cycle, so a wrap inside the block is not a jump
const moved = (before, after) => {
  const d = after - before
  return d < 0 ? d + 1 : d
}

// `step` is how far one block moves the head once the change has landed.  A
// restart lands at 0 and a rebase gone wrong lands anywhere; either way what
// gives it away is a step that is not the block the head actually ran.
const carriesOn = (label, from, change, step, setUp = () => {}) => {
  const s = setup(from)
  s.ctx.songLength = 8
  s.ctx.time       = 7.5      // the audio clock is not at the song's zero
  setUp(s)
  run(s, 300)

  const before = run(s, 1)[0].pos
  change(s)
  const after = run(s, 1)[0].pos

  check(label, close(moved(before, after), step, 2e-3),
    `${before.toFixed(4)} -> ${after.toFixed(4)}`)
}

const base = v => s => s.inputs.timebase = v
const timedSong = s => {s.ctx.songLength = 3; s.ctx.songTimed = true}

carriesOn('1/4 -> 1/1 carries on',     '1/4',  base('1/1'),  BEATS / 4)
carriesOn('1/1 -> Song carries on',    '1/1',  base('Song'), BEATS / 8)
carriesOn('Song -> Hz carries on',     'Song', base('Hz'),   SECS)
// Hz and Sec share a clock, so this one is a rate change and not a rebase
carriesOn('Hz -> Sec carries on',      'Hz',   base('Sec'),  SECS)
carriesOn('Sec -> 1/4 carries on',     'Sec',  base('1/4'),  BEATS)
carriesOn('Hz -> 1/4 carries on',      'Hz',   base('1/4'),  BEATS)
carriesOn('Song -> 1/4 carries on',    'Song', base('1/4'),  BEATS)
carriesOn('loop -> bounce carries on', '1/1',  s => s.inputs.play = 'bounce',
  BEATS / 4)
carriesOn('rate 1 -> 2 carries on',    '1/1',  s => s.inputs.rate = signal(2),
  BEATS / 2)

// A song in seconds is the other clock again, from the other side
carriesOn('timed Song -> 1/1 carries on', 'Song', base('1/1'), BEATS / 4,
  timedSong)
carriesOn('1/1 -> timed Song carries on', '1/1', base('Song'), SECS / 3,
  timedSong)

// What must still restart it: a gate of its own, which is the whole point of
// the edge.  A free run counts as held on -- otherwise a base that normals its
// gate high reads an edge off it -- so this is the check that says the real
// thing still works.
{
  const s = setup('1/1')
  s.inputs.gate = signal(1, true)
  run(s, 300)
  const before = run(s, 1)[0].pos

  s.inputs.gate = signal(0, true)      // release...
  run(s, 1)
  s.inputs.gate = signal(1, true)      // ...and gate it again
  const after = run(s, 1)[0].pos

  check('a gate edge still starts from the top', 0.2 < before && after < 0.01,
    `${before.toFixed(4)} -> ${after.toFixed(4)}`)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
