// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a player reads when a sample is a DOCUMENT (see engine/SampleSource.js,
// docs/Sample_Clips.md).
//
// Every fixture is a RAMP: the sample at file frame `i` is `i / N`, so what
// comes back says which frame was read and the check can be about position
// rather than about a level.  Cubic interpolation is exact on a line, so a
// fractional read is exact too -- away from the ends, where the taps clamp.
//
// The shapes this is built to catch, all of them things the Lanes pass got
// wrong at least once (see docs/Lanes.md):
//
//   DOC frames and FILE frames are different numbers the moment a region is
//   stretched, so every stretch fixture uses a ratio that is not 1 and reads at
//   a position that is not a region edge.
//
//   A region has THREE positions -- where it sits, where it reads and how far
//   in the read has got -- and picking a fixture where two of them agree
//   proves nothing.  So no region here starts at 0 except the ones testing that
//   it can.
//
//   node test/sampsrc.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK, sampleWindow} from './lib/harness.js'
import {join} from 'path'
import {check, same, done} from './lib/check.js'

await installGlobals()

const {default: SampleSource, sourceFor, regionsOf} =
  await import(join(WORK, 'engine/SampleSource.js'))
const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))
const {playSecs, playLen} = await import(join(WORK, 'engine/sampleDoc.js'))

const RATE = 48000
const SECS = 2
const N    = RATE * SECS

// The file: one ramp, so a value IS the frame it came from
const ramp = new Float32Array(N).map((_, i) => i / N)
// ...as a player holds it: the fetch hands over a DESCRIPTOR and every reader
// wraps it (see engine/MediaResolve.decode, audio/Lanes.onEdit)
const win  = new SampleWindow(sampleWindow([ramp, ramp]))

// What frame a read landed on, back from the value.  A tolerance, because the
// ramp is float32: a value carries about seven digits, so the frame it names is
// good to a hundredth of one.  An exact comparison here checks the storage
// format, not the reader.
const frameOf = v => v * N
const reads   = (v, frame) => Math.abs(frameOf(v) - frame) < 0.01

// A document over that file.  Everything here runs at `spb` 1 -- one bar to the
// second -- so a placement and a file offset are the same number and a fixture
// can be read at a glance.  The section at the bottom is the one that separates
// them, and is where the two units are actually checked.
const docFor = (regions, extra = {}) => ({samp: 2, src: 'lib:sample/ramp.wav',
  regions, play: {from: 0, bars: SECS}, ...extra})

const srcFor = (regions, extra) =>
  new SampleSource(docFor(regions, extra), win, RATE)


console.log('\n-- a bag that says nothing a window does not')
{
  check('reads the window itself', sourceFor({src: 'x'}, win, RATE) === win)
  check('...and so does one with only edits, which are dropped',
    sourceFor({src: 'x', edits: [{op: 'trim'}]}, win, RATE) === win)
  check('a bag with values does not',
    sourceFor({src: 'x', params: {gain: -6}}, win, RATE) !== win)
  check('...nor one with regions',
    sourceFor({src: 'x', regions: []}, win, RATE) !== win)
  check('nothing fetched is no source', !sourceFor({src: 'x'}, null, RATE))
}


console.log('\n-- one region over the whole file')
{
  const src = srcFor([{at: 0, from: 0, to: SECS}])

  check('it is as long as the file', src.length == N, src.length)
  check('...and reads straight through', reads(src.sample(0, 12345), 12345),
    frameOf(src.sample(0, 12345)))
  check('...between frames too',
    Math.abs(frameOf(src.sample(0, 1000.5)) - 1000.5) < 1e-3,
    frameOf(src.sample(0, 1000.5)))
}


console.log('\n-- where a region sits, and what it reads')
{
  // Placed at half a second, reading from a second and a quarter in: three
  // numbers, none of them equal to another
  const src = srcFor([{at: 0.5, from: 1.25, to: 1.75}])

  check('before it there is silence', !src.sample(0, 0.25 * RATE))
  check('...and after it', !src.sample(0, 1.25 * RATE))

  const at = 0.75 * RATE          // a quarter second into the region
  check('inside, it reads where it was told',
    reads(src.sample(0, at), 1.5 * RATE), frameOf(src.sample(0, at)))
}


