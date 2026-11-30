// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {DEFAULTS as VALUES, paramsOf, trimParams} from '../algo/sampleParams.js'

// A SAMPLE, described rather than held.
//
// It names an audio file, says which stretches of it to play, where each of
// those sits and what is done to it, and which part of the result is the one
// that plays.  No audio is in it and none is ever written back to the file:
// what a project carries, and what a `.skwerl-samp` is, is this.
//
//   {samp: 2, src, name, slip, seq,
//    regions: [{id, at, from, to, fx}], play: {from, bars}}
//
//   src     the audio file, as a media uri
//   slip    SECONDS, + or -, added to what every region READS: it slides the
//           file under the arrangement, which is what makes a set of regions
//           still mean something after the file is swapped for another take
//   regions what to play.  `at` is where it sits on the document's own axis
//           and `from`/`to` are what it reads out of the file.  All SECONDS
//   id      which region it IS, for as long as it exists (see normalize)
//   fx      what is done to that region, and to no other (see FX)
//   play    the loop: where it starts, in SECONDS, and how long one time round
//           is, in BARS.  It may start outside every region, which is silence
//   seq     the next id to hand out, so a deleted one's is never reused
//
// A region is named by its ID and never by its place in the list.  The list is
// sorted by time, so anything that moves a region past its neighbour renumbers
// both -- and a selection, a drag and an undo entry that held indices were all
// left pointing at whatever slid into the number (Joseph, 2026-09-22).  Every
// edit below takes an id.
//
// ONE BAR NUMBER, and everything else in seconds.
//
// AUDIO is SECONDS.  Where a region reads, where it sits, where the loop
// starts: all of it describes a place in a recording, and a recording does not
// know what tempo it is being played against.  So nothing here moves when the
// song is retimed, and none of it needs a tempo to be read.
//
// THE LOOP LENGTH is BARS, and it is the only one.  How long one time round is
// is a musical decision -- a quarter note stays a quarter note at any tempo --
// and it is the number the lane repeats at.
//
// Which means the two units meet in exactly ONE place, `play.bars`, and the
// conversion happens where the tempo is known: in the DSP, per block, and in an
// editor drawing against a clock.  Nothing caches a tempo, so nothing goes
// stale when the tempo moves (see playSecs, and audio/Lanes).
//
// It was the other way about for a day: placement in bars, so a clip covered
// the same lane at any tempo.  That put a tempo into every reader, including
// the one the DSP holds -- which cached one, and played every tempo but 120 at
// the wrong length (Joseph, 2026-09-23).  The audio spreading over more or
// fewer bars as the tempo changes IS the behaviour wanted; it falls out of
// seconds, and had to be arranged for in bars.
//
// Seconds and not frames: a project saved at 48k and opened at 44.1k would read
// every region from the wrong place, since `mediaAudio` hands over a file
// resampled to the engine's rate -- and a document is meant to outlive the file
// it points at, which may be at a third rate again.
//
// PLACEMENT ONLY, in the same sense as engine/clips.js: nothing here reads a
// sample or makes a sound.  What resolves `src` and what applies `fx` is the
// reader's business (see docs/Sample_Clips.md).
//
// Regions may OVERLAP only where their fades cross, which `crossfaded` is the
// whole of.  A reader sums what it reads, so an overlap needs no special case
// -- it is the editor that holds the rule (see overlapOf).
//
// The names avoid the clip spine's: a sample document lives ON a clip, which
// already has `off`, `span`, `loop`, `at` and `len` of its own meaning other
// things entirely (see engine/clips.js).  So the file offset is `slip` -- what
// a DAW calls sliding audio under a clip -- and the play region is `play`.

// The shortest region worth having, in seconds.  Below a millisecond there is
// nothing to hear and nothing to grab.
export const MIN_LEN = 1e-3


