// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A sample is a DOCUMENT: a file it reads, the stretches of it that play, and
// what is done to each of them (see engine/sampleDoc.js, docs/Sample_Clips.md).
//
// What this checks is the arithmetic of that, which is the whole of phase 1:
// nothing here decodes, renders or plays anything.
//
// The two traps it is built around, both of which the Lanes browser pass hit
// repeatedly (see docs/Lanes.md):
//
//   DOC seconds and FILE seconds are not the same number.  A stretched region
//   is longer on the document's axis than the audio it reads, so every fixture
//   here uses a stretch that is not 1 and a window that does not start on a
//   region edge -- pick either and the two readings agree by luck.
//
//   A document lives ON a clip, which has an `at`, a `len`, an `off`, a `span`
//   and a `loop` of its own meaning other things entirely.  So the conversion
//   is driven with a real clip and checked for what it left alone.
//
//   node test/sampdoc.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {check, same, done} from './lib/check.js'

await installGlobals()

const {MIN_LEN, FX, fxOf, trimFx, isPlain, needsFreeze, readOf, lenOf, endOf,
  readAt, isSamp, blankSamp, sampOf, droppedEdits, extentOf, playOf, playLen,
  playSecs,
  spansOf, framesOf, overlapOf, crossfaded, overlapsIn, sampFile, parseSamp,
  splitOne, splitAt, eraseIn, keepIn, dropIn, copyAt, withFx, placeAt,
  trimTo, stretchTo, slipAt, byId, docKey, docAt, readsAt,
  copyIn, pasteIn, collapseIn, repeatIn, fxIn} =
  await import(join(WORK, 'engine/sampleDoc.js'))


console.log('\n-- a document over a whole file')
{
  const doc = blankSamp('user:sample/break.wav', 'break', 2.5)

  check('one region', doc.regions.length == 1, doc.regions.length)
  same('...over all of it', doc.regions[0], {id: 1, at: 0, from: 0, to: 2.5})
  same('the play region is the whole of it', doc.play, {from: 0, bars: 2.5})
  check('no slip', doc.slip === 0)
  check('it is a document', isSamp(doc))
  check('a bag is not', !isSamp({src: 'x', edits: [], params: {}}))
}


console.log('\n-- doc seconds and file seconds')
{
  // 1 second of audio played at half speed: 2 seconds of document
  const r = {at: 1, from: 10, to: 11, fx: {stretch: 2}}

  check('it reads a second of the file', readOf(r) == 1, readOf(r))
  check('...and covers two of the document', lenOf(r) == 2, lenOf(r))
  check('so it ends at 3', endOf(r) == 3, endOf(r))

  // ...and the same region unstretched, which is the reading that agrees by
  // luck if a test picks stretch 1
  const p = {at: 1, from: 10, to: 11}
  check('unstretched, the two agree', lenOf(p) == readOf(p), lenOf(p))
}


console.log('\n-- what lies under a window')
{
  const doc = sampOf({samp: 2, src: 'f.wav', slip: 0,
    regions: [{at: 1, from: 10, to: 11, fx: {stretch: 2}}],
    play: {from: 0, bars: 4}})

  // A window starting half a second INTO the region, which is a quarter of a
  // second into the audio it reads
  const [s] = spansOf(doc, 1.5, 2.5)

  check('it lands where it was asked', s.from == 1.5 && s.to == 2.5,
    `${s.from}..${s.to}`)
  check('...and reads a quarter second in', s.at == 10.25, s.at)
  check('...for half a second of audio', s.len == 0.5, s.len)
  check('the fade is measured against the REGION', s.dAt == 1 && s.dLen == 2,
    `${s.dAt} +${s.dLen}`)

  check('a window past it reads nothing', !spansOf(doc, 3.5, 4).length)
  check('readAt agrees with the span', readAt(doc, doc.regions[0], 1.5) == s.at)
}