console.log('\n-- a gap plays as silence')
{
  const src = srcFor([{at: 0, from: 0, to: 0.5}, {at: 1.5, from: 1, to: 1.5}])

  check('the first region reads', reads(src.sample(0, 100), 100),
    frameOf(src.sample(0, 100)))
  check('the gap does not', !src.sample(0, RATE))
  check('...and the second picks up again',
    reads(src.sample(0, 1.5 * RATE), RATE),
    frameOf(src.sample(0, 1.5 * RATE)))
}


console.log('\n-- the loop says where a read STARTS, and nothing else')
{
  const src = new SampleSource(
    docFor([{at: 0, from: 0, to: SECS}], {play: {from: 0.5, bars: 1}}),
    win, RATE)

  // How long one time round is is BARS and is not this object's business: what
  // a bar is worth changes with the tempo and the tempo is a signal, so the
  // length here is how much AUDIO there is to read from the loop's start on
  // (see engine/SampleSource.js, audio/Lanes).
  check('its length is the audio from there on', src.length == 1.5 * RATE,
    src.length)
  check('...and position 0 is where play starts',
    reads(src.sample(0, 0), 0.5 * RATE), frameOf(src.sample(0, 0)))
  check('...not where the region does',
    reads(src.sample(0, 100), 0.5 * RATE + 100),
    frameOf(src.sample(0, 100)))
  check('the loop length is nowhere in it', src.bars === undefined)
}


console.log('\n-- slip slides the file under it')
{
  const src = srcFor([{at: 0, from: 0.5, to: 1}], {slip: 0.25})

  check('it reads a quarter second later in the file',
    reads(src.sample(0, 0), 0.75 * RATE), frameOf(src.sample(0, 0)))
  check('...and the region has not moved', !!src.sample(0, 10))
}


console.log('\n-- a stretch is a step through the file')
{
  // Half speed: half a second of audio over a second of document
  const src = srcFor([{at: 0.5, from: 1, to: 1.5, fx: {stretch: 2}}])

  check('it covers twice what it reads', src.regions[0].d1 -
    src.regions[0].d0 == RATE, src.regions[0].d1 - src.regions[0].d0)

  // A quarter second into the DOCUMENT is an eighth of a second into the FILE:
  // the two readings differ, which is the whole point of the fixture
  const at = (0.5 + 0.25) * RATE
  check('...and reads at half the rate', reads(src.sample(0, at),
    1.125 * RATE), frameOf(src.sample(0, at)))

  check('a stretch does not change the level',
    Math.abs(src.sample(0, at) - 1.125 / SECS) < 1e-6,
    src.sample(0, at).toFixed(6))
}


console.log('\n-- read backwards')
{
  const src = srcFor([{at: 0, from: 0.5, to: 1, fx: {reverse: true}}])

  check('it starts at the far end', reads(src.sample(0, 0), RATE - 1),
    frameOf(src.sample(0, 0)))
  check('...and walks down', reads(src.sample(0, 100), RATE - 101),
    frameOf(src.sample(0, 100)))
  check('...reaching the near end last',
    reads(src.sample(0, 0.5 * RATE - 1), 0.5 * RATE),
    frameOf(src.sample(0, 0.5 * RATE - 1)))
}


console.log('\n-- level, phase and fades')
{
  const at = 0.25 * RATE
  const raw = srcFor([{at: 0, from: 0, to: 1}]).sample(0, at)

  const g = srcFor([{at: 0, from: 0, to: 1, fx: {gain: -6}}]).sample(0, at)
  check('a gain of -6dB halves it', Math.abs(g / raw - 0.5012) < 1e-3,
    (g / raw).toFixed(4))

  const inv = srcFor([{at: 0, from: 0, to: 1,
    fx: {invert: true}}]).sample(0, at)
  check('invert flips the phase and nothing else', inv == -raw, `${inv}`)

  const fade = srcFor([{at: 0, from: 0, to: 1,
    fx: {fadeIn: {len: 0.5, curve: 1}}}])

  check('a fade is nothing at the start of its region', !fade.sample(0, 0))
  check('...half way up half way through',
    Math.abs(fade.sample(0, at) / raw - 0.5) < 1e-6,
    (fade.sample(0, at) / raw).toFixed(4))
  check('...and over once it is done',
    Math.abs(fade.sample(0, 0.75 * RATE) /
      srcFor([{at: 0, from: 0, to: 1}]).sample(0, 0.75 * RATE) - 1) < 1e-6)

  // The fade belongs to the REGION, so one placed later fades from ITS start
  const late = srcFor([{at: 1, from: 0, to: 1,
    fx: {fadeIn: {len: 0.5, curve: 1}}}])

  check('a fade is measured against its own region', !late.sample(0, RATE),
    `${late.sample(0, RATE)}`)
}