// What is done to ONE region.  The four resynthesising values are
// sampleParams', unchanged and in the same units except that a fade's `len` is
// SECONDS here -- a document has no rate to count frames in.  The three added
// are the ones a piece list has always been able to carry, because none of
// them resynthesises anything: they are a sign, an order and a level.
//
//   invert   flip the phase
//   reverse  read it backwards
//   norm     normalize: the dB to bring its peak to, or null for as it is
//
// `norm` stores the TARGET and not the gain it works out to.  The gain is a
// property of the audio under the region, and the audio under a region is the
// one thing about a document that changes (see slip, and Replace audio).
export const FX = {...VALUES, invert: false, reverse: false, norm: null}

export const fxOf = fx =>
  ({invert: false, reverse: false, norm: null, ...paramsOf(fx)})


// Anything at its default costs nothing to leave out, which keeps a project
// free of noise saying every region is unchanged
export function trimFx(fx) {
  const p   = fxOf(fx)
  const out = trimParams(p)

  for (const key of ['invert', 'reverse', 'norm'])
    if (p[key] != FX[key]) out[key] = p[key]

  return out
}


export const isPlain = fx => !Object.keys(trimFx(fx)).length


// Whether this region has to be rendered before it can be played.
//
// A stretch done by resampling is a rate change, which is what every reader
// here does anyway; a vocoder is an FFT per frame, and a pitch shift that
// holds its length is a vocoder however the stretch is done (see
// sampleParams.renderParams).  So those two freeze and the rest are read
// straight (see docs/Sample_Clips.md).
export function needsFreeze(fx) {
  const p = fxOf(fx)

  return !!p.pitch || (p.stretch != 1 && p.algo != 'resample')
}


// What a region's FROZEN audio is, as a key: everything that decides what comes
// out of the vocoder and nothing else.  The document's `slip` is in it because
// it moves which audio is read; the gain, the fades and the phase are not,
// because those are applied where the sample is read and a change to one must
// not throw away a render (see engine/freeze.js).
export function freezeKey(doc, r) {
  const fx = fxOf(r.fx)

  return `${doc?.src ?? ''}#${doc?.slip ?? 0}#${r.from}#${r.to}` +
    `#${fx.stretch}#${fx.pitch}#${fx.algo}`
}


// ...and every region of a document that needs one, as {key, r}
export const freezing = doc => (doc?.regions ?? [])
  .filter(r => needsFreeze(r.fx))
  .map(r => ({key: freezeKey(doc, r), r}))


// --- one region --------------------------------------------------------------
// How much of the FILE it reads, in seconds
export const readOf = r => Math.max(0, (r?.to ?? 0) - (r?.from ?? 0))

// ...and how long it PLAYS for: the stretch, and nothing else.  A pitch shift
// holds its length by definition, and where it does not it is the stretch that
// moved it (see sampleParams.renderParams).
export const lenOf = r => readOf(r) * stretchOf(r)

export const endOf = r => (r?.at ?? 0) + lenOf(r)

export const stretchOf = r => {
  const s = fxOf(r?.fx).stretch

  return 0 < s ? s : 1
}


// Where in the file a region is at doc position `x`, in seconds.  Reversed, it
// reads from the far end -- the same range of the file, the other way round
// (see PieceList.split, which says it in frames).
export function readAt(doc, r, x) {
  const into = (x - (r.at ?? 0)) / stretchOf(r)
  const slip = doc?.slip ?? 0

  return fxOf(r.fx).reverse ? slip + r.to - into : slip + r.from + into
}


// ...and the other way about: where file time `f` lands on the document, inside
// `r`.  The inverse of `readAt`, for anything measured against the FILE that
// has to be drawn on the document's axis -- a transient marker is the whole of
// what that means so far (see ui/kinds/sample/SampleEditor.cueAt).
export function docAt(doc, r, f) {
  const fx   = fxOf(r.fx)
  const into = (f - (doc?.slip ?? 0)) - r.from

  return (r.at ?? 0) + (fx.reverse ? readOf(r) - into : into) * stretchOf(r)
}