console.log('\n-- reversed')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 1, from: 10, to: 11, fx: {stretch: 2, reverse: true}}],
    play: {from: 0, bars: 4}})

  // Off-centre on purpose: a window in the middle reads the same range either
  // way round, so it proves nothing
  const [s] = spansOf(doc, 1, 1.5)

  check('it reads the FAR end first', s.at == 10.75, s.at)
  check('...the same quarter second of audio', s.len == 0.25, s.len)

  const [f] = spansOf({...doc, regions: [{at: 1, from: 10, to: 11,
    fx: {stretch: 2}}]}, 1, 1.5)

  check('forwards it reads the near end', f.at == 10, f.at)

  // The two are different questions and only agree forwards: a span's `at` is
  // the low end of the RANGE it reads, and `readAt` is where the head is --
  // which for a reversed region runs down from its far end
  const r = doc.regions[0]
  check('the head starts at the far end', readAt(doc, r, 1) == 11,
    readAt(doc, r, 1))
  check('...and walks back', readAt(doc, r, 1.5) == 10.75, readAt(doc, r, 1.5))
}


console.log('\n-- slip slides the file, not the arrangement')
{
  const doc  = sampOf({samp: 2, src: 'f.wav', slip: 0.5,
    regions: [{at: 1, from: 10, to: 11}], play: {from: 0, bars: 3}})
  const [s]  = spansOf(doc, 1, 2)

  check('the region still sits where it sat', s.from == 1 && s.to == 2,
    `${s.from}..${s.to}`)
  check('...but reads half a second later in the file', s.at == 10.5, s.at)
  same('the play region has not moved', playOf(doc), {from: 0, bars: 3})
}


console.log('\n-- gaps are silence, and are not pieces')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 2, from: 5, to: 6}],
    play: {from: 0, bars: 3}})

  check('nothing covers the hole', !spansOf(doc, 1.2, 1.8).length)
  check('a window over both gets both', spansOf(doc, 0, 3).length == 2)
  check('...in order', spansOf(doc, 0, 3)[0].from == 0)
  check('the extent covers the second one', extentOf(doc).to == 3,
    extentOf(doc).to)
}


console.log('\n-- the extent is more than the play region')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 4, from: 0, to: 1}],
    play: {from: 0.5, bars: 1}})

  same('the editor sees all of it', extentOf(doc), {from: 0, to: 5})
  same('...and plays the window', playOf(doc), {from: 0.5, bars: 1})
  check('which is what it is worth', playLen(doc) == 1, playLen(doc))
}


console.log('\n-- converting a bag that was a Sampler')
{
  const bag = {src: 'user:sample/hit.wav', name: 'hit',
    edits: [{op: 'delete', at: 100, len: 50}],
    params: {gain: -6, fadeIn: {len: 480, curve: 1}}}

  check('it says what it will lose', droppedEdits(bag) == 1, droppedEdits(bag))

  const doc = sampOf(bag, {secs: 2, rate: 48000})

  check('the edits are gone', !doc.edits && !doc.params)
  check('one region over the file', doc.regions.length == 1)
  check('...carrying the values', doc.regions[0].fx.gain == -6,
    JSON.stringify(doc.regions[0].fx))
  // 480 FRAMES of the old buffer is ten milliseconds, not eight minutes: the
  // two sides count a fade in different units and only the rate joins them
  check('...with the fade converted', doc.regions[0].fx.fadeIn.len == 0.01,
    doc.regions[0].fx.fadeIn.len)
  check('nothing left to lose', !droppedEdits(doc))
  same('and again is the same', sampOf(doc, {secs: 2}), doc)

  // Nothing to convert it BY is not a fade of eighty hours
  const blind = sampOf(bag, {secs: 2})
  check('...and dropped where there is no rate to convert by',
    !blind.regions[0].fx?.fadeIn, JSON.stringify(blind.regions[0].fx))
}


