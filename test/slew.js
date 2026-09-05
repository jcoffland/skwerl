// Slew.  What each check is really guarding:
//
//  - Settled, it must be a WIRE.  A glide that coloured a signal it was not
//    moving would be a glide nobody could leave in a patch.
//  - `rate` must take the time it says: one unit per `up` seconds, and one
//    OCTAVE per `up` seconds under `log`.  That second one is the whole reason
//    the toggle exists, so it is measured as a ratio and at two pitches an
//    octave apart -- which is where a rate in Hz would come apart.
//  - up and down must be independent, or one knob is doing both jobs.
//  - 0 is a jump, and must not arrive as an Infinity in the accumulator.
//  - Where a fresh VOICE starts from, which is the one thing here that has
//    been wrong twice.  Not 0 (the patch is then silent for seconds while the
//    glide crawls up out of sub-audio) and not the voice's own signal either
//    (a component carries twice its polyphony in slots, so a legato note
//    answers on the other one and there is nothing to glide from).
//
//    The case that matters is with the transport ALREADY RUNNING, which is
//    every real one and is what this file missed the first time: an idle voice
//    slot carries a freq of 0, and one block of it was enough.
//
//   test/build.sh && node test/slew.js
import {installGlobals, Engine} from './harness.js'
import {finite} from './measure.js'

await installGlobals()

const RATE  = 48000
const BLOCK = 128
const con   = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