// ...and whether that file time is inside what `r` reads at all
export function readsAt(doc, r, f) {
  const x = f - (doc?.slip ?? 0)

  return r.from <= x && x < r.to
}


// --- the document ------------------------------------------------------------
export const isSamp = data => !!data && Array.isArray(data.regions)


// A document over the whole of a file: what loading one means, and what every
// sample that has never been edited is
export const blankSamp = (src, name, secs, spb = 1) => normalize({
  samp: 2, src: src ?? null, name: name ?? null, slip: 0,
  regions: secs > 0 ? [{at: 0, from: 0, to: secs}] : [],
}, secs, spb)


// Any sample bag as a document, whatever shape it arrived in.  Idempotent, and
// safe on a bag that is already one: this is what every reader goes through, so
// nothing else has to know that two shapes exist.
//
// The OLD shape is `{src, name, edits, params}` -- a file, a list of
// destructive ops replayed onto it, and one set of values for the whole of it
// (see ui/kinds/sample/sampleBag.js).  The values carry over exactly, onto the one region;
// the edits cannot, having been ops on a buffer that no longer exists anywhere.
// They are dropped and the holder is told (see droppedEdits).
//
// `secs` is how long the file turned out to be and `rate` what it arrived at.
// A document carries neither -- it names a file rather than holding one, so
// whoever has the audio says -- and both are only wanted for a CONVERSION:
// without them a converted bag gets a region of nothing, which is what a
// document waiting on its fetch should be.
export function sampOf(data, {secs = 0, rate = 0, spb = 1} = {}) {
  if (!data) return blankSamp(null, null, secs, spb)
  if (isSamp(data)) return normalize(data, secs, spb)

  // Over `data` and not instead of it: a document on a Lanes clip shares the
  // object with everything that PLACES that clip -- `at`, `len`, `off`, `span`,
  // `bars`, `loop`, `rate` -- and none of that is this module's to touch (see
  // engine/clips.js, and the names this one chose to avoid theirs)
  const base = blankSamp(data.src, data.name, secs, spb)
  const fx   = trimFx(fromValues(data.params, rate))

  if (base.regions[0] && !isPlain(fx)) base.regions[0].fx = fx

  // ...and the bag's own LOOP wins over the blank one, where it has one.  A bag
  // with a play region and no regions is a whole file with its loop moved in,
  // and `base` is built to cover the file from the top -- so spreading it last
  // put every such loop back at zero, and the clip played from the top of the
  // file whatever it had been set to (Joseph, 2026-09-23).
  return normalize({...data, ...base, ...(0 < data.play?.bars
    ? {play: data.play} : {})}, secs, spb)
}


// The old values as a region's effects.  Everything carries over untouched
// except the two fades, whose `len` was FRAMES of the rendered buffer and is
// seconds here: a document has no rate to count frames in, which is the whole
// reason it is in seconds (see FX).  Without a rate to convert by they are
// dropped rather than read as a fade of eighty hours.
function fromValues(params, rate) {
  const p = paramsOf(params)

  for (const key of ['fadeIn', 'fadeOut'])
    p[key] = 0 < p[key].len && 0 < rate
      ? {...p[key], len: p[key].len / rate} : {...FX[key]}

  return p
}


// Whether converting `data` loses anything, which is what the error panel says
// out loud.  Only the destructive ops: the values convert exactly.
export const droppedEdits = data =>
  !isSamp(data) && !!data?.edits?.length ? data.edits.length : 0


// One region, canonical: the same fields in the same order whatever shape it
// arrived in.  The ORDER matters -- `docKey` is the document stringified, and
// two equal documents that spelled their regions differently would read as two
// documents (see docKey, emitDoc's held commit).
//
// Unknown fields are dropped.  A region is these five things; anything else on
// one came from somewhere that had no business putting it there.
const oneOf = r => {
  const out = {id: num(r.id), at: num(r.at),
    from: num(r.from), to: num(r.to)}

  if (r.name) out.name = r.name
  if (!isPlain(r.fx)) out.fx = trimFx(r.fx)

  return out
}