console.log('\n-- converting a bag that is a CLIP')
{
  // A real sample clip off a Lanes lane: everything here but `src` and the two
  // sample fields belongs to the clip spine (see engine/clips.js)
  const clip = {kind: 'sample', at: 4, len: 2, bars: 1, off: 0.25, span: 0.5,
    loop: true, rate: 1.5, gain: 0.8, name: 'break',
    src: 'user:sample/break.wav', edits: [], params: {stretch: 2}}

  const doc = sampOf(clip, {secs: 3, rate: 48000})

  for (const key of ['at', 'len', 'bars', 'off', 'span', 'loop', 'rate',
    'gain', 'kind'])
    check(`it left the clip's ${key} alone`, doc[key] === clip[key], doc[key])

  check('the region is the document\'s', doc.regions[0].at === 0,
    doc.regions[0].at)
  check('...and `play` is not the clip\'s `loop`', doc.play.bars == 3,
    doc.play.bars)
}


console.log('\n-- repairs')
{
  const doc = sampOf({samp: 2, src: 'f.wav', slip: 'x',
    regions: [{at: 5, from: 0, to: 1}, {at: 0, from: 2, to: 3},
      {at: 9, from: 1, to: 1}, null],
    play: {from: 2, bars: 0}})

  check('out of order comes back in order', doc.regions[0].at == 0,
    doc.regions.map(r => r.at).join(','))
  check('a region of nothing is dropped', doc.regions.length == 2)
  check('a slip that is not a number is none', doc.slip === 0, doc.slip)
  same('a play region of nothing is the extent', doc.play, {from: 0, bars: 6})
}


console.log('\n-- what has to be rendered')
{
  check('a resampled stretch is read straight',
    !needsFreeze({stretch: 2, algo: 'resample'}))
  check('a vocoder stretch is not', needsFreeze({stretch: 2, algo: 'ipl'}))
  check('a pitch shift holds its length, so it is not',
    needsFreeze({pitch: -3, algo: 'resample'}))
  check('nothing at all is read straight', !needsFreeze({}))
  check('a gain is read straight', !needsFreeze({gain: -6, reverse: true}))
}


console.log('\n-- the effects a region carries')
{
  same('nothing set trims to nothing', trimFx({}), {})
  check('...and is plain', isPlain(null))
  same('only what is set', trimFx({gain: -6, invert: true, pitch: 0}),
    {gain: -6, invert: true})
  check('normalize is a TARGET, not a gain', fxOf({norm: -0.3}).norm == -0.3)
  check('a fade merges with its default', fxOf({fadeIn: {len: 0.01}}).fadeIn
    .curve == FX.fadeIn.curve)
}


console.log('\n-- the overlap rule')
{
  const a = {at: 0, from: 0, to: 2, fx: {fadeOut: {len: 0.5, curve: 1}}}
  const b = {at: 1.5, from: 0, to: 2, fx: {fadeIn: {len: 0.5, curve: 1}}}

  check('they overlap by half a second', overlapOf(a, b) == 0.5,
    overlapOf(a, b))
  check('...which both fades cover', crossfaded(a, b))
  check('one fade alone is not a crossfade',
    !crossfaded(a, {...b, fx: {}}))
  check('a deeper overlap is not either',
    !crossfaded(a, {...b, at: 1}))
  check('regions that do not touch are fine', crossfaded(a, {at: 9, from: 0,
    to: 1}))

  const doc = sampOf({samp: 2, src: 'f.wav', regions: [a, {...b, at: 1}],
    play: {from: 0, bars: 3}})

  same('and the document names the pair', overlapsIn(doc), [[0, 1]])
}


console.log('\n-- frames')
{
  check('seconds to frames at the rate they arrived at',
    framesOf(0.5, 48000) == 24000, framesOf(0.5, 48000))
  check('...and at another rate', framesOf(0.5, 44100) == 22050,
    framesOf(0.5, 44100))
}