let fails = 0
const check = (ok, what, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? '   ' + detail : ''}`)
}


// A Constant stepped part way through, slewed, and read off the bus
async function slew(from, to, ins, blocks = 200, at = 20) {
  const e = new Engine({rate: RATE})

  await e.load({
    components: {
      v:  {type: 'Constant', x: 0, y: 0, inputs: {value: {value: from}}},
      sl: {type: 'Slew', x: 2, y: 0, inputs: Object.fromEntries(
        Object.entries(ins).map(([k, val]) => [k, {value: val}]))},
      out: {type: 'AudioOut', x: 6, y: 0},
    },
    connections: [
      con('v', 'value', 'sl', 'signal'),
      con('sl', 'signal', 'out', 'audio'),
    ],
  })

  const pre = e.run(at)[0]
  e.setValue('v', 'value', to)
  const post = e.run(blocks - at)[0]

  return {pre, post, e}
}


// Where in `post` the signal first comes within `tol` of its target, in seconds
function settleAt(post, to, tol) {
  for (let i = 0; i < post.length; i++)
    if (Math.abs(post[i] - to) <= tol) return i / RATE

  return Infinity
}


console.log('\nsettled, it is a wire')
{
  // Against the f32 the port actually carries, not against the f64 literal:
  // 0.7 is not representable, so a check against it measures the bus's own
  // rounding and calls it a slew
  const want = Math.fround(0.7)
  const {pre} = await slew(0.7, 0.7, {up: 0.1, down: 0.1})
  let worst = 0
  for (let i = BLOCK; i < pre.length; i++) worst = Math.max(worst,
    Math.abs(pre[i] - want))

  check(worst == 0, 'a signal nothing is moving passes exactly',
    `worst ${worst.toExponential(1)}`)
}

{
  // ...and in log mode too, where a round trip through log2 and pow would not
  // land back on the same float
  const {pre} = await slew(440, 440, {up: 0.1, down: 0.1, log: 1})
  let worst = 0
  for (let i = BLOCK; i < pre.length; i++) worst = Math.max(worst,
    Math.abs(pre[i] - 440))

  check(worst == 0, 'and exactly in log mode, not just closely',
    `worst ${worst.toExponential(1)}`)
}


console.log('\nrate takes the time it says')
for (const [span, secs] of [[1, 0.1], [1, 0.25], [0.5, 0.1]]) {
  const {post} = await slew(0, span, {up: secs, down: secs}, 400)
  const want   = span * secs           // seconds per unit, so this many
  const got    = settleAt(post, span, 1e-4)

  check(Math.abs(got - want) < 0.02 * want + 1 / RATE,
    `${span} unit${span == 1 ? '' : 's'} at ${secs}s/unit`,
    `${(got * 1000).toFixed(1)}ms want ${(want * 1000).toFixed(1)}ms`)
}


console.log('\nlog is a rate in octaves, at any pitch')
{
  // The point of the toggle: an octave takes the same time wherever it starts.
  // In linear units these two glides differ by a factor of eight.
  const lo = settleAt((await slew(110, 220,
    {up: 0.2, down: 0.2, log: 1}, 400)).post, 220, 0.01)
  const hi = settleAt((await slew(880, 1760,
    {up: 0.2, down: 0.2, log: 1}, 400)).post, 1760, 0.05)

  check(Math.abs(lo - 0.2) < 0.01, '110->220Hz takes one octave\'s time',
    `${(lo * 1000).toFixed(1)}ms`)
  check(Math.abs(hi - 0.2) < 0.01, '880->1760Hz takes exactly as long',
    `${(hi * 1000).toFixed(1)}ms`)

  // ...and without it the same two glides differ by the ratio of their spans
  // in Hz, which is the eight-to-one a portamento must not have.  Run long
  // enough for the slow one to actually arrive -- 880 units at 2ms is 1.76s.
  const flo = settleAt((await slew(110, 220,
    {up: 0.002, down: 0.002}, 900)).post, 220, 0.01)
  const fhi = settleAt((await slew(880, 1760,
    {up: 0.002, down: 0.002}, 900)).post, 1760, 0.05)

  check(Math.abs(fhi / flo - 8) < 0.5, 'linear, the high octave takes 8x as long',
    `${(flo * 1000).toFixed(1)}ms vs ${(fhi * 1000).toFixed(1)}ms`)
}


console.log('\nup and down are separate')
{
  const rise = settleAt((await slew(0, 1, {up: 0.05, down: 0.4}, 400)).post,
    1, 1e-4)
  const fall = settleAt((await slew(1, 0, {up: 0.05, down: 0.4}, 600)).post,
    0, 1e-4)

  check(Math.abs(rise - 0.05) < 0.005, 'rising takes `up`',
    `${(rise * 1000).toFixed(1)}ms`)
  check(Math.abs(fall - 0.4) < 0.02, 'falling takes `down`',
    `${(fall * 1000).toFixed(1)}ms`)
}


console.log('\nsmooth is a one-pole')
{
  // One time constant reaches 1 - 1/e of the way, which is what a time
  // constant MEANS -- and is the difference from `rate`, which would be there
  const {post} = await slew(0, 1, {up: 0.1, down: 0.1, mode: 'smooth'}, 400)
  const at     = post[Math.round(0.1 * RATE)]

  check(Math.abs(at - (1 - 1 / Math.E)) < 0.02,
    'one time constant is 63% of the way', at.toFixed(4))
  check(0.99 < post[Math.round(0.5 * RATE)], 'and it does arrive',
    post[Math.round(0.5 * RATE)].toFixed(4))
}


console.log('\nzero is a jump, not an Infinity')
for (const mode of ['rate', 'smooth']) {
  const {post} = await slew(0, 1, {up: 0, down: 0, mode})

  check(post[0] == 1, `${mode}: the first sample is already there`,
    String(post[0]))
  check(finite([post]), `${mode}: and nothing is Infinity or NaN`)
}


// A voice domain, so the slot allocation is the real one
async function noted(ins, notes, voices = 1) {
  const e = new Engine({rate: RATE})

  await e.load({
    components: {
      m:  {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: voices}}},
      sl: {type: 'Slew', x: 2, y: 0, inputs: Object.fromEntries(
        Object.entries(ins).map(([k, v]) => [k, {value: v}]))},
      out: {type: 'AudioOut', x: 6, y: 0},
    },
    connections: [
      con('m', 'freq', 'sl', 'signal'),
      con('sl', 'signal', 'out', 'audio'),
    ],
  })

  const runs = []
  for (const [note, blocks] of notes) {
    if (note) e.noteOn(note)
    runs.push(e.run(blocks)[0])
  }

  return runs
}


console.log('\nwhere a fresh voice starts from')

// A long glide in log space is where this bites hardest: seeded at 0, the
// state is twenty-odd octaves under the note and takes `up` seconds an octave
// to reach it -- half a minute of silence at this setting.
//
// Run with the transport idling first, because that is what a patch does.  A
// note on block 0 is the ONE case where seeding from zero happens to work, and
// checking only that is what let this ship.
for (const idle of [1, 5, 40]) {
  const runs  = await noted({up: 1.5, down: 1.5, log: 1},
    [[null, idle], [45, 60]])
  const first = runs[1][64]

  check(Math.abs(first - 110) < 1,
    `after ${idle} idle block${idle == 1 ? '' : 's'}, the note starts at its ` +
    'own pitch', `${first.toFixed(2)}Hz`)
}

{
  // ...and a second note under the first glides, even though the engine
  // answers it on the other slot.
  //
  // The bus SUMS the voices, so what is captured is slot 0 -- still holding
  // 110, its note never released -- plus the one that is moving.  Reading the
  // sum as a pitch is how this looked like a glide to 330Hz.
  const [, move] = await noted({up: 0.4, down: 0.4, log: 1},
    [[45, 40], [57, 400]])

  const at = s => move[s] - 110

  check(105 < at(0) && at(0) < 130, 'a legato note leaves from the first one',
    `${at(0).toFixed(1)}Hz`)
  check(at(0) < at(9600) && at(9600) < 219, '...and is still on its way',
    `${at(9600).toFixed(1)}Hz`)
  check(Math.abs(at(30000) - 220) < 1, '...and arrives',
    `${at(30000).toFixed(1)}Hz`)
}


// ...and POLY it must not.  Two notes sounding at once are not a glide, and
// seeding one from the other's pitch swoops every new voice in from wherever
// the last one landed -- which is also a click on anything reading the pitch as
// a period, since the grain train's own period is then slewing across an
// interval (which is how this was found).
console.log('\na chord is not a glide')
{
  // The second note arrives while the first is HELD, so both sound.  The bus
  // sums them, so 110 + 220 is the arrival and anything under it is a swoop.
  const [, move] = await noted({up: 1, down: 1, log: 1},
    [[45, 40], [57, 300]], 4)

  const at = s => move[s]

  check(Math.abs(at(64) - 330) < 2, 'the second note starts AT its own pitch',
    `${at(64).toFixed(1)}Hz, want 330 (110 + 220)`)
  check(Math.abs(at(20000) - 330) < 2, '...and stays there',
    `${at(20000).toFixed(1)}Hz`)
}


console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