// Every region viable, named, in order, and a play region that is a region.
// The repair as well as the rule: a document is data that a file handed over,
// and one written by something else has to come back usable rather than needing
// to be found and fixed by hand (see clips.clampClip, which says the same thing
// about a clip).
function normalize(doc, secs, spb = 1) {
  const list = (Array.isArray(doc.regions) ? doc.regions : [])
    .filter(Boolean)
    .map(r => oneOf(r))
    .filter(r => MIN_LEN <= readOf(r))
    .sort((a, b) => a.at - b.at)

  // ...and their IDS, assigned here and in no other place.  A region that
  // arrives without one -- out of a split, a copy, a paste, or a project
  // written before there were any -- takes the next number, and `seq` carries
  // how far the document has got so that a deleted region's number is never
  // handed out to something else (see the header).
  let seq = list.reduce((n, r) => Math.max(n, r.id + 1), num(doc.seq) || 1)
  const regions = list.map(r => 0 < r.id ? r : {...r, id: seq++})

  // `samp` is the format's version and NOTHING here reads it: it is written so
  // a later form has something to tell itself apart by.  It used to say which
  // UNITS a document was in, and normalize converted the older one -- but the
  // field does not survive a round trip through a holder (a bag commits the
  // regions, the play region and the slip, and nothing else), so every read
  // converted a document that was already converted and the play region halved
  // each time (Joseph, 2026-09-23).  No such document was ever saved.
  const out = {...doc, samp: 2, slip: num(doc.slip), seq, regions}

  // A play region of nothing plays nothing, so a document that has lost one --
  // or never had one -- gets everything it holds rather than silence.  That is
  // the ONE place a tempo is wanted: a loop length has to start somewhere, and
  // what a file just dropped is worth in bars is what it is worth at the tempo
  // it landed at.  Every other reading of a play region is tempo-free.
  const p = doc.play
  const e = extentOf(out)
  const all = Math.max(secs > 0 ? secs : 0, e.to - e.from)

  out.play = p && MIN_LEN <= num(p.bars)
    ? {from: num(p.from), bars: num(p.bars)}
    : {from: e.from, bars: all / (0 < spb ? spb : 1)}

  for (const key of ['edits', 'params']) delete out[key]

  return out
}


const num = v => Number.isFinite(v) ? v : 0


// What the document covers, in SECONDS: where its first region starts and where
// its last one ends, plus wherever the loop begins.  It is what the EDITOR
// draws, and the loop may begin outside it, which is the whole point of being
// able to see past the loop.
//
// The loop's LENGTH is not in it and cannot be: that is bars, and how much
// audio a bar is worth is not this file's business (see playOf).
export function extentOf(doc) {
  const rs = doc?.regions ?? []
  let from = doc?.play ? num(doc.play.from) : 0
  let to   = from

  for (const r of rs) {
    if (r.at < from) from = r.at
    if (to < endOf(r)) to = endOf(r)
  }

  return {from, to: Math.max(from, to)}
}


// The play region: where the loop STARTS, in seconds of the document, and how
// long one time round is, in BARS.
//
// Two units in two fields, because they are two different facts.  Where it
// starts is a point in the audio and does not move when the song is retimed;
// how long it lasts is musical and does not move when the audio is replaced.
// Written as one pair of positions they could only be one or the other, and
// every bug in this format has been two numbers for one fact or one number for
// two (Joseph, 2026-09-23).
//
// `normalize` guarantees it; this is for anything reading a document it did not
// just build.
export function playOf(doc) {
  const p = doc?.play
  const e = extentOf(doc)

  return p && MIN_LEN <= p.bars ? {from: num(p.from), bars: num(p.bars)}
    : {from: e.from, bars: 0}
}