console.log('\n-- the file')
{
  const doc = sampOf({samp: 2, src: 'user:sample/break.wav', name: 'break',
    slip: 0.25,
    regions: [{at: 0, from: 0, to: 1, fx: {gain: -6, stretch: 1, algo:
      'resample'}}, {at: 2, from: 3, to: 4}],
    play: {from: 0, bars: 3}})

  const file = sampFile(doc)

  check('a default is not written', !('fx' in file.regions[1]),
    JSON.stringify(file.regions[1]))
  same('...and what is set is', file.regions[0].fx, {gain: -6})
  check('the slip rides along', file.slip == 0.25)

  const back = parseSamp(JSON.stringify(file))

  same('it comes back the same', sampFile(back), file)
  check('...ids and all', back.regions.map(r => r.id).join() ==
    file.regions.map(r => r.id).join() && back.seq == file.seq,
  `${back.regions.map(r => r.id).join()} of ${back.seq}`)
  check('anything else is refused', (() => {
    try {parseSamp('{"hello": 1}'); return false} catch (e) {return true}
  })())
}


// The Select Range tool: everything it does is one of these, and every one of
// them cuts at the range's edges first so that what is acted on is what was
// marked out and not the region that happened to reach into it.
console.log('\n-- a range of the document, which is what the range tool acts on')
{
  //  0 ....... 1        2 ....... 3     on the document
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 2, from: 2, to: 3}],
    play: {from: 0, bars: 4}})

  // --- copy: what Delete would have taken, measured from the range's start
  const got = copyIn(doc, 0.5, 2.5)

  check('a copy takes both pieces', got.length == 2, got.length)
  same('...cut at the near edge, and put at zero', got[0],
    {id: 0, at: 0, from: 0.5, to: 1})
  same('...and the far one keeps its distance', got[1],
    {id: 0, at: 1.5, from: 2, to: 2.5})
  check('nothing is copied out of nothing', !copyIn(doc, 1.2, 1.8).length)

  // --- paste: laid down where it is put, over whatever is there
  const put = pasteIn(sampOf({...doc, regions: []}), got, 3)

  check('a paste lands where it is put', put.regions[0].at == 3,
    put.regions.map(r => r.at).join())
  check('...keeping its shape', put.regions[1].at == 4.5,
    put.regions[1].at)
  check('...and is named anew', put.regions.every(r => 0 < r.id),
    put.regions.map(r => r.id).join())

  // --- collapse: delete, and close the hole up
  const col = collapseIn(doc, 0.5, 2.5)

  check('a collapse leaves what was outside', col.regions.length == 2,
    col.regions.length)
  same('...the near piece where it was', col.regions[0],
    {id: 1, at: 0, from: 0, to: 0.5})
  same('...and the far one pulled back by the range',
    col.regions[1], {id: 4, at: 0.5, from: 2.5, to: 3})
  check('...reading exactly what it read', col.regions[1].from == 2.5,
    col.regions[1].from)

  // --- repeat: the range again, directly after itself
  const rep = repeatIn(doc, 0, 1)

  check('the range is there twice', rep.regions.length == 3,
    rep.regions.map(r => `${r.at}..${+endOf(r).toFixed(3)}`).join(' '))
  check('...the copy directly after it', rep.regions[1].at == 1,
    rep.regions[1].at)
  check('...reading the same audio', rep.regions[1].from == 0,
    rep.regions[1].from)
  check('...and what was there pushed right', rep.regions[2].at == 3,
    rep.regions[2].at)

  // --- an effect over a range splits the regions it half-covers
  const fx = fxIn(doc, 0.5, 2.5, p => ({...p, reverse: true}))

  check('both regions are cut at the edges', fx.regions.length == 4,
    fx.regions.map(r => `${r.at}`).join())
  check('...what is outside is untouched',
    !fx.regions[0].fx && !fx.regions[3].fx,
    JSON.stringify([fx.regions[0].fx, fx.regions[3].fx]))
  same('...and what is inside carries it', fx.regions[1].fx, {reverse: true})
  same('...both of them', fx.regions[2].fx, {reverse: true})
}


