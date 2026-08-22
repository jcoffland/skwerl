// Automation lanes: each runs over a fixed number of bars and puts out 0..1
// (see src/audio/Automation.js).
//
//   node test/automation.js
//
// Run test/build.sh first.  A lane's default shape is checked against the
// transport position directly: a linear 0 -> 1 ramp means the output IS the
// fraction of the lane's own length elapsed, so any drift shows up as a value.
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: Automation} = await import(join(WORK, 'audio/Automation.js'))
const {extendLane} = await import(join(WORK, 'engine/transport.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const RATE  = 48000
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)

const ramp = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
const half = [{t: 0, v: 0.5, c: 0}, {t: 1, v: 0.5, c: 0}]


function setup(lanes = 1, curves = [{points: ramp, bars: 2}]) {
  const ctx = makeCtx(RATE, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(BPS)
  ctx.bpm.fill(BPM)

  const aut = new Automation(ctx)
  aut.onEdit({data: {lanes, labels: [], curves}})

  const outputs = {}
  for (let i = 0; i < 16; i++) outputs[`out${i}`] = [new Float32Array(BLOCK)]

  return {ctx, aut, outputs, beat: 0}
}


// Run `blocks` blocks, returning the beat and every lane's last value
function run(s, blocks) {
  const out = []

  for (let b = 0; b < blocks; b++) {
    s.aut.process({}, s.outputs, s.ctx)

    for (let i = 0; i < BLOCK; i++) s.beat += BPS

    // Snapshotted, not read back later: the buffers are reused every block
    out.push({
      at:   s.beat,
      lane: Array.from({length: 16},
        (_, i) => s.outputs[`out${i}`][0][BLOCK - 1]),
    })

    s.ctx.beat      = s.beat
    s.ctx.songTime += BLOCK / RATE
    s.ctx.time     += BLOCK / RATE
  }

  return out
}

const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps

// Every sample of the run is where the beat says it is, not just the last
const spans = (out, beats, lane = 0) =>
  out.every(({at, lane: v}) => near(v[lane], Math.min(1, at / beats), 2e-3))


console.log('a lane spans its own bars')
{
  const s = setup()                 // 2 bars = 8 beats = 4s at 120bpm
  const out = run(s, 1600)

  check('0 -> 1 across the lane`s beats', spans(out, 8),
    `end ${out.at(-1).lane[0].toFixed(4)}`)

  const mid = out.find(o => 4 <= o.at)
  check('half a lane in is half way up', near(mid.lane[0], 0.5, 2e-3))
}

{
  const s = setup(1, [{points: ramp, bars: 0.5}])
  check('a fractional length runs short', spans(run(s, 500), 2))
}

{
  // Bars are beats, and how many is the project's meter -- the same lane is a
  // different number of beats in 3/4
  const s = setup()
  s.ctx.barBeats = 3
  check('the meter says what a bar is worth', spans(run(s, 1200), 6))
}

{
  // A lane with nothing to say about its length: the UI fills one in on load, so
  // this is the backstop and not a length anything is drawn against on purpose
  const s = setup(1, [{points: ramp}])
  check('no length falls back to a fixed one', spans(run(s, 1600), 16))
}

console.log('\nthe song does not stretch a lane')
{
  const s = setup()
  const was = run(s, 600).at(-1).lane[0]

  for (const [length, timed] of [[8, false], [64, false], [1, false],
    [3, true], [600, true], [0, false]]) {
    const t = setup()
    t.ctx.songLength = length
    t.ctx.songTimed  = timed
    check(`${timed ? 'time' : 'bars'} ${length}: unchanged`,
      near(run(t, 600).at(-1).lane[0], was), `${was.toFixed(4)}`)
  }
}

{
  // The audio clock is not the transport's: a lane added mid-session still
  // measures from the song's own zero
  const s = setup()
  s.ctx.time = 123.456
  check('locked to the beat, not the audio clock', spans(run(s, 200), 8))
}

console.log('\npast its end')
{
  const s = setup(1, [{points: ramp, bars: 0.25}])   // 1 beat: half a second
  const out = run(s, 400)

  check('holds the last value', near(out.at(-1).lane[0], 1))
  check('...and never wraps back', out.every(o => o.lane[0] <= 1))
}

console.log('\nlanes')
{
  // Each lane's own length, which is the point of keeping it with the shape
  const s = setup(2, [{points: ramp, bars: 2}, {points: ramp, bars: 4}])
  const out = run(s, 1600)

  check('lane 0 runs its own 2 bars', spans(out, 8, 0))
  check('lane 1 runs its own 4 bars', spans(out, 16, 1))
}

{
  const s = setup(3, [{points: ramp, bars: 2}, {points: half, bars: 2},
    {points: ramp, bars: 2}])
  const out = run(s, 400)

  check('each lane runs its own shape',
    near(out.at(-1).lane[1], 0.5) && out.at(-1).lane[0] != 0.5,
    `${out.at(-1).lane[0].toFixed(3)}, ${out.at(-1).lane[1].toFixed(3)}`)

  const bare = setup(2, [{points: ramp, bars: 2}])
  check('a lane with no shape of its own reads flat',
    near(run(bare, 5).at(-1).lane[1], 0))
}

{
  // Past the count nothing runs: those lanes are not drawn, so they cannot be
  // wired to and sampling them would be work for nobody
  const s = setup(1, [{points: ramp, bars: 2}, {points: half, bars: 2}])
  run(s, 10)

  check('a lane past the count is left alone', s.outputs.out1[0][0] === 0)
}

// ---- extending a lane to a longer song -----------------------------------
// The whole justification for doing this automatically is that it CANNOT change
// the sound: the points are compensated so each stays on its own bar, and the
// new stretch comes out flat at the value the lane already held past its end.
// That is a claim about output, so it is checked as one.
console.log('extending a lane to a longer song')
{
  // A shape with a few interior points, so a rescale that missed one shows up
  const shape = [{t: 0, v: 0.2, c: 0}, {t: 0.25, v: 0.9, c: 0.4},
    {t: 0.5, v: 0.3, c: -0.3}, {t: 1, v: 0.7, c: 0}]

  const before = run(setup(1, [{points: shape, bars: 4}]), 3200)

  const grown = extendLane({points: shape, bars: 4}, 16)
  check('a shorter lane is grown', grown?.bars === 16)
  check('  and its points compensated',
    grown.points.every((p, i) => near(p.t, shape[i].t / 4, 1e-9)),
    grown.points.map(p => p.t.toFixed(3)).join(' '))
  check('  keeping curvature and value',
    grown.points.every((p, i) => p.v === shape[i].v && p.c === shape[i].c))

  const after = run(setup(1, [grown]), 3200)

  // Sample for sample over the whole run: the original 4 bars AND the hold
  // past them, which is the part the extension is meant to leave alone
  let worst = 0
  for (let i = 0; i < before.length; i++)
    worst = Math.max(worst, Math.abs(before[i].lane[0] - after[i].lane[0]))

  check('the output is unchanged, sample for sample', worst < 1e-6,
    `max diff ${worst.toExponential(1)}`)

  // ...and the far end really is the hold, not a wrap or a ramp
  const tail = after.at(-1).lane[0]
  check('  and past the old end it holds the last value', near(tail, 0.7),
    tail.toFixed(4))

  // Growth only, and idempotent
  check('a lane already long enough is left alone',
    extendLane({points: shape, bars: 16}, 16) === null)
  check('a shortened song does not shrink it',
    extendLane({points: shape, bars: 16}, 4) === null)
  check('a lane with no length of its own is left alone',
    extendLane({points: shape}, 16) === null)
  check('nothing at all is left alone', extendLane(undefined, 16) === null)
}


console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
