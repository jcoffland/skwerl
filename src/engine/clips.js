import {kindOf, storesBars} from './kinds/index.js'

// A lane is a stretch of the arrangement that CLIPS live on -- several to a
// lane, never overlapping, each with a length of its own (see
// docs/Automation_Clips.md and docs/Lanes.md).  This is all the arithmetic of
// that, and nothing else: no component, no canvas, no Vue.  The worker plays a
// lane through it and the editor draws and edits one through it, so the two
// cannot come to different answers about where a clip is or what it is worth.
//
// PLACEMENT ONLY.  Nothing here knows what is inside a clip: where it sits, how
// long it runs, which window of its content plays and how that window repeats
// are the same questions whatever it holds, and a curve, a sequence, a note
// pattern and a sample all answer them the same way.  The two questions that do
// depend on the content are asked of `engine/kinds/`, which is the only
// place a kind is switched on.
//
// A clip:
//
//   at    where it starts on the lane, in bars from the song's start
//   len   how far it runs, in bars
//   off   where in the curve the PLAY REGION starts, in bars.  Absent means 0
//   span  how much of the curve plays before it starts over, in bars.  Absent
//         means all of it, which is every clip until the markers are moved
//   bars  the curve's own length, and so the period it repeats at
//   points  the shape, t over 0..1 of `bars` -- exactly a .skwerl-curve
//   name  what it is called; absent where it has never been named
//
// A list is sorted by `at` and its clips do not overlap.  Everything here
// takes that as given and `place` is what maintains it.

// The shortest clip there is any point in having, in bars -- a 64th of one.
// Trimming to less than this leaves a sliver that cannot be seen or grabbed,
// so a trim that would produce one removes the clip instead.
export const MIN_LEN = 1 / 64

// What a lane puts out where no clip has ever played: silence, not the first
// clip's opening value.  A lane reaching back before anything was drawn on it
// is a lane with nothing to say (see docs/Automation_Clips.md).
export const REST = 0

export const clipEnd = c => c.at + c.len

// How far a set of lane bags reaches, in bars: the end of the last clip on any
// of them.  What a Lanes is as long as, and so what it loops over (see
// audio/Lanes.js).  Holes and empty lanes reach nowhere.
export const lanesEnd = lanes => (lanes ?? []).reduce((end, l) =>
  (l?.clips ?? []).reduce((e, c) => c && 0 < c.len ? Math.max(e, clipEnd(c)) : e,
    end), 0)

// Positive remainder.  JS `%` takes the sign of the dividend, so a position
// before a clip's content origin would wrap the wrong way.
const mod = (x, n) => (x % n + n) % n


// Sorted by start, and STABLE: two that share one stay in the order they are
// stored, which is the order they were placed in -- `insert` puts a clip last
// -- so of two starting together the last placed is on top (see layered).
export const sortClips = clips =>
  clips.slice().sort((a, b) => a.at - b.at)


// --- ids ---------------------------------------------------------------------
// A clip is named by an ID, not by where it is: its place in its lane's list
// moves whenever a clip before it is added, moved or cut, and everything that
// held a clip by its place -- the selection, the picks, a pending write, the
// gestures inside it, the audio fetched for it -- went to another clip when it
// did (Joseph, 2026-10-01).  Ids are small numbers, `clipSeq` on the Lanes is
// the next, and a number is never handed out twice, as a sample's regions are
// (see sampleDoc.js).
//
// Lists of clips about to be written to `data`, as [slot, clips], each clip
// with an id of its own.  A clip already in `data` keeps its id; so does one
// carrying an id nothing else holds -- a clip moved or edited.  A clip with
// none, or one whose id another clip already holds -- a copy, a paste, the
// second half of a split -- takes the next.  Clips that are given one are new
// objects; the rest are the ones handed in.  `ids` maps each clip handed in to
// the id it has now, for a caller selecting what it just made.
export function withIds(data, lists) {
  const lanes   = data?.lanes ?? []
  const written = new Set(lists.map(([s]) => s))
  const had     = new Set
  const taken   = new Set
  let   seq     = Math.max(1, data?.clipSeq || 1)

  lanes.forEach((lane, s) => (lane?.clips ?? []).forEach(c => {
    if (!(0 < c?.id)) return
    seq = Math.max(seq, c.id + 1)
    if (written.has(s)) had.add(c)
    else taken.add(c.id)
  }))
  for (const [, list] of lists)
    for (const c of list) if (0 < c?.id) seq = Math.max(seq, c.id + 1)

  // The clips that were there keep their ids first, so a copy of one is what
  // gives way to it rather than the other way about
  const ids  = new Map
  const keep = c => {
    if (!(0 < c?.id) || taken.has(c.id)) return false
    taken.add(c.id)
    ids.set(c, c.id)
    return true
  }

  for (const [, list] of lists) for (const c of list) if (had.has(c)) keep(c)
  for (const [, list] of lists) for (const c of list) if (!ids.has(c)) keep(c)

  const out = lists.map(([s, list]) => [s, list.map(c => {
    if (!c || ids.has(c)) return c
    const id = seq++
    ids.set(c, id)
    return {...c, id}
  })])

  return {lists: out, seq, ids}
}


