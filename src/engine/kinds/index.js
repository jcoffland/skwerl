import {CurveKind} from './CurveKind.js'
import {NoteKind} from './NoteKind.js'
import {SeqKind} from './SeqKind.js'
import {SampleKind} from './SampleKind.js'
import {UnknownKind} from './ClipKind.js'

// The kinds a clip can be, by the name a clip carries (see ClipKind.js).


export const KINDS = {
  curve:  CurveKind,
  note:   NoteKind,
  seq:    SeqKind,
  sample: SampleKind,
}

export const CURVE   = CurveKind
export const UNKNOWN = UnknownKind


// A clip's kind, always.  No `kind` at all is a curve -- which is what every
// clip written before kinds existed is, so nothing already saved needs
// converting -- and a kind this build does not have is UNKNOWN, not a curve.
export const kindOf = clip =>
  clip?.kind == undefined ? CurveKind : KINDS[clip.kind] ?? UnknownKind


// The kinds a user may MAKE, in the order they are offered.  Every one of them,
// so adding a kind puts it in the menu with no second list to keep in step.
export const kindList = () => Object.values(KINDS)


// The `kind` a clip of `k` carries: none on a curve, since absent means curve
// and that is what every clip written before kinds existed says
export const kindTag = k => k.kind == 'curve' ? {} : {kind: k.kind}


// A new clip of `kind`, placed and sized by the caller
export function blankClip(kind, at, len, opts) {
  const k = KINDS[kind] ?? CurveKind

  return {at, len, ...storedBars(k, len),
    ...kindTag(k), ...k.blank({...opts, bars: len})}
}


// ...and one made FROM a loaded file: the payload its kind read, plus the
// PLACEMENT that makes it a clip.  Same shape as a blank one, for the same
// reason -- a payload on its own has nowhere to be, and every reader of a lane
// skips a clip with no length, so one dropped from the library was invisible
// and silent while its audio was fetched anyway (Joseph, 2026-09-20).
// `bars` may be NULL: nothing knows how long the content is yet, which is a
// sample whose file has no preview.  The clip is a bar of lane either way, and
// is sized the moment its audio turns up -- guessing here would be a length it
// then keeps (see SampleUI.barsOf, audio/Lanes.settleBags).
export function clipFrom(kind, load, bars) {
  const k   = KINDS[kind] ?? CurveKind
  const len = 0 < bars ? bars : 1

  return {at: 0, len, ...storedBars(k, bars),
    ...kindTag(k), ...load}
}


// Whether a kind keeps its content length ON THE CLIP, or works it out from
// what the clip holds.  ASKED rather than declared, so there is no second thing
// to say and no way for the two to disagree: offer the kind a stored length and
// see whether it takes it.
export const storesBars = kind => 0 < kind.contentBars({bars: 1})


// ...and a content length to WRITE DOWN, or nothing.  Storing a second copy
// beside what a kind derives its length from is the whole of what went wrong
// with sample clips (see SampleKind.contentBars).
export const storedBars = (kind, bars) =>
  0 < bars && storesBars(kind) ? {bars} : {}