// How long one time round is, in BARS.  No tempo: this is the number the lane
// repeats at, and it is the same number at every tempo.
export const playLen = doc => Math.max(0, playOf(doc).bars)


// ...and what the loop covers in SECONDS, which needs the tempo and so is asked
// for where the tempo is known -- in the DSP, per block, and in an editor that
// draws the document against a clock (see audio/Lanes, ui/kinds/sample/SampleEditor).
export const playSecs = (doc, spb) => playLen(doc) * (0 < spb ? spb : 1)


// A document as one comparable value: what it plays and where it reads, and
// nothing about the file it names.  Small by construction -- a document is a
// handful of numbers per region -- so this is a string and not a hash.
export const docKey = doc => JSON.stringify(
  [doc?.slip ?? 0, doc?.play ?? null, doc?.regions ?? []])


// --- reading -----------------------------------------------------------------
// What lies under [from, to) of the document, as runs of the file.
//
// The same question `PieceList.spans` answers and deliberately the same shape,
// because the readers are the same readers: the peaks a view draws, the
// transport, an export.  Two differences, both from the document being placed
// rather than sequential -- a span carries the effects that are ITS region's,
// and two spans may overlap, which a caller SUMS.  Where nothing covers, there
// is no span and that is silence.
//
//   from, to   where it lands on the document, in seconds
//   at, len    what it reads out of the file, in seconds.  Reversed, this is
//              still the range -- the samples come out of it the other way
//   fx         its region's, filled in
//   dAt, dLen  its region's own placement, which is what a fade is measured
//              against: a fade belongs to the region and not to the piece of
//              it that happens to be on screen
export function spansOf(doc, from, to) {
  const out = []

  for (const r of doc?.regions ?? []) {
    const d0 = r.at, d1 = endOf(r)
    const a  = Math.max(from, d0), b = Math.min(to, d1)

    if (b <= a) continue

    const fx = fxOf(r.fx)
    // Seconds into the region, back into the seconds of FILE that covers:
    // the stretch, and nothing else
    const i0 = (a - d0) / stretchOf(r)
    const i1 = (b - d0) / stretchOf(r)
    const at = fx.reverse
      ? (doc.slip ?? 0) + r.to - i1 : (doc.slip ?? 0) + r.from + i0

    out.push({from: a, to: b, at, len: i1 - i0, fx,
      dAt: d0, dLen: Math.max(MIN_LEN, d1 - d0)})
  }

  return out.sort((x, y) => x.from - y.from)
}


// SECONDS PER BAR, which is the one number that joins the document's two units
// (see the header).  It is the TEMPO: never stored, always passed.
export const spbOf = (bpm = 120, beats = 4) =>
  (0 < beats ? beats : 4) * 60 / (0 < bpm ? bpm : 120)


// Seconds to frames, at the rate the audio actually arrived at.  Everything a
// reader does is in frames; everything a document says is in seconds, and this
// is the one place the two meet.
export const framesOf = (secs, rate) => Math.round(secs * rate)


// --- editing -----------------------------------------------------------------
// Every one of these takes a document and hands back a NEW one.  Nothing here
// touches a sample: erasing a stretch of a document removes it from the list of
// regions, and what was behind it in the file is untouched and can be brought
// back by dragging the region's edge out again (see docs/Sample_Clips.md).