// ...and a whole Lanes' data given ids where its clips have none -- one loaded
// from a file, or written before there were ids (see upgrade.js)
export function idClips(data) {
  const lanes = data?.lanes ?? []
  const {lists, seq} = withIds(data, lanes.flatMap((l, s) =>
    l?.clips ? [[s, l.clips]] : []))

  for (const [s, list] of lists) lanes[s].clips = list
  if (lists.length) data.clipSeq = seq

  return data
}


// How far through its curve clip `c` is at position `x`, as 0..1.
//
// `bars` is the period: run past it and the shape repeats, which is what an
// extended clip does.  A clip with no length of its own repeats never -- the
// whole of it is one pass, which is also what a curve dropped on a lane gets.
// The PLAY REGION is what repeats, and it is a window INTO the curve rather
// than the whole of it: [off, off + span] of a shape that is `bars` long.  So
// moving the region changes what is heard and nothing about the curve -- not
// its length, not a point in it (Joseph, 2026-09-19).
//
// Absent, `span` is the whole curve from `off` on, which is what every clip is
// until a marker is moved, and what the old two-field form meant.
// Absent, it is the WHOLE curve -- not the whole curve from `off` on.  `off` is
// a phase offset and the region wraps around the shape's end, which is what
// keeps a left-trimmed clip anchored in time (see trimTo, and the test that
// says so).
export const spanOf = (c, beats) => {
  const bars = barsOf(c, beats)
  const span = 0 < c.span ? c.span : bars

  return Math.max(MIN_LEN, Math.min(span, bars))
}


// The offset REDUCED into the curve, which is where `phaseOf` reads it from.
// Anything drawing the clip has to come through here: `off` is kept raw as it
// is written (see spanTo), so trimming a left edge forward walks it past the
// curve's own length, and a view that took it literally drew an axis with no
// curve under it -- a straight line on the lane while the DSP went on wrapping
// and playing exactly the right thing (Joseph, 2026-09-20).
export const offOf = (c, beats) => {
  const bars = barsOf(c, beats)
  return 0 < bars ? mod(offRaw(c), bars) : 0
}


// ...unreduced, which is how `phaseOf` takes it
const offRaw = c => c.off || 0


// --- the play region, in the content's own units ----------------------------
// `off` and `span` are in BARS of the content, which is what the placement and
// the DSP want and what no editor marks a region out in: a curve editor has t
// over 0..1, a piano roll and a sequence have beats, a wave editor has frames.
// Every one of those is LINEAR in the phase -- the content is the thing the
// phase runs over, by definition -- so the conversion is this pair, written
// once, and a kind says only how many of its own units the content is (see
// ClipKind.units).
//
// Which is what stops this being four conversions in four editors, one of them
// written wrong (Joseph, 2026-09-20).
// How long ONE TIME ROUND of a clip's content is, in bars.  The one answer,
// asked for in six places in this file alone before it was written down.
//
// A kind whose content is AUTHORED carries the number: a curve is as long as it
// was drawn, and nothing but the drawing says so.  A kind whose content says it
// ITSELF is asked -- a sample's loop length lives in its document, and storing
// a second copy on the clip is what made a quarter-note loop repeat at an
// eighth every time the two drifted (Joseph, 2026-09-23).
//
// `len` is the fallback and not a default: a clip whose content has not
// arrived yet is as long as it covers, so it draws and plays as one repetition
// rather than as nothing at all.
//
// `beats` is the song's beats to a bar, for content measured in beats rather
// than bars.  Every reader below that measures in bars takes it on to here.
export const barsOf = (c, beats) => {
  const own = kindOf(c).contentBars(c, beats)

  return 0 < own ? own : (0 < c?.len ? c.len : 1)
}