// A marker made against the FILE -- a transient -- has to come back onto the
// document's own axis, through whichever regions happen to read that audio.
console.log('\n-- file time onto the document, which is readAt backwards')
{
  const doc = sampOf({samp: 2, src: 'f.wav', slip: 0.25,
    regions: [{at: 1, from: 2, to: 3},
      {at: 4, from: 2, to: 3, fx: {stretch: 2}},
      {at: 8, from: 2, to: 3, fx: {reverse: true}}],
    play: {from: 0, bars: 12}})

  const [plain, wide, back] = doc.regions

  // The slip is in it: a region reads `from + slip` of the file
  check('the start of what it reads is where it sits',
    docAt(doc, plain, 2.25) == 1, docAt(doc, plain, 2.25))
  check('...and half way in is half way along',
    docAt(doc, plain, 2.75) == 1.5, docAt(doc, plain, 2.75))

  check('a stretched region covers more document than it reads',
    docAt(doc, wide, 2.75) == 5, docAt(doc, wide, 2.75))

  // Reversed, the file's END is what plays first
  check('reversed, the far end comes first',
    docAt(doc, back, 3.25) == 8, docAt(doc, back, 3.25))
  check('...and the near end last',
    docAt(doc, back, 2.25) == 9, docAt(doc, back, 2.25))

  // ...and it is exactly readAt undone
  for (const r of doc.regions) {
    const x = (r.at ?? 0) + lenOf(r) * 0.3

    check(`readAt and docAt undo each other at ${r.at}`,
      Math.abs(docAt(doc, r, readAt(doc, r, x)) - x) < 1e-9,
      docAt(doc, r, readAt(doc, r, x)))
  }

  check('a file time it does not read is outside it',
    !readsAt(doc, plain, 1.5) && readsAt(doc, plain, 2.5) &&
    !readsAt(doc, plain, 3.5))
}


// ONE BAR NUMBER, which is what the format is about: everything that describes
// the AUDIO is seconds, and the only musical number is how long one time round
// of the loop is.  So retiming the song moves nothing here at all -- what moves
// is how much audio a time round covers, and that is asked for where the tempo
// is known (Joseph, 2026-09-23).
console.log('\n-- seconds for the audio, bars for the loop alone')
{
  const spb = 2                      // 120bpm in 4/4: a bar is two seconds
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{id: 1, at: 0.5, from: 0, to: 1}],
    play: {from: 0, bars: 1}}, {secs: 2, spb})

  // Not one of these takes a tempo, and that is the point of the format
  check('a region is as long as the audio it reads', lenOf(doc.regions[0]) == 1,
    lenOf(doc.regions[0]))
  check('...and a stretch is the only thing that changes that',
    lenOf({...doc.regions[0], fx: {stretch: 2}}) == 2)
  check('where it sits is where it was put', doc.regions[0].at === 0.5)
  check('...and the loop is where it was put, and as long', doc.play.from === 0 &&
    doc.play.bars === 1, JSON.stringify(doc.play))

  // A cut lands at the second of file that covers, and the tempo is not in it
  const cut = splitAt(doc, 0.75)

  check('a cut a quarter second into a region splits the file there',
    cut.regions.length == 2 && cut.regions[1].from == 0.25,
    cut.regions.map(r => `${r.at}s@${r.from}s`).join(' '))

  // ...and what a time round is WORTH is asked for with the tempo, nowhere else
  check('a bar of loop is two seconds of audio at 120',
    playSecs(doc, spb) == 2, playSecs(doc, spb))
  check('...and one second at twice that', playSecs(doc, 1) == 1)
  check('...while the loop itself has not moved', playLen(doc) == 1)
}


