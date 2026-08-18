// Automation lanes: each spans the whole song and puts out 0..1 (see
// src/audio/Automation.js).
//
//   node test/automation.js
//
// Run test/build.sh first.  A lane's default shape is checked against the
// transport position directly: a linear 0 -> 1 ramp means the output IS the
// fraction of the song elapsed, so any drift shows up as a value.
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: Automation} = await import(join(WORK, 'audio/Automation.js'))
const {NO_END} = await import(join(WORK, 'engine/transport.js'))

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


function setup(lanes = 1, curves = [{points: ramp}]) {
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


// Run `blocks` blocks, returning the song position and every lane's last value
function run(s, blocks) {
  const out = []

  for (let b = 0; b < blocks; b++) {
    s.aut.process({}, s.outputs, s.ctx)

    for (let i = 0; i < BLOCK; i++) s.beat += BPS

    // Snapshotted, not read back later: the buffers are reused every block
    out.push({
      at:   s.ctx.songTimed ? s.ctx.songTime + (BLOCK - 1) / RATE : s.beat,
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

// Every sample of the run is where the song says it is, not just the last
const spans = (out, span) =>
  out.every(({at, lane}) => near(lane[0], Math.min(1, at / span), 2e-3))


console.log('a lane spans the song')
{
  const s = setup()
  s.ctx.songLength = 8            // 8 beats = 4s at 120bpm = 1500 blocks
  const out = run(s, 1600)

  check('bars: 0 -> 1 across the song`s beats', spans(out, 8),
    `end ${out.at(-1).lane[0].toFixed(4)}`)

  const mid = out.find(o => 4 <= o.at)
  check('half a song in is half way up', near(mid.lane[0], 0.5, 2e-3))
}

{
  const s = setup()
  s.ctx.songLength = 3
  s.ctx.songTimed  = true
  check('time: 0 -> 1 across the song`s seconds', spans(run(s, 1300), 3))
}

{
  // The audio clock is not the transport's: a lane added mid-session still
  // measures from the song's own zero
  const s = setup()
  s.ctx.songLength = 8
  s.ctx.time       = 123.456
  check('locked to the song, not the audio clock', spans(run(s, 200), 8))
}

console.log('\npast the end')
{
  const s = setup()
  s.ctx.songLength = 1            // half a second: the run goes well past it
  const out = run(s, 400)

  check('holds the last value', near(out.at(-1).lane[0], 1))
  check('...and never wraps back', out.every(o => o.lane[0] <= 1))
}

console.log('\nno song end')
{
  const s = setup()
  const out = run(s, 400)

  check('falls back to a fixed window', spans(out, NO_END))
  check('stays finite', out.every(o => isFinite(o.lane[0])))
}

console.log('\nlanes')
{
  const s = setup(3, [{points: ramp}, {points: half}, {points: ramp}])
  s.ctx.songLength = 8
  const out = run(s, 400)

  check('each lane runs its own shape',
    near(out.at(-1).lane[1], 0.5) && out.at(-1).lane[0] != 0.5,
    `${out.at(-1).lane[0].toFixed(3)}, ${out.at(-1).lane[1].toFixed(3)}`)
  const bare = setup(2, [{points: ramp}])
  bare.ctx.songLength = 8
  check('a lane with no shape of its own reads flat',
    near(run(bare, 5).at(-1).lane[1], 0))
}

{
  // Past the count nothing runs: those lanes are not drawn, so they cannot be
  // wired to and sampling them would be work for nobody
  const s = setup(1, [{points: ramp}, {points: half}])
  s.ctx.songLength = 8
  run(s, 10)

  check('a lane past the count is left alone', s.outputs.out1[0][0] === 0)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