export function regionOf(c, units = 1, beats) {
  const per  = units / barsOf(c, beats)
  const from = offOf(c, beats) * per

  return {from, to: from + spanOf(c, beats) * per}
}


// ...and back: the two fields that put the region THERE, for a caller to commit.
// Nothing else moves -- not where the clip sits, not how much lane it covers,
// not how long its content is (see ui/kinds/curve/CurveEditor.onMarker, which has
// said so since the markers were four).
export function regionTo(c, {from, to}, units = 1, beats) {
  const bars = barsOf(c, beats)
  const per  = bars / (0 < units ? units : 1)
  const off  = Math.max(0, Math.min(units, from)) * per

  return {off, span: Math.max(MIN_LEN, Math.min(bars, (to - from) * per))}
}


// What a clip is ALLOWED to hold, in one place.  Every writer ends here, so no
// gesture can leave one in a state the next gesture cannot get it out of.
//
// That is what stranded a clip whose `off` a trim had walked outside its own
// curve: the DSP wrapped and played it, the lane drew an axis with no shape
// under it, and neither the Time tool nor the curve editor could bring it back,
// because every one of them worked from a number that named no part of the
// shape (Joseph, 2026-09-20).
//
// Idempotent, which is what lets it run over a loaded file as well as over an
// edit (see engine/upgrade.fixLaneClips).
export function clampClip(c) {
  if (!c) return c

  const len  = Math.max(MIN_LEN, c.len || 0)
  const bars = barsOf({...c, len})
  const out  = {...c, at: Math.max(0, c.at || 0), len}

  // The region is a window INTO the curve: an offset outside it names no part
  // of the shape, and a window wider than the shape cannot be one either
  const off = 0 < bars ? mod(offRaw(c), bars) : 0

  if (off) out.off = off
  else delete out.off

  // ...and a kind that says its own content length has no window of its own to
  // keep.  A `span` beside it is a SECOND answer to how long one time round is,
  // and both get applied: a quarter-note loop under a half-content span
  // repeated every eighth, for two days (Joseph, 2026-09-23).  Files written
  // then still carry one, and this is where they lose it.
  if (!storesBars(kindOf(c))) delete out.span
  else if (0 < c.span) out.span = Math.min(Math.max(MIN_LEN, c.span), bars)

  return out
}


export function phaseOf(c, x, beats) {
  const bars = barsOf(c, beats)
  if (!(0 < bars)) return 0

  // Where in the CURVE the region has reached, as 0..1 of it.  Twice round:
  // once to loop the region, once because a region starting late in the shape
  // runs off its end and back to the beginning.
  return mod(offRaw(c) + intoOf(c, x, beats), bars) / bars
}


// ...and how far into the CURRENT repetition of the region `x` is, in bars.
//
// The inner half of `phaseOf`, on its own for the reader that needs elapsed
// TIME rather than a position in the content: a sample plays at its own rate
// from the top of each repetition, so what it wants is how long this one has
// been running (see audio/Lanes.playAudio).
export const intoOf = (c, x, beats) => mod(x - c.at, spanOf(c, beats))


// The clip covering `x`, or -1.  A clip covers its start and not its end, so
// two butted together hand over without either a gap or a sample from both.
//
// Linear: a lane holds a handful of clips, and the DSP does not ask per sample
// anyway -- it asks again when the position leaves the clip it is in (see
// audio/Lanes.js).
export function clipAt(clips, x) {
  for (let i = 0; i < clips.length; i++) {
    if (x < clips[i].at) return -1              // sorted: nothing further can
    if (x < clipEnd(clips[i])) return i
  }

  return -1
}


// What each clip is putting out as it ENDS, which is what the gap after it
// holds.  Precomputed per clip, since a gap is read as often as anything else
// and the answer only changes when the shape does.
//
// The limit approached from INSIDE the clip: a clip exactly a whole number of
// periods long lands on phase 0, and reading that literally would hold the
// curve's FIRST value through the gap instead of its last.
export function endValues(clips) {
  return clips.map(c => kindOf(c).valueAt(c, phaseOf(c, clipEnd(c)) || 1))
}


// What the lane puts out at `x`: the clip covering it, else the last value out
// before the gap, else silence.
//
// Read as a function of the position and never accumulated as playback goes
// past.  A held value carried forward would have to be reset on a seek, would
// be wrong after a loop jump, and would make an offline render depend on how it
// was reached; this way all three are the same answer.
//
// Over the clips as they PLAY, overlaps settled (see layered): `clips` sorted.
export function valueAt(clips, x, ends) {
  if (!clips.length) return REST

  const list = layered(clips)
  const i    = clipAt(list, x)
  if (0 <= i) {
    const c = clips[list[i][LAYER]]
    return kindOf(c).valueAt(c, phaseOf(c, x))
  }

  // In a gap, or before the first clip: the one that ended last
  let prev = -1
  for (let k = 0; k < list.length && list[k].at <= x; k++) prev = k

  return prev < 0 ? REST : (ends ?? endValues(clips))[list[prev][LAYER]]
}