console.log('\n-- normalize is a gain, worked out from the audio')
{
  // Nothing to measure against is nothing to normalize BY: a view drawing a
  // block before the fetch lands has no window, and asking one for its peak
  // threw (Joseph, 2026-09-22: a crash on every lane holding a normalized clip)
  const blind = regionsOf(docFor([{at: 0, from: 0, to: 1, fx: {norm: 0}}]),
    RATE, null)

  check('a region with no window to measure is still a region',
    blind.length == 1 && blind[0].level == 1, `${blind[0]?.level}`)

  // The ramp's peak over [1, 1.5) is just under 0.75, so bringing it to 0dB is
  // a gain of about 1/0.75
  const src = srcFor([{at: 0, from: 1, to: 1.5, fx: {norm: 0}}])
  const raw = srcFor([{at: 0, from: 1, to: 1.5}]).sample(0, 1000)

  check('it lifts the region to the target',
    Math.abs(src.sample(0, 1000) / raw - 1 / 0.75) < 0.01,
    (src.sample(0, 1000) / raw).toFixed(4))
}


console.log('\n-- an overlap is summed, which is what makes a crossfade')
{
  const a = {at: 0, from: 0, to: 1, fx: {fadeOut: {len: 0.5, curve: 1}}}
  const b = {at: 0.5, from: 1, to: 1.5, fx: {fadeIn: {len: 0.5, curve: 1}}}
  const src = srcFor([a, b])

  check('the document knows they meet', src.over)

  // Half way through the overlap both are at half level
  const at   = 0.75 * RATE
  const want = 0.75 / SECS * 0.5 + (1.25 / SECS) * 0.5

  check('...and both are heard, each at its own level',
    Math.abs(src.sample(0, at) - want) < 1e-4,
    `${src.sample(0, at).toFixed(5)} vs ${want.toFixed(5)}`)

  // ...and one region alone never walks the list
  check('a document with no overlap says so', !srcFor([a]).over)
}


console.log('\n-- every channel at once')
{
  const src = srcFor([{at: 0, from: 0.5, to: 1, fx: {gain: -6}}])
  const buf = new Float32Array(2)

  src.sampleAll(100, buf)
  check('both channels read the same place and level',
    buf[0] == buf[1] && Math.abs(buf[0] - src.sample(0, 100)) < 1e-7,
    `${buf[0]} / ${buf[1]}`)

  src.sampleAll(1.9 * RATE, buf)
  check('...and silence is silent on both', !buf[0] && !buf[1])
}


console.log('\n-- residency is asked in doc positions')
{
  const src = srcFor([{at: 0.5, from: 1, to: 1.5}])

  check('a held window fits anything', src.fits(0, src.length))
  check('...and is resident everywhere', src.resident(0) &&
    src.resident(0.75 * RATE))

  const sp = src.span(0.75 * RATE)
  check('a span never leaves the region', 0.5 * RATE <= sp.from &&
    sp.to <= RATE, `${sp.from}..${sp.to}`)
  check('...and silence is a span of its own', !!src.span(0).to)
}