// A document goes round and round: the editor sends one out, the holder stores
// a few fields of it, and the next read builds a document out of those again.
// Reading one is not allowed to CHANGE it, at any tempo -- normalize used to
// convert an older, seconds-placed form here, and since the version field is
// not one of the fields a holder keeps, every read converted a document that
// was already converted and the play region halved each time (Joseph,
// 2026-09-23).  Nothing here may depend on `spb`.
console.log('\n-- reading a document leaves it where it is')
{
  const spb = 2
  const held = d => ({src: d.src, regions: d.regions, play: d.play,
    slip: d.slip})                       // what ui/kinds/sample/sampleBag.onDoc commits

  let doc = sampOf({src: 'f.wav', slip: 0,
    regions: [{id: 1, at: 0, from: 0, to: 1}, {id: 2, at: 0.5, from: 1, to: 2}],
    play: {from: 0, bars: 0.25}}, {secs: 2, spb})

  const was = docKey(doc)

  for (let i = 0; i < 4; i++) doc = sampOf(held(doc), {secs: 2, spb})

  check('four round trips through a holder change nothing', docKey(doc) == was,
    JSON.stringify(doc.play))
  same('the play region is the one that was set', doc.play,
    {from: 0, bars: 0.25})
  check('...and the regions sit where they were put', doc.regions[1].at == 0.5)

  check('what is saved says which form it is in', sampFile(doc).samp == 2)
}


console.log('\n-- the shortest region there is any point in having')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: MIN_LEN / 2}], play: {from: 0, bars: 1}})

  check('below it there is nothing to grab', !doc.regions.length)
}


console.log('\n-- splitting a region')
{
  // Reading the second second of the file, placed at 2: the cut is at a
  // different number in every one of the three coordinates
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 2, from: 1, to: 2}], play: {from: 0, bars: 4}})

  const cut = splitAt(doc, 2.25)

  check('it comes back as two', cut.regions.length == 2, cut.regions.length)
  same('the head keeps the start of both', cut.regions[0],
    {id: 1, at: 2, from: 1, to: 1.25})
  same('...and the tail carries on from the cut', cut.regions[1],
    {id: 2, at: 2.25, from: 1.25, to: 2})
  check('nothing moved', endOf(cut.regions[1]) == 3, endOf(cut.regions[1]))

  // A REVERSED region plays the top of the file first, so its halves swap
  const rev = splitAt(sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 2, from: 1, to: 2, fx: {reverse: true}}],
    play: {from: 0, bars: 4}}), 2.25)

  check('reversed, the head keeps the TOP of the file',
    rev.regions[0].from == 1.75 && rev.regions[0].to == 2,
    `${rev.regions[0].from}..${rev.regions[0].to}`)
  check('...and the tail the bottom',
    rev.regions[1].from == 1 && rev.regions[1].to == 1.75,
    `${rev.regions[1].from}..${rev.regions[1].to}`)

  // ...and a stretch means the cut is somewhere else again in the file
  const two = splitAt(sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1, fx: {stretch: 2}}],
    play: {from: 0, bars: 2}}), 0.5)

  check('a stretched region cuts where the AUDIO is, not where the doc is',
    two.regions[0].to == 0.25, two.regions[0].to)

  check('a cut outside it does nothing', splitAt(doc, 9).regions.length == 1)
  check('...and so does one on its own edge', splitAt(doc, 2).regions.length == 1)
}


console.log('\n-- a fade belongs to an end')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 2, fx: {fadeIn: {len: 0.1, curve: 1},
      fadeOut: {len: 0.2, curve: 1}}}], play: {from: 0, bars: 2}})

  const cut = splitAt(doc, 1)

  check('the head keeps the fade in', cut.regions[0].fx.fadeIn.len == 0.1)
  check('...and not the fade out', !cut.regions[0].fx.fadeOut)
  check('the tail keeps the fade out', cut.regions[1].fx.fadeOut.len == 0.2)
  check('...and not the fade in', !cut.regions[1].fx.fadeIn)
}


console.log('\n-- erase leaves a hole, it does not close one')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 4}], play: {from: 0, bars: 4}})

  const out = eraseIn(doc, 1, 2)

  check('what is left is two regions', out.regions.length == 2)
  same('...the first up to the hole', out.regions[0],
    {id: 1, at: 0, from: 0, to: 1})
  same('...and the second after it, where it was', out.regions[1],
    {id: 3, at: 2, from: 2, to: 4})
  check('the document is as long as it was', extentOf(out).to == 4)

  check('erasing nothing is nothing', eraseIn(doc, 2, 2).regions.length == 1)
  check('erasing all of it leaves none', !eraseIn(doc, 0, 4).regions.length)
}