// A clip put at `at` for `len`, with its CONTENT left where it is in time:
// moving the start by d moves the content origin with it, so the shape does not
// slide out from under an edge being dragged and nothing to the right of that
// edge re-phases (see docs/Automation_Clips.md).  Null where the result is too
// short to be worth keeping.
//
// This is the one piece of that arithmetic.  A left-edge drag, a right-edge
// drag, and every trim `place` does to a neighbour all come through here, which
// is what stops the three from disagreeing about where a repeat boundary went.
//
// `off` comes out reduced into the curve, as everything that reads it does.
// It used to be kept RAW, so that dragging an edge out and back gave the same
// number rather than a wrapped copy of it -- but the number is not what has to
// come back, the PHASE is, and wrapping preserves that exactly.  Raw, a trim
// could walk the offset outside the curve and strand the clip somewhere no
// gesture could reach (see clampClip).
export function spanTo(clip, at, len) {
  if (len < MIN_LEN) return null

  return clampClip({...clip, at, len,
    off: (clip.off || 0) + (at - clip.at)})
}


// A clip MOVED.  Its content goes WITH it: the phase belongs to the clip, so
// sliding one along the lane cannot change what it plays or where its repeats
// fall inside it (Joseph, 2026-09-19).
//
// Which is the opposite of `spanTo`, and the distinction is the whole of it:
// spanTo is a TRIM -- the content stays put in time and an edge moves over it,
// so `off` has to absorb the difference.  A move is not a trim and must not
// touch `off` at all.
//
// Never before zero: there is no arrangement out there to play it in, and a
// clip dragged past the start used to come back with its shape shifted.
export const moveTo = (clip, at) => clampClip({...clip, at})


// One EDGE moved to `x`.  Both directions through one function, because they
// are one gesture: dragging the left edge inward trims the clip and dragging it
// outward reveals the repetition before it, and neither is a special case of
// the other.
export const edgeTo = (clip, side, x) =>
  side == 'l' ? spanTo(clip, Math.max(0, x), clipEnd(clip) - Math.max(0, x))
    : spanTo(clip, clip.at, x - clip.at)


// A clip cut down to what of it lies within [start, end), or null where that
// leaves nothing.  Shrinks only -- it is an intersection, so it can never hand
// back more clip than it was given (cf. edgeTo, which is the gesture).
export function trimTo(clip, start, end) {
  const at = Math.max(clip.at, start)

  return spanTo(clip, at, Math.min(clipEnd(clip), end) - at)
}


// `clip` onto the lane, OVERWRITING what it lands on.  No longer what a move, a
// paste or a drop does -- clips may overlap, and those just add (see `insert`)
// -- but what PLAYING overlapping clips comes to: each laid over what is under
// it (see layered).
//
// Four things can happen to a clip already there: nothing, a trim from one
// side, deletion, or -- where the landing span is wholly inside it -- a SPLIT,
// with the right half keeping its phase through `off`.  Splitting is what makes
// the result honest: dropping into the middle of a clip leaves the parts either
// side of what was dropped, rather than eating one of them.
export function place(clips, clip) {
  const out = []
  const s   = clip.at
  const e   = clipEnd(clip)

  for (const o of clips) {
    const os = o.at, oe = clipEnd(o)

    if (oe <= s || e <= os) {out.push(o); continue}     // clear of it
    if (s <= os && oe <= e) continue                    // covered: gone

    if (os < s && e < oe) {                             // split in two
      out.push(trimTo(o, os, s), trimTo(o, e, oe))
      continue
    }

    // Overlapped on one side: keep the part outside the landing span
    out.push(oe <= e ? trimTo(o, os, s) : trimTo(o, e, oe))
  }

  out.push(clip)

  return sortClips(out.filter(Boolean))
}


