// Lanes: a lane is a stretch of the arrangement with CLIPS on it (see
// src/audio/Lanes.js, docs/Automation_Clips.md and docs/Lanes.md).
//
// Named for the Automation this began as -- the component is retired and every
// project holding one is converted on the way in (see upgrade.RETIRED) -- but
// what it checks is the clip spine, which did not change with the class.
//
//   node test/automation.js
//
// Run test/build.sh first.  A lane's default shape is checked against the
// transport position directly: a linear 0 -> 1 ramp means the output IS the
// fraction of the lane's own length elapsed, so any drift shows up as a value.
import {join} from 'path'
import {installGlobals, makeCtx, WORK, lanesInputs} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: Lanes} = await import(join(WORK, 'audio/Lanes.js'))
const {sampleCurve} = await import(join(WORK, 'algo/CurveShape.js'))
const {valueAt, endValues, trimTo, edgeTo, moveTo, place, clipAt, phaseOf,
  chopTo, roomAt, MIN_LEN, clampClip, offOf, stretches}
  = await import(join(WORK, 'engine/clips.js'))
const {kindOf, KINDS, CURVE, UNKNOWN} =
  await import(join(WORK, 'engine/kinds/index.js'))
const {extractClips, parseClips, isClip, parseClip, extract}
  = await import(join(WORK, 'engine/Clipboard.js'))
const {curveInBars} = await import(join(WORK, 'engine/upgrade.js'))

const RATE  = 48000
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)

const ramp = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
const half = [{t: 0, v: 0.5, c: 0}, {t: 1, v: 0.5, c: 0}]


// A clip as these were written, a curve over 0..1 of the `bars` it carried, in
// the shape a clip has now: points in bars, and its loop (see
// upgrade.curveInBars).  Every check below is the check it was before.
const C = curveInBars

// One clip at the song's zero, as long as its curve -- which is exactly what a
// lane WAS, so every check below is the check it was before clips existed
const one = (points, bars) => [C({at: 0, len: bars, bars, points})]