console.log('\n-- trim is the other half of the same cut')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 2, from: 2, to: 3}],
    play: {from: 0, bars: 4}})

  const out = keepIn(doc, 0.5, 2.5)

  check('only what was inside is left', out.regions.length == 2,
    out.regions.length)
  same('...cut at the edge', out.regions[0],
    {id: 3, at: 0.5, from: 0.5, to: 1})
  same('...and the second one too', out.regions[1],
    {id: 2, at: 2, from: 2, to: 2.5})
}


console.log('\n-- and the rest of the list surgery')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 2, from: 2, to: 3}],
    play: {from: 0, bars: 4}})

  check('one dropped', dropIn(doc, [1]).regions.length == 1)
  check('...and it is the other that is left',
    dropIn(doc, [1]).regions[0].at == 2)
  check('...and both at once leave none', !dropIn(doc, [1, 2]).regions.length)

  const rep = copyAt(doc, 1, 3)
  check('one copied', rep.regions.length == 3)
  check('...at the place it was put', rep.regions[2].at == 3,
    rep.regions[2].at)
  check('...reading what the original read', rep.regions[2].from == 0)
  check('...under a name of its own', rep.regions[2].id == 3,
    rep.regions[2].id)

  const fx = withFx(doc, 2, {gain: -6, reverse: true})
  same('effects land on one region', fx.regions[1].fx,
    {gain: -6, reverse: true})
  check('...and nowhere else', !fx.regions[0].fx)
}


// The whole reason ids exist: the list is sorted by time, so the moment a
// region passes its neighbour every INDEX in play means something else -- which
// is what a selection, a drag and an undo entry were all holding (Joseph,
// 2026-09-22).
console.log('\n-- a region is named by its id, not by where it sits')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}, {at: 2, from: 2, to: 3}],
    play: {from: 0, bars: 4}})

  check('they are named in order', doc.regions.map(r => r.id).join() == '1,2',
    doc.regions.map(r => r.id).join())
  check('...and the document says what comes next', doc.seq == 3, doc.seq)

  // The first one dragged past the second: it is now LAST in the list
  const past = placeAt(doc, 1, 3)

  check('a move re-orders the list', past.regions[0].id == 2,
    past.regions.map(r => r.id).join())
  check('...and the one that moved is still itself', byId(past, 1).at == 3,
    byId(past, 1).at)

  // ...and a number handed out is never handed out again
  const gone = copyAt(dropIn(doc, [2]), 1, 5)

  check('a deleted id is not reused', gone.regions[1].id == 3,
    gone.regions.map(r => r.id).join())

  const cut = splitAt(doc, 0.5)

  check('a split keeps the head', cut.regions[0].id == 1)
  check('...and names the tail', cut.regions[1].id == 3,
    cut.regions[1].id)

  const old = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 2, from: 2, to: 3}, {at: 0, from: 0, to: 1}],
    play: {from: 0, bars: 4}})

  check('a document written before ids gets them in time order',
    old.regions.map(r => r.at).join() == '0,2' &&
    old.regions.map(r => r.id).join() == '1,2',
    old.regions.map(r => `${r.id}@${r.at}`).join())

  check('naming one twice is what it was', docKey(sampOf(doc)) == docKey(doc))
}