// A region cut in two at document time `t`, as [head, tail].  Null either side
// where `t` is not inside it.
//
// A REVERSED region reads its file range backwards, so the first half of the
// document time plays the TOP half of the file: the two halves swap which end
// of the range they keep.  Its fades swap with them, because a fade in is at
// the start of what is HEARD.
export function splitOne(r, t) {
  const at = r.at ?? 0
  if (t <= at + MIN_LEN || endOf(r) - MIN_LEN <= t) return [null, null]

  const fx  = fxOf(r.fx)
  // How far from its start, in the seconds of FILE that covers
  const cut = (t - at) / (0 < fx.stretch ? fx.stretch : 1)
  const x   = fx.reverse ? r.to - cut : r.from + cut

  // The HEAD keeps the id and the tail is a new region: one of the two has to
  // be, and the one that starts where the original started is the one an
  // undo, a selection or a drag already in flight still means (see normalize)
  const head = {...r, at, ...(fx.reverse ? {from: x} : {to: x})}
  const tail = {...r, id: 0, at: t, ...(fx.reverse ? {to: x} : {from: x})}

  // A fade belongs to an end that one of the two halves no longer has
  head.fx = trimFx({...fx, fadeOut: {...FX.fadeOut}})
  tail.fx = trimFx({...fx, fadeIn: {...FX.fadeIn}})

  return [head, tail]
}


// ...and the document with that done to whichever region covers `t`
export function splitAt(doc, t) {
  const out = []

  for (const r of doc?.regions ?? []) {
    const [head, tail] = splitOne(r, t)

    if (head) out.push(head, tail)
    else out.push(r)
  }

  return sampOf({...doc, regions: out})
}


// A stretch of the document removed.  What is left of a region either side of
// it stays exactly where it is: erasing the middle of a sample leaves a hole,
// not a join -- the two halves would otherwise slide together and everything
// after would be early (Joseph's spec, 2026-09-22: a gap plays as silence).
export function eraseIn(doc, from, to) {
  if (to <= from) return sampOf(doc)

  const cut = splitAt(splitAt(doc, from), to)

  return sampOf({...cut, regions: cut.regions.filter(r =>
    endOf(r) <= from + MIN_LEN || to - MIN_LEN <= r.at)})
}


// ...and its opposite: everything outside is what goes
export function keepIn(doc, from, to) {
  if (to <= from) return sampOf(doc)

  const cut = splitAt(splitAt(doc, from), to)

  return sampOf({...cut, regions: cut.regions.filter(r =>
    from - MIN_LEN <= r.at && endOf(r) <= to + MIN_LEN)})
}


// The region an edit names, and the whole list with that one replaced.  BY ID:
// the list is sorted by time, so an index names whatever is currently in that
// place and not the region the gesture started on (see the header).
export const byId = (doc, id) =>
  (doc?.regions ?? []).find(r => r.id == id) ?? null

const withOne = (doc, id, out) =>
  sampOf({...doc, regions: (doc?.regions ?? []).map(r => r.id == id ? out : r)})


// One region moved, keeping what it reads: a region dragged along the document
// plays the same audio somewhere else, which is what makes a chopped loop out
// of one hit.
export const placeAt = (doc, id, at) =>
  sampOf({...doc, regions: (doc?.regions ?? []).map(r =>
    r.id == id ? {...r, at} : r)})


// ...and one whose EDGE was dragged, which reveals or hides the audio behind
// it rather than stretching what is there.  `at` moves the start and `end` the
// stop, both in document time; either may be left out.
//
// A reversed region reads its range backwards, so its start is the file's END:
// dragging the head of what you HEAR moves `to`, not `from` (see splitOne,
// which splits on the same rule).
export function trimTo(doc, id, {at, end}) {
  const r = byId(doc, id)
  if (!r) return sampOf(doc)

  const fx   = fxOf(r.fx)
  // The axis into the FILE: the stretch, and nothing else
  const step = 1 / (0 < fx.stretch ? fx.stretch : 1)
  const fileAt = t => fx.reverse
    ? r.to - (t - r.at) * step : r.from + (t - r.at) * step

  let out = {...r}

  if (at != undefined && at < endOf(r) - MIN_LEN) {
    const x = fileAt(at)

    out = {...out, at, ...(fx.reverse ? {to: x} : {from: x})}
  }

  if (end != undefined && (out.at ?? 0) + MIN_LEN < end) {
    const x = fileAt(end)

    out = {...out, ...(fx.reverse ? {from: x} : {to: x})}
  }

  return withOne(doc, id, out)
}