console.log('\n-- a region that has to be rendered')
{
  const {freezeKey, freezing} = await import(join(WORK, 'engine/sampleDoc.js'))
  const {freezeDoc} = await import(join(WORK, 'engine/freeze.js'))

  // A vocoder stretch: the reader cannot do it, so it is rendered once
  const doc = docFor([{at: 0, from: 0.5, to: 1,
    fx: {stretch: 2, algo: 'ipl'}}])

  check('the document says which regions need one', freezing(doc).length == 1)
  check('...and a resampled one does not',
    !freezing(docFor([{at: 0, from: 0, to: 1,
      fx: {stretch: 2}}])).length)

  // WITHOUT the render it plays as if it had asked for nothing: the audio is
  // there, at the length the document says, read straight
  const cold = new SampleSource(doc, win, RATE)
  check('unfrozen, it still sounds', !!cold.sample(0, 100))

  const frozen = freezeDoc(doc, [ramp, ramp], RATE)
  const key    = freezeKey(doc, doc.regions[0])

  check('the render is keyed by what went into it', !!frozen?.[key],
    Object.keys(frozen ?? {}).join())
  check('...and is about as long as the region', frozen[key].length,
    `${frozen[key].length} vs ${RATE}`)

  const hot = new SampleSource(doc, win, RATE, frozen)

  check('the region reads its own buffer', !!hot.regions[0].win)
  check('...one for one, with nothing left to stretch',
    hot.regions[0].step == 1 && hot.regions[0].from == 0,
    `${hot.regions[0].step}`)
  // Over the WHOLE region: a vocoder over a ramp is a vocoder over a DC sweep,
  // and what it puts at any one frame proves nothing
  let peak = 0
  for (let i = 0; i < hot.regions[0].d1; i += 37)
    peak = Math.max(peak, Math.abs(hot.sample(0, i)))

  check('...and what it plays is real audio', 0.1 < peak, peak.toFixed(4))

  // A gain is NOT baked in: it is read, so changing one keeps the render
  const same = freezeKey({...doc, regions: [{...doc.regions[0],
    fx: {...doc.regions[0].fx, gain: -6}}]}, {...doc.regions[0],
  fx: {...doc.regions[0].fx, gain: -6}})

  check('a gain does not ask for a new render', same == key)

  const moved = freezeKey({...doc, slip: 0.5}, doc.regions[0])
  check('...but a slip does', moved != key)
}


// NO TEMPO AT ALL.  A region sits where it sits and reads what it reads, both
// in seconds, and the loop's length -- the one musical number a document has --
// is not this object's business: what a bar is worth changes with the tempo,
// the tempo is a signal that can move inside a block, and a source built
// against one cached tempo played every other one at the wrong length (Joseph,
// 2026-09-23).  See engine/sampleDoc.js, and audio/Lanes, which converts.
console.log('\n-- the reader has no tempo in it')
{
  // half a second along, reading the second quarter of the file
  const doc = docFor([{id: 1, at: 0.5, from: 0.5, to: 1}],
    {play: {from: 0, bars: 0.25}})

  const rs = regionsOf(doc, RATE, win)

  check('a region sits where its seconds say', rs[0].d0 == RATE / 2, rs[0].d0)
  check('...and covers the audio it reads', rs[0].d1 - rs[0].d0 == RATE / 2,
    rs[0].d1 - rs[0].d0)
  check('...read at its own speed', rs[0].step == 1)
  check('what it READS is where the file says', rs[0].from == RATE / 2,
    rs[0].from)

  // ...and there is no argument that could change any of it: a tempo handed in
  // by an old caller is ignored rather than honoured
  check('a tempo passed in is not a tempo taken',
    JSON.stringify(regionsOf(doc, RATE, win, null, 4)) == JSON.stringify(rs))

  const src = new SampleSource(doc, win, RATE)

  check('the region starts half a second in',
    reads(src.sample(0, RATE / 2), N / 4), frameOf(src.sample(0, RATE / 2)))
  check('...and half way through it reads half way through what it reads',
    reads(src.sample(0, RATE * 0.75), N / 4 + N / 8),
    frameOf(src.sample(0, RATE * 0.75)))
  check('what falls before it is silent', src.sample(0, 100) == 0)
  check('...and what falls after it', src.sample(0, RATE * 1.5) == 0)

  // How long one time round is, in seconds, is asked for WITH the tempo -- and
  // the answer is the only thing in this format that moves when the song is
  // retimed
  check('a quarter-bar loop is half a second at 120', playSecs(doc, 2) == 0.5,
    playSecs(doc, 2))
  check('...and a third of one at 180', Math.abs(playSecs(doc, 4 / 3) - 1 / 3)
    < 1e-9, playSecs(doc, 4 / 3))
  check('...while the loop is a quarter bar at both', playLen(doc) == 0.25)
}


done('sampsrc')