// A clip made exactly ONE time round of what it plays, from the top: as long as
// its play loop, with its phase back at the loop's start (Joseph, 2026-09-23).
//
// One rule for every kind, because the loop is found the same way in all of
// them.  A clip with a window of its own (`span`) loops [off, off + span] of its
// content, so its loop STARTS at `off` and that stays.  Without one, its loop is
// the whole content -- a curve's shape, a sample's document loop (see
// SampleKind.contentBars) -- and `off` is only a phase, which a trim
// left behind, and which goes back to zero.
export function fitClip(c, beats) {
  return clampClip({...c, len: spanOf(c, beats), off: 0 < c.span ? c.off : 0})
}


// A clip with what it SHOWS baked into its curve: the part outside its own
// start and end thrown away, and whatever is left made the whole of the shape.
// So `bars` becomes `len`, `off` goes, and a clip that was repeating or was
// trimmed off its content origin stops being either (Joseph, 2026-09-19).
//
// The points inside each repetition are carried over as they stand, bends and
// all; only where a repetition is CUT is a point invented, and that one is
// sampled from the curve so the value at the cut is exactly what was drawn
// there.  The partial segment's bend is not carried -- a bend describes a span
// that no longer exists.
// The REPETITIONS a clip plays, as the stretches of its own time each one
// covers: where in the content that stretch starts (`phase`), how much of the
// content it gets through before the shape starts over (`room`), and the two
// ends of it in the clip's own 0..1.
//
// Pure placement, so every kind that can bake its repeats in walks this same
// list and only what is done PER stretch is the kind's (see ClipKind.chop).
//
// `end` is where the clip leaves off, as a phase -- the limit from INSIDE, so
// one a whole number of periods long ends on the content's last value and not
// on its first.
export function stretches(clip, beats) {
  const bars = barsOf(clip, beats)
  const off  = offRaw(clip)
  const list = []

  for (let x = 0; x < clip.len - EPS_T;) {
    const phase = mod(x + off, bars)
    const room  = Math.min(bars - phase, clip.len - x)

    list.push({phase, room, t0: x / clip.len, t1: (x + room) / clip.len})
    x += room
  }

  return {bars, off, list, end: mod(clip.len + off, bars) / bars || 1}
}


// A clip with what it SHOWS baked into its content: the part outside its own
// start and end thrown away, and whatever is left made the whole of it.  So
// `bars` becomes `len`, `off` goes, and a clip that was repeating or was
// trimmed off its content origin stops being either (Joseph, 2026-09-19).
//
// What that MEANS is the kind's -- a curve rewrites its points, and a sample
// reference cannot be baked at all and says so by handing back nothing.  The
// walk over the repetitions is this file's, because it is the same walk
// whatever is being baked.
export function chopTo(clip, beats = 4) {
  if (!(0 < clip.len)) return clip

  // A kind that cannot bake its region in says so with `canChop`, and its
  // inherited `chop` hands back nothing -- a sample names a file, and there is
  // nowhere to write a region into a name (see ClipKind).  `beats`
  // is for a kind whose content is not in bars: a pattern's notes are in beats.
  return kindOf(clip).chop(clip, {...stretches(clip, beats), beats}) ?? clip
}


// A stretch of time too short to be worth emitting.  Not the same idea as
// engine/kinds' EPS_T, which is about two POINTS too close together to be two.
const EPS_T = 1e-6


// `clip` added to the lane where it is, over whatever it overlaps.  Nothing
// under it is cut or deleted: where two overlap, the later start plays and is
// the one a click takes, and of two starting together the one placed last
// (Joseph, 2026-10-01).  Moving it away shows the other whole again.
export const insert = (clips, clip) => sortClips([...clips, clip])


// What a lane PLAYS: its clips, sorted, laid down in that order, each over
// what is under it -- so where two overlap the later start holds the stretch,
// and an earlier clip picks up again past a shorter one on top of it, its
// phase kept (see place, trimTo).  A piece names the clip it is part of by
// its index in `clips` as LAYER.  Clips that do not overlap come back as they
// are, one piece each.
export const LAYER = Symbol('layer')

export function layered(clips) {
  let out = []
  clips.forEach((c, k) => out = place(out, {...c, [LAYER]: k}))

  return out
}


// Room for a NEW clip at `x`, up to `want` bars: the space to the next clip and
// no further.  Creation is the one thing that never overwrites -- making
// something is not a reason to destroy something that exists -- so a
// double-click in a gap too small for a whole clip gets a short one, and one
// with no room at all gets nothing (see docs/Automation_Clips.md).
export function roomAt(clips, x, want) {
  if (0 <= clipAt(clips, x)) return 0

  let end = Infinity
  for (const c of clips) if (x < c.at && c.at < end) end = c.at

  return Math.min(want, end - x)
}