// One region STRETCHED to a new length, keeping the audio it reads.
//
// The other half of dragging an edge: a TRIM reveals or hides what is behind
// it, a stretch keeps the same stretch of file and makes it take longer or
// less long to play (see trimTo, which is the same gesture with the other tool
// in hand).
export function stretchTo(doc, id, {at, end}) {
  const r = byId(doc, id)
  const span = readOf(r)
  if (!r || span < MIN_LEN) return sampOf(doc)

  const fx  = fxOf(r.fx)
  const now = endOf(r)
  // How long it is to cover
  const len = end != undefined ? end - (r.at ?? 0)
    : at != undefined ? now - at : 0

  if (len < MIN_LEN) return sampOf(doc)

  const out = {...r, fx: trimFx({...fx, stretch: len / span}),
    ...(at != undefined ? {at} : {})}

  return withOne(doc, id, out)
}


// ...and one whose audio is SLID under it: same place, same length, another
// part of the file.  `by` is in the file's own seconds, which is what a
// document counts in everywhere (see slip, which does this to every region at
// once).
export function slipAt(doc, id, by) {
  const r = byId(doc, id)
  if (!r) return sampOf(doc)

  return withOne(doc, id, {...r, from: r.from + by, to: r.to + by})
}


// Regions gone, by id
export const dropIn = (doc, ids) =>
  sampOf({...doc,
    regions: (doc?.regions ?? []).filter(r => !ids.includes(r.id))})


// ...and one copied to `at`, which is what repeating a chop is.  The copy is a
// NEW region and takes a new id, which `normalize` hands it.
export function copyAt(doc, id, at) {
  const r = byId(doc, id)
  if (!r) return sampOf(doc)

  return sampOf({...doc, regions: [...doc.regions, {...r, id: 0, at}]})
}


// The effects of one region, replaced.  Trimmed, so a region set to nothing
// carries nothing.
export function withFx(doc, id, fx) {
  return sampOf({...doc, regions: (doc?.regions ?? []).map(r =>
    r.id == id ? {...r, fx: trimFx(fx)} : r)})
}


// --- a RANGE of the document -------------------------------------------------
// Everything the Select Range tool does, as functions over a stretch of the
// document's own axis.  Each one splits at the range's edges first where it has
// to, so a region that straddles an edge is cut rather than half-treated: what
// the range covers is what is acted on, to the sample (Joseph, 2026-09-22).
//
// `eraseIn` and `keepIn` above are two of these -- Delete and Trim.

// Whether a region lies wholly inside [from, to), which is what "covered" means
// once both edges have been split at
const inside = (r, from, to) =>
  from - MIN_LEN <= r.at && endOf(r) <= to + MIN_LEN


// What Delete would take, as regions of their own: the clipboard's payload,
// with `at` measured from the START of the range so a paste lands as a shape
// rather than at the place it was cut from.  No ids -- what is on a clipboard
// is the shape of a region and pasting one makes a new region.
export function copyIn(doc, from, to) {
  if (to <= from) return []

  const cut = splitAt(splitAt(doc, from), to)

  return cut.regions.filter(r => inside(r, from, to))
    .map(r => ({...r, id: 0, at: r.at - from}))
}


// ...and those laid down at `at`, over whatever is already there.  Nothing
// moves out of the way: a paste puts audio where you point it, and making room
// is what Repeat is for.
export const pasteIn = (doc, regions, at) =>
  sampOf({...doc, regions: [...(doc?.regions ?? []),
    ...(regions ?? []).map(r => ({...r, id: 0, at: at + (r.at ?? 0)}))]})