console.log('\n-- moving a region, and dragging its edges')
{
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 1, from: 2, to: 3}], play: {from: 0, bars: 4}})

  same('moving it keeps what it reads', placeAt(doc, 1, 3).regions[0],
    {id: 1, at: 3, from: 2, to: 3})

  // The head dragged half a second in: it starts later and reads later, by the
  // same half second -- the audio does not stretch to fit
  same('the head reveals and hides', trimTo(doc, 1, {at: 1.5}).regions[0],
    {id: 1, at: 1.5, from: 2.5, to: 3})
  same('...and the tail', trimTo(doc, 1, {end: 1.5}).regions[0],
    {id: 1, at: 1, from: 2, to: 2.5})

  // Stretched, a second of document is half a second of file
  const two = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1, fx: {stretch: 2}}],
    play: {from: 0, bars: 2}})

  check('a stretched head moves by what it READS',
    trimTo(two, 1, {at: 1}).regions[0].from == 0.5,
    trimTo(two, 1, {at: 1}).regions[0].from)

  // Reversed, the start of what you hear is the END of the file range
  const rev = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 1, from: 2, to: 3, fx: {reverse: true}}],
    play: {from: 0, bars: 4}})

  const cut = trimTo(rev, 1, {at: 1.5}).regions[0]
  check('reversed, the head moves the file\'s END',
    cut.from == 2 && cut.to == 2.5, `${cut.from}..${cut.to}`)

  check('an edge dragged past the other one is refused',
    trimTo(doc, 1, {at: 9}).regions[0].at == 1)
  check('...either way round', trimTo(doc, 1, {end: 0}).regions[0].to == 3)
}


console.log('\n-- what a document is, as one value')
{
  // What the editor holds a committed document against until the prop returns:
  // it has to change when the document does and NOT when the file it names is
  // fetched, or a commit would retire itself before it landed (see
  // SampleEditor.emitDoc)
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 0, from: 0, to: 1}], play: {from: 0, bars: 2}})

  check('the same document is the same value',
    docKey(doc) == docKey(sampOf(JSON.parse(JSON.stringify(doc)))))
  check('a moved region is not', docKey(doc) != docKey(placeAt(doc, 1, 1)))
  check('...nor a trimmed one', docKey(doc) != docKey(trimTo(doc, 1, {end: 0.5})))
  check('...nor new effects', docKey(doc) != docKey(withFx(doc, 1, {gain: -6})))
  check('...nor another play region',
    docKey(doc) != docKey(sampOf({...doc, play: {from: 0.5, bars: 1.5}})))
  check('...nor a slip', docKey(doc) != docKey(sampOf({...doc, slip: 0.25})))

  check('the file it names is not part of it',
    docKey(doc) == docKey(sampOf({...doc, src: 'other.wav'})),
    'a fetch must not retire a commit')
}


console.log('\n-- stretching an edge, and sliding the audio under it')
{
  // Half a second of file, played at half a second: a stretch of 1 to start
  const doc = sampOf({samp: 2, src: 'f.wav',
    regions: [{at: 1, from: 2, to: 2.5}], play: {from: 0, bars: 4}})

  // The right edge out to 2: a second of document over half a second of file
  const wide = stretchTo(doc, 1, {end: 3}).regions[0]

  check('the region covers what the edge says', lenOf(wide) == 2, lenOf(wide))
  check('...and reads exactly what it read', wide.from == 2 && wide.to == 2.5,
    `${wide.from}..${wide.to}`)
  check('...which is what the stretch is', wide.fx.stretch == 4,
    wide.fx.stretch)

  // ...and the LEFT edge, which moves where it sits as well as how long it is
  const left = stretchTo(doc, 1, {at: 1.25}).regions[0]

  check('the left edge pins the right one', endOf(left) == 1.5,
    endOf(left))
  check('...and moves the start', left.at == 1.25, left.at)
  check('...reading the same audio still', left.from == 2 && left.to == 2.5)

  check('an edge dragged past the other is refused',
    stretchTo(doc, 1, {end: 1}).regions[0].fx == undefined)

  // Sliding: the audio moves, the region does not
  const slid = slipAt(doc, 1, 0.25).regions[0]

  same('the window moves and nothing else', slid,
    {id: 1, at: 1, from: 2.25, to: 2.75})
  check('...and it is still as long as it was', lenOf(slid) == lenOf(
    doc.regions[0]))
}


done('sampledoc')