// `lanes` is how many are in the ORDER, which is what a Lanes counts by -- a
// lane holding clips but left out of it is one the component does not have
function setup(lanes = 1, clips = [one(ramp, 2)]) {
  const ctx = makeCtx(RATE, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(BPS)
  ctx.bpm.fill(BPM)

  const aut = new Lanes(ctx)
  aut.onEdit({data: {
    lanes: clips.map(list => ({name: '', clips: list})),
    order: clips.map((_, i) => i).slice(0, lanes)}})

  const outputs = {}
  for (let i = 0; i < 16; i++) outputs[`auto${i}`] = [new Float32Array(BLOCK)]

  // Played ONCE from the top, which is what a lane was when these were written:
  // what it holds past its end is the question below (see 'the Lanes loops')
  return {ctx, aut, outputs, beat: 0, inputs: lanesInputs('trigger', true)}
}


// Run `blocks` blocks, returning the beat and every lane's last value
function run(s, blocks) {
  const out = []

  for (let b = 0; b < blocks; b++) {
    s.aut.process(s.inputs, s.outputs, s.ctx)

    for (let i = 0; i < BLOCK; i++) s.beat += BPS

    // Snapshotted, not read back later: the buffers are reused every block
    out.push({
      at:   s.beat,
      lane: Array.from({length: 16},
        (_, i) => s.outputs[`auto${i}`][0][BLOCK - 1]),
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
  const s = setup(1, [one(ramp, 0.5)])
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
  // A curve is as long as its furthest point: a ramp to bar 16 is one pass of
  // a clip as long
  const s = setup(1, [[{at: 0, len: 16,
    points: ramp.map(p => ({...p, t: 16 * p.t}))}]])
  check('a curve as long as its furthest point is one pass of it',
    spans(run(s, 1600), 64))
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
  const s = setup(1, [one(ramp, 0.25)])   // 1 beat: half a second
  const out = run(s, 400)

  check('holds the last value', near(out.at(-1).lane[0], 1))
  check('...and never wraps back', out.every(o => o.lane[0] <= 1))
}

console.log('\nthe Lanes loops at the end of its last clip')
{
  // Ungated, looping: one bar long, so beat 4 is its start again
  const s = setup(1, [one(ramp, 1)])
  s.inputs = lanesInputs()
  const out = run(s, 1600)            // 8.5 beats, twice round
  const at  = o => o.at % 4

  check('it comes round to the start',
    out.every(o => near(o.lane[0], at(o) / 4, 2e-3) || at(o) < 0.01))
  check('...more than once', 8 < out.at(-1).at)
}

{
  // Its length is the LAST clip's end on any lane: a short lane holds while a
  // long one plays on
  const s = setup(2, [one(ramp, 1), one(ramp, 2)])
  s.inputs = lanesInputs()
  const out = run(s, 1400)
  const mid = out.find(o => 6 <= o.at)

  check('a short lane holds until the longest one ends',
    near(mid.lane[0], 1) && near(mid.lane[1], 0.75, 2e-3))
}

{
  // A wired phase is the clock: at half the song's rate, half as far along
  const s = setup(1, [one(ramp, 2)])
  const phase = Object.assign([new Float32Array(BLOCK)], {connected: true})
  s.inputs = {...lanesInputs(), phase}

  const out = []
  for (let b = 0; b < 1200; b++) {
    for (let i = 0; i < BLOCK; i++) {
      const beat = s.beat + (i + 1) * BPS
      phase[0][i] = (beat / 2) % 1
    }
    out.push(...run(s, 1))
  }

  const mid = out.find(o => 4 <= o.at)
  check('a wired phase is the clock', near(mid.lane[0], 0.25, 3e-3),
    `${mid.lane[0].toFixed(4)}`)
}

{
  // Ungated, trigger has nothing to start it
  const s = setup(1, [one(ramp, 1)])
  s.inputs = lanesInputs('trigger')
  check('ungated, trigger waits', run(s, 200).every(o => o.lane[0] == 0))
}

console.log('\nlanes')
{
  // Each lane's own length, which is the point of keeping it with the shape
  const s = setup(2, [one(ramp, 2), one(ramp, 4)])
  const out = run(s, 1600)

  check('lane 0 runs its own 2 bars', spans(out, 8, 0))
  check('lane 1 runs its own 4 bars', spans(out, 16, 1))
}

{
  const s = setup(3, [one(ramp, 2), one(half, 2), one(ramp, 2)])
  const out = run(s, 400)

  check('each lane runs its own shape',
    near(out.at(-1).lane[1], 0.5) && out.at(-1).lane[0] != 0.5,
    `${out.at(-1).lane[0].toFixed(3)}, ${out.at(-1).lane[1].toFixed(3)}`)

  const bare = setup(2, [one(ramp, 2)])
  check('a lane with no shape of its own reads flat',
    near(run(bare, 5).at(-1).lane[1], 0))
}

{
  // Past the count nothing runs: those lanes are not drawn, so they cannot be
  // wired to and sampling them would be work for nobody
  const s = setup(1, [one(ramp, 2), one(half, 2)])
  run(s, 10)

  check('a lane past the count is left alone', s.outputs.auto1[0][0] === 0)
}

console.log('\nclips on a lane')
{
  // Two clips with a gap between them, on one lane: bars 0..2 and 4..6
  const two = [C({at: 0, len: 2, bars: 2, points: ramp}),
    C({at: 4, len: 2, bars: 2, points: half})]
  const ends = endValues(two)

  check('inside the first clip, its own phase',
    near(valueAt(two, 1, ends), 0.5) && near(valueAt(two, 0, ends), 0))
  check('inside the second, its own shape', near(valueAt(two, 5, ends), 0.5))

  // The gap: what the clip before it was putting out AS IT ENDED, which for a
  // 0 -> 1 ramp is 1 and not the 0 it starts at
  check('a gap holds the last value out', near(valueAt(two, 3, ends), 1),
    `${valueAt(two, 3, ends)}`)
  check('...at the moment the clip ends, not where it restarts',
    near(ends[0], 1), `${ends[0]}`)
  check('before the first clip, silence', valueAt(two, -1, ends) === 0)
  check('an empty lane is silent', valueAt([], 5) === 0)

  // A clip covers its start and not its end, so two butted together hand over
  // without a sample from both
  const abut = [C({at: 0, len: 2, bars: 2, points: ramp}),
    C({at: 2, len: 2, bars: 2, points: half})]
  check('a clip owns its start and not its end',
    clipAt(abut, 0) === 0 && clipAt(abut, 2) === 1 &&
    clipAt(abut, 1.999) === 0)
}

{
  // A clip longer than its curve repeats, and the LAST value before a boundary
  // is the curve's end rather than its start
  const rep = [C({at: 0, len: 6, bars: 2, points: ramp})]
  const ends = endValues(rep)

  check('a clip longer than its curve repeats',
    near(phaseOf(rep[0], 1), 0.5) && near(phaseOf(rep[0], 3), 0.5) &&
    near(phaseOf(rep[0], 5), 0.5))
  check('...with a partial last repetition',
    near(phaseOf(C({at: 0, len: 3, bars: 2, points: ramp}), 2.5), 0.25))

  // len is a whole number of periods, so the phase at the end wraps to 0 --
  // and reading that literally would hold the ramp's FIRST value through the
  // gap after it instead of its last
  check('a whole number of repeats still ends on its last value',
    near(ends[0], 1), `${ends[0]}`)
}

{
  // `off` is what a left trim leaves behind: the content stays where it is in
  // time, so the shape does not slide out from under the drag
  const c = C({at: 0, len: 4, bars: 4, points: ramp})
  const t = trimTo(c, 1, 4)

  check('a left trim moves the start and the offset together',
    t.at === 1 && t.len === 3 && t.off === 1)
  check('...and the content stays where it was in time',
    near(phaseOf(t, 2), phaseOf(c, 2)) && near(phaseOf(t, 3.5), phaseOf(c, 3.5)))

  // Dragging the edge back out is not a trim -- it reveals the repetition
  // before the clip -- so it is `edgeTo` that has to undo itself exactly
  const back = edgeTo(edgeTo(c, 'l', 1), 'l', 0)
  check('...so dragging the left edge out and back returns the original',
    back.at === 0 && back.len === 4 && !back.off)
  // Dragging the left edge OUT reveals the repetition before the clip, which
  // is the whole reason the content stays anchored.  Measured on a clip that
  // starts inside the arrangement, since the edge stops at zero.
  const far = C({at: 4, len: 2, bars: 2, points: ramp})
  const out = edgeTo(far, 'l', 2)

  // The offset comes back REDUCED into the curve -- what has to survive the
  // trim is the phase, not the number (see clips.clampClip).  -2 on a 2-bar
  // curve is 0, and plays identically.
  check('...and dragging it out reveals the repeat before it',
    !out.off && out.at === 2 && out.len === 4 &&
    near(phaseOf(out, 3), phaseOf(far, 5), 1e-12))

  check('a right trim leaves the offset alone',
    trimTo(c, 0, 2).len === 2 && !trimTo(c, 0, 2).off)
  check('a trim to nothing is nothing',
    trimTo(c, 0, MIN_LEN / 2) === null && trimTo(c, 4, 8) === null)
}

console.log('\nwhat a clip holds is the kind\'s, where it sits is not')
{
  // The seam the four kinds share (see docs/Lanes.md, engine/kinds/).
  // A clip with no kind is a curve -- which is what every clip ever written is,
  // so nothing already saved needs converting.
  check('no kind is a curve', kindOf({points: ramp}) === KINDS.curve)
  // ...but a kind this build does not have is UNKNOWN, not a curve.  It still
  // resolves, so the clip draws and can be moved and deleted; it feeds no port,
  // so nothing guesses what it would sound like (see engine/kinds/index.UNKNOWN)
  check('an unheard-of kind resolves without becoming a curve',
    kindOf({kind: 'trombone'}) === UNKNOWN)
  check('...and plays nowhere', UNKNOWN.out === null && CURVE.out === 'auto')
  check('a curve says where its payload lives', KINDS.curve.key === 'points')

  // The placement asks the kind what a clip is WORTH, and nothing else
  const c = C({at: 0, len: 4, bars: 4, points: ramp})
  check('the kind answers at a phase',
    kindOf(c).valueAt(c, 0.5) === sampleCurve(ramp, 0.5))

  // The repetition walk is the PLACEMENT's, so every kind gets the same one
  const {list, bars, end} = stretches(C({at: 0, len: 6, bars: 4, points: ramp}))
  check('a clip longer than its curve is walked once per repetition',
    list.length === 2 && bars === 4)
  check('...the first covering the whole curve',
    list[0].phase === 0 && list[0].room === 4)
  check('...and the second what is left of it',
    list[1].phase === 0 && list[1].room === 2)
  check('a clip a whole number of periods long ends on its LAST value',
    stretches(C({at: 0, len: 8, bars: 4, points: ramp})).end === 1)

  // A kind that cannot bake itself hands back nothing, and the clip stands
  check('a chop with nothing to bake leaves the clip alone',
    chopTo({at: 0, len: 4, points: [{t: 0, v: 1}]}).points.length === 1)
}


console.log('\na clip is held to a viable range')
{
  // The state a trim used to be able to write: an offset outside the curve it
  // is an offset INTO.  It played (phaseOf wraps) but nothing could be aimed at
  // it, so the clip was stranded wherever it had drifted to.
  const strayed = {at: 0, len: 8, off: 26,
    points: ramp.map(p => ({...p, t: 4 * p.t})), play: {from: 0, bars: 4}}
  const held    = clampClip(strayed)

  check('an offset outside the curve comes back inside it',
    held.off === 2 && held.off < CURVE.contentBars(held))
  check('...playing exactly what it played before',
    near(phaseOf(held, 3), phaseOf(strayed, 3), 1e-12) &&
    near(phaseOf(held, 7.5), phaseOf(strayed, 7.5), 1e-12))

  // ...and a window of the clip's own, which an older file may carry, is gone:
  // one wider than its curve was the curve
  const wide = C({at: 0, len: 4, bars: 4, span: 99, points: ramp})
  check('an old span wider than the curve is the curve',
    wide.span === undefined && wide.play.bars === 4)
  check('a span left on a clip is dropped',
    clampClip({...wide, span: 2}).span === undefined)
  check('a clip never starts before zero', clampClip({at: -3, len: 4}).at === 0)
  check('a clip is never shorter than the minimum',
    clampClip({at: 0, len: 0}).len === MIN_LEN)

  // Idempotent, which is what lets it run over a loaded file as well as an edit
  check('holding a held clip changes nothing',
    JSON.stringify(clampClip(held)) === JSON.stringify(held))

  // What the view reads is what the DSP wraps to, however the clip got there
  check('offOf agrees with the phase the DSP takes',
    offOf(strayed) === 2 && offOf(held) === 2)

  // The gestures that write one all come through it
  check('a trim cannot strand a clip',
    edgeTo(C({at: 4, len: 2, bars: 2, off: 1, points: ramp}), 'l', 0).off < 2)
  check('a move cannot put one before zero', moveTo(strayed, -5).at === 0)
}


console.log('\ndropping one clip on another')
{
  const at = (a, l) => (C({at: a, len: l, bars: l, points: ramp}))
  const spans = list => list.map(c => `${c.at}..${+(c.at + c.len).toFixed(3)}`)

  check('clear of everything, both stay',
    `${spans(place([at(0, 2)], at(4, 2)))}` === '0..2,4..6')
  check('covered entirely, gone',
    `${spans(place([at(1, 1)], at(0, 4)))}` === '0..4')
  check('overlapped on its right, shortened',
    `${spans(place([at(0, 4)], at(3, 2)))}` === '0..3,3..5')
  check('overlapped on its left, moved up',
    `${spans(place([at(2, 4)], at(0, 3)))}` === '0..3,3..6')

  // Landing wholly inside one splits it, and the right half keeps its phase
  const split = place([C({at: 0, len: 8, bars: 8, points: ramp})], at(3, 2))
  check('landing inside one splits it',
    `${spans(split)}` === '0..3,3..5,5..8')
  check('...and the right half keeps its phase',
    split[2].off === 5 &&
    near(phaseOf(split[2], 6), phaseOf(C({at: 0, len: 8, bars: 8}), 6)))

  check('the result is sorted and does not overlap',
    place([at(6, 2), at(0, 2)], at(3, 1)).every((c, i, l) =>
      !i || l[i - 1].at + l[i - 1].len <= c.at))
}

{
  // Creation is the one thing that never overwrites
  const lane = [C({at: 0, len: 2, bars: 2, points: ramp}),
    C({at: 3, len: 2, bars: 2, points: ramp})]

  check('a new clip takes the room up to the next', roomAt(lane, 2, 4) === 1)
  check('...all of what it asked for where there is room',
    roomAt(lane, 5, 4) === 4)
  check('...and none at all inside a clip', roomAt(lane, 1, 4) === 0)
}

console.log('\nthe lane plays what the clips say')
{
  // Through the DSP, not the arithmetic: a gap between two clips comes out as
  // the held value for every sample of it
  const s = setup(1, [[C({at: 0, len: 1, bars: 1, points: ramp}),
    C({at: 2, len: 1, bars: 1, points: half})]])
  const out = run(s, 3200)          // 4 bars at 120bpm = 8s

  const at = b => out.find(o => b * 4 <= o.at).lane[0]

  check('the first clip runs', near(at(0.5), 0.5, 2e-3), `${at(0.5)}`)
  check('the gap holds its last value', near(at(1.5), 1, 2e-3), `${at(1.5)}`)
  check('the second clip takes over', near(at(2.5), 0.5, 2e-3), `${at(2.5)}`)
  check('and holds past the end', near(at(3.5), 0.5, 2e-3), `${at(3.5)}`)
}

{
  // A seek must not be able to change the answer: the lane is read from the
  // position, and nothing is accumulated as playback goes past.
  //
  // Compared at the SAME position and demanded EXACTLY equal, which is what
  // makes it a statement about state rather than about tolerance: a block is
  // seeded with the beat the straight run reached before it, so the two are
  // sampling the identical instants.
  const clips = [[C({at: 0, len: 1, bars: 1, points: ramp}),
    C({at: 2, len: 1, bars: 1, points: half})]]

  // Ungated, looping: the head is closed-form off the song's beat, which is the
  // only way a seek can land exactly where playing got to
  const loose = () => Object.assign(setup(1, clips), {inputs: lanesInputs()})

  const straight = run(loose(), 3200)
  let worst = 0

  for (const k of [1, 40, 400, 1200, 2000, 3100]) {
    const s = loose()
    s.beat = s.ctx.beat = straight[k - 1].at

    worst = Math.max(worst, Math.abs(run(s, 1)[0].lane[0] - straight[k].lane[0]))
  }

  check('seeking to a position gives what playing to it gives', !worst,
    `max diff ${worst.toExponential(1)}`)
}


console.log('\nthe loop')
{
  // What repeats is the curve's own loop, `play`: moving it changes what is
  // heard and nothing about the shape or the clip (Joseph, 2026-09-19), and
  // editing the shape never moves it (Joseph, 2026-10-04)
  const pts   = ramp.map(p => ({...p, t: 4 * p.t}))       // 0 -> 1 over 4 bars
  const at    = (c, x) => CURVE.valueAt(c, phaseOf(c, x))
  const whole = {at: 0, len: 4, points: pts, play: {from: 0, bars: 4}}

  check('a loop of the whole curve plays it once', near(at(whole, 3), 0.75))

  const half2 = {...whole, play: {from: 0, bars: 2}}
  check('a loop shorter than the clip repeats',
    near(at(half2, 1), 0.25) && near(at(half2, 3), 0.25))
  check('...and never reads past its own end',
    [0, 0.5, 1.9, 2.4, 3.99].every(x => at(half2, x) < 0.5 + 1e-9))

  const back = {...whole, play: {from: 2, bars: 2}}
  check('a loop can start anywhere in the curve',
    near(at(back, 0), 0.5) && near(at(back, 1), 0.75) && near(at(back, 2), 0.5))

  const long = {...whole, play: {from: 0, bars: 6}}
  check('a loop past the furthest point holds its last value',
    near(at(long, 5), 1) && CURVE.extent(long) === 6)

  check('the points never move it',
    CURVE.contentBars({...whole, points: [pts[0], {t: 2, v: 0.5}]}) === 4)

  // `off` is a trim's phase INSIDE the loop, as on every clip
  check('`off` is a phase inside the loop',
    near(at({...half2, off: 1}, 0), 0.25) && near(at({...half2, off: 1}, 1), 0))
  check('...and with no loop yet, the curve loops whole',
    CURVE.loopOf({points: pts}).bars === 4)
}


console.log('\nmoving a clip is not trimming one')
{
  // The phase belongs to the CLIP: sliding one along the lane cannot change
  // what it plays, or where the repeats inside it fall.  This was wrong -- a
  // move went through the trim primitive, so every move re-phased the shape
  // (Joseph, 2026-09-19).
  const c = C({at: 4, len: 4, bars: 2, points: ramp})
  const m = moveTo(c, 9)

  check('a move leaves the offset alone', !m.off && m.at === 9)
  check('...so the shape plays the same wherever it is',
    [0, 0.25, 0.5, 0.9, 1.5, 3.9].every(d =>
      near(phaseOf(m, 9 + d), phaseOf(c, 4 + d), 1e-12)))

  // ...and one carried off the front comes back unshifted, because it never
  // went out there in the first place
  check('a clip cannot be moved before zero', moveTo(c, -3).at === 0)
  check('...and is unshifted when it comes back',
    !moveTo(moveTo(c, -3), 4).off && moveTo(moveTo(c, -3), 4).at === 4)

  // The trim is the one that re-phases, and still does
  const t = edgeTo(c, 'l', 5)
  check('a trim still anchors the content in time',
    t.off === 1 && near(phaseOf(t, 6), phaseOf(c, 6), 1e-12))
  check('...and its left edge stops at zero',
    edgeTo(C({at: 2, len: 2, bars: 2, points: ramp}), 'l', -5).at === 0)
}


console.log('\nchopping a clip to what it shows')
{
  // What it PLAYS must not change: the whole point is to throw away the part
  // that was never heard, so every position in the clip has to come back the
  // same value it did before.
  // Over what the clip COVERS, which is its start and not its end: at the end
  // itself neither clip is playing and the lane holds a value instead, so
  // sampling there compares two answers nobody reads (see endValues)
  const same = (a, b) => {
    let worst = 0
    for (let i = 0; i < 400; i++) {
      const x = a.at + a.len * i / 400
      worst = Math.max(worst, Math.abs(
        CURVE.valueAt(a, phaseOf(a, x)) - CURVE.valueAt(b, phaseOf(b, x))))
    }
    return worst
  }

  // A clip trimmed off its content origin: chopping bakes the trim in
  const cut = C({at: 4, len: 3, bars: 4, off: 1, points: ramp})
  const c1  = chopTo(cut)

  check('a chopped clip owns its whole curve',
    CURVE.contentBars(c1) === 3 && c1.off === undefined && c1.at === 4 &&
    c1.len === 3)
  check('...and plays exactly what it played', same(cut, c1) < 2e-3,
    same(cut, c1).toExponential(1))

  // ...and a repeating one: the repeats become part of the shape
  const rep = C({at: 0, len: 6, bars: 2, points: ramp})
  const c2  = chopTo(rep)

  // Three passes of a two-point ramp: a start and an end for each, the pair at
  // every wrap a hair apart
  check('a repeating clip bakes its repeats in',
    CURVE.contentBars(c2) === 6 && 6 <= c2.points.length,
    `${c2.points.length} points`)
  check('...and plays exactly what it played', same(rep, c2) < 2e-3,
    same(rep, c2).toExponential(1))

  // A BENT curve, which is where this went wrong: the first point of every
  // stretch was synthesized bare, so `c` was dropped from shapes the chop was
  // not cutting at all
  const bent = [{t: 0, v: 0, c: 0.7}, {t: 0.5, v: 1, c: -0.4}, {t: 1, v: 0.2}]
  const keep = C({at: 0, len: 2, bars: 2, points: bent})
  const c3   = chopTo(keep)

  check('an untouched bend survives the chop',
    c3.points[0].c === 0.7 && c3.points[1].c === -0.4,
    JSON.stringify(c3.points.map(p => p.c)))
  check('...and it still plays the same', same(keep, c3) < 1e-9,
    same(keep, c3).toExponential(1))

  // Idempotent: a clip that shows all of its curve already is left as it is
  const whole = C({at: 0, len: 2, bars: 2, points: ramp})
  check('one that already shows its whole curve is unchanged',
    same(whole, chopTo(whole)) < 1e-9)
  check('...and chopping twice changes nothing',
    same(chopTo(c2), c2) < 1e-9)
}


console.log('\nclips on the clipboard')
{
  // Relative to the earliest start and the topmost lane, so a copy keeps its
  // SHAPE wherever it lands
  const picked = [
    {lane: 3, clip: C({at: 8, len: 2, bars: 2, points: ramp})},
    {lane: 5, clip: C({at: 9, len: 1, bars: 1, points: half})},
  ]

  const text = JSON.stringify(extractClips(picked))
  const back = parseClips(text)

  check('a copy is relative to its own corner',
    back.clips[0].at === 0 && back.clips[0].lane === 0 &&
    back.clips[1].at === 1 && back.clips[1].lane === 2)
  check('...and carries the shapes with it',
    back.clips[0].points.length === ramp.length)

  // The two payloads must not be mistaken for each other: the grid pastes
  // components off the same clipboard
  check('a clip payload is not a component payload', !isClip(back))
  check('...nor the other way round',
    parseClips(JSON.stringify({'skwerl-clip': 1, components: {a: {}}})) === null)
  check('anything else parses as nothing',
    parseClips('not json') === null && parseClips('{}') === null)

  // An editor's undo stack, which a config held in `data.history` before undo
  // was the session's, must not ride along on a COMPONENT copy: Ctrl-Z in the
  // pasted component's editor would rewind through edits made to the original
  // (Joseph, 2026-09-19).  No config carries one now (see upgrade.dropHistory),
  // but the copy still drops the key (see Clipboard.DROP).
  {
    const graph = {components: {a: {type: 'Lanes', data: {
      clips: [[C({at: 0, len: 2, bars: 2, points: ramp})]],
      history: {undo: [{patch: []}], redo: [], key: 7},
      _port: 3}}}, connections: []}

    const copy = extract(graph, ['a'])

    check('a copied component carries no undo stack',
      copy.components.a.data.history === undefined)
    check('...and still carries its document',
      copy.components.a.data.clips[0][0].len === 2)
    check('...and no engine bookkeeping either',
      copy.components.a.data._port === undefined)
  }

  // Pasting is placing, so it resolves against what is there by the same rule
  const lane = [C({at: 0, len: 4, bars: 4, points: ramp})]
  const put  = place(lane, {...back.clips[0], at: 2})

  check('a pasted clip overwrites what it lands on',
    put.length === 2 && put[0].len === 2 && put[1].at === 2)
}



console.log('\na curve in bars, its loop its own (Joseph, 2026-10-04)')
{
  const pts = [{t: 0, v: 0}, {t: 1, v: 1}, {t: 3, v: 0.5}]
  const c   = {at: 0, len: 8, points: pts, play: {from: 1, bars: 2}}

  check('it reaches its furthest point', CURVE.extent({points: pts}) === 3)
  check('...or its loop\'s end, where that is further',
    CURVE.extent({...c, play: {from: 2, bars: 3}}) === 5)
  check('its loop is what repeats', CURVE.contentBars(c) === 2)
  check('...from where it starts in the curve', near(CURVE.valueAt(c, 0), 1))

  // What a view draws and edits is 0..1 of the loop, and back
  const shape = CURVE.shape(c)
  check('its shape is 0..1 of its loop', shape[1].t === 0 &&
    shape.at(-1).t === 1 && shape[0].t === -0.5)
  check('...and comes back to bars over the same loop',
    CURVE.unshape(c, shape).every((p, k) => near(p.t, pts[k].t)))

  // ...exactly, where the edit did not move it: there and back, 71 of a 90-bar
  // curve was 71.00000000000001, and every edit wrote every point
  const odd = {at: 0, len: 90, play: {from: 0, bars: 90}, points: [{t: 0, v: 0},
    {t: 71, v: 0.5, out: {t: 1.3, v: 0}}, {t: 26.25 + 1 / 3, v: 1},
    {t: 90, v: 0}].sort((a, b) => a.t - b.t)}
  const moved = CURVE.shape(odd).map((p, k) => k == 1 ? {...p, v: 0.25} : p)
  check('...exactly, where the edit did not move it',
    JSON.stringify(CURVE.unshape(odd, moved).map(p => [p.t, p.out?.t])) ===
    JSON.stringify(odd.points.map(p => [p.t, p.out?.t])))

  // A file is 0..1 of the length it says, and loops all of it
  const got = CURVE.load({points: ramp, bars: 4}, 4)
  check('a file is laid over the bars it says',
    got.points.at(-1).t === 4 && got.play.bars === 4)
  check('...and a clip saves as one', CURVE.file(c).bars === 3 &&
    CURVE.file(c).points.at(-1).t === 1)

  // The old shape, upgraded, plays what it played: phase over 0..1 of `bars`,
  // wrapping round the end of the curve where its region ran off it
  const mod = (x, n) => (x % n + n) % n
  const oldAt = (o, x) => {
    const span = 0 < o.span ? Math.min(o.span, o.bars) : o.bars
    return sampleCurve(o.points, mod((o.off || 0) + mod(x - o.at, span),
      o.bars) / o.bars)
  }
  const bent = [{t: 0, v: 0.2, c: 0.6}, {t: 0.4, v: 1}, {t: 1, v: 0}]
  const olds = {
    'a plain one':                {at: 2, len: 6, bars: 2, points: bent},
    'a trimmed one, its phase':   {at: 2, len: 6, bars: 2, off: 1.5,
      points: bent},
    'a region inside it':         {at: 0, len: 8, bars: 4, off: 1, span: 2,
      points: bent},
    'a region wrapping its end':  {at: 0, len: 8, bars: 4, off: 3, span: 2,
      points: bent},
    'a last point short of 1':    {at: 0, len: 4, bars: 4,
      points: [{t: 0, v: 0}, {t: 0.5, v: 1}]},
  }

  for (const [name, o] of Object.entries(olds)) {
    const c = clampClip(C(o))
    let worst = 0
    for (let i = 0; i < 400; i++) {
      const x = o.at + o.len * i / 400
      worst = Math.max(worst,
        Math.abs(CURVE.valueAt(c, phaseOf(c, x)) - oldAt(o, x)))
    }
    check(`upgraded, ${name} plays what it played`,
      worst < 2e-3 && c.bars === undefined && c.span === undefined,
      worst.toExponential(1))
  }

  check('an upgraded clip upgrades to itself',
    JSON.stringify(C(C(olds['a region wrapping its end']))) ===
    JSON.stringify(C(olds['a region wrapping its end'])))
}


done('automation')