// Delete, and then everything after it pulled back by what was taken.  The
// difference from `eraseIn` is the whole of it: an erase leaves a hole that
// plays as silence, this closes the hole up.
//
// Only `at` moves.  What each region READS is untouched, which is what keeps
// the phase of a chopped loop: the audio does not slide under the regions, the
// regions slide along the document (Joseph, 2026-09-22).
export function collapseIn(doc, from, to) {
  if (to <= from) return sampOf(doc)

  const by  = to - from
  const out = eraseIn(doc, from, to)

  return sampOf({...out, regions: out.regions.map(r =>
    to - MIN_LEN <= r.at ? {...r, at: r.at - by} : r)})
}


// ...and its opposite: the range copied and laid down directly after itself,
// with everything that was there pushed right to make room
export function repeatIn(doc, from, to) {
  if (to <= from) return sampOf(doc)

  const by   = to - from
  const copy = copyIn(doc, from, to)
  // Split at the far edge first, so a region straddling it is pushed from
  // there rather than moved whole and left overlapping what was inserted
  const cut  = splitAt(doc, to)

  return sampOf({...cut, regions: [
    ...cut.regions.map(r => to - MIN_LEN <= r.at ? {...r, at: r.at + by} : r),
    ...copy.map(r => ({...r, at: to + r.at}))]})
}


// The effects of everything the range covers, put through `fn`.  Split at both
// edges first: applying a reverse to "the region the range touches" would
// reverse audio nobody marked out.
export function fxIn(doc, from, to, fn) {
  if (to <= from) return sampOf(doc)

  const cut = splitAt(splitAt(doc, from), to)

  return sampOf({...cut, regions: cut.regions.map(r => inside(r, from, to)
    ? {...r, fx: trimFx(fn(fxOf(r.fx)))} : r)})
}


// --- the overlap rule --------------------------------------------------------
// How much two regions overlap, in seconds.  Zero where they do not.
export function overlapOf(a, b) {
  const lo = Math.max(a.at, b.at)
  const hi = Math.min(endOf(a), endOf(b))

  return Math.max(0, hi - lo)
}


// ...and whether that overlap is a CROSSFADE, which is the one kind allowed:
// the one that ends is fading out over it and the one that starts is fading in
// over it.  Both, because a fade on one side alone is an overlap where
// something is heard twice at full level -- which is the thing the rule is
// about (Joseph, 2026-09-22).
export function crossfaded(a, b) {
  const over = overlapOf(a, b)
  if (!over) return true

  const [first, next] = a.at <= b.at ? [a, b] : [b, a]

  return over <= fxOf(first.fx).fadeOut.len + 1e-9 &&
    over <= fxOf(next.fx).fadeIn.len + 1e-9
}


// Every pair that breaks the rule, as [i, j] into `regions`.  Adjacent pairs
// only: regions are sorted by `at`, and one long enough to reach a third is
// already failing against the second.
export function overlapsIn(doc) {
  const rs  = doc?.regions ?? []
  const out = []

  for (let i = 1; i < rs.length; i++)
    if (!crossfaded(rs[i - 1], rs[i])) out.push([i - 1, i])

  return out
}


// --- the file ----------------------------------------------------------------
// `.skwerl-samp`: the document and nothing else.  Trimmed, so a file says what
// is true of it rather than repeating every default (see mediaSave.js, which
// writes every other document the same way).
export function sampFile(doc) {
  const d = sampOf(doc)

  return {samp: 2, src: d.src, name: d.name,
    ...(d.slip ? {slip: d.slip} : {}), seq: d.seq,
    regions: d.regions.map(r => ({id: r.id, at: r.at, from: r.from, to: r.to,
      ...(r.name ? {name: r.name} : {}),
      ...(isPlain(r.fx) ? {} : {fx: trimFx(r.fx)})})),
    play: d.play}
}


// ...and back.  Takes what the registry hands over, parsed or not.
export function parseSamp(text) {
  const data = typeof text == 'string' ? JSON.parse(text) : text

  if (!isSamp(data)) throw new Error('Not a sample document')

  return sampOf(data)
}
