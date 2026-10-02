// What a clip HOLDS, and everything that depends on what it holds.
//
// A clip is PLAIN DATA -- it lives in `config.data`, it goes through Patch, it
// crosses to the worker and it is written to a file -- so a kind cannot be a
// class the clip is an instance of.  It is a class of STATICS that operates on
// that data, and `kindOf(clip)` hands you the right one.
//
// The base declares every question a caller may ask; a kind answers the ones
// that mean something for it and inherits the rest.  That is the whole of the
// design, and it is what the first cut got wrong: it was a table of the two
// questions that had occurred to me, so every caller needing a third grew a
// `switch (kind)` of its own.  Four of those went wrong -- a MIDI file loaded
// into a clip did nothing, a sample placed itself as a flat curve carrying the
// sample's name, and a clip being dragged previewed differently from the same
// clip once dropped (Joseph, 2026-09-20).
//
// So: when a caller is about to ask "which kind is this", the answer belongs
// here instead.
//
// Nothing here imports `clips.js`.  The placement calls in, a kind never calls
// back out, and how a kind is DRAWN is `ui/kinds/`, because a canvas has
// no business in the worker's bundle.


// The closest two points in a shape may be.  A zero-length segment is not a
// shape, and the PAIR either side of a repeat boundary is what this leaves room
// for.  Not the same number `clips.stretches` guards its loop with, though they
// are equal: that one is a stretch of TIME too short to bother with, this one
// two points too close to be two.
export const EPS_T = 1e-6

export class ClipKind {
  // --- what it is ------------------------------------------------------------
  static kind  = 'clip'
  static key   = null      // where the payload lives on a clip
  static out   = null      // which of a lane's ports it feeds
  static media = null      // the library kind it loads, saves and previews as
  static label = 'Clip'

  // ...and every library kind it can be made of, which is that one unless the
  // kind says otherwise: a recording is a sample too (see SampleKind)
  static get takes() {return this.media ? [this.media] : []}

  // Whether its play region can be baked into its content.  A sample cannot: it
  // names a file, and there is nowhere to write a region into a name.
  static canChop = true

  // ...and whether what it plays can be RENDERED to a file of its own and the
  // clip pointed at that -- which is the sample's way of baking itself in (see
  // LanesEditor.bounceClip)
  static canBounce = false


  // --- what it holds ---------------------------------------------------------
  // A new, empty payload.  `opts` carries what the lane can offer -- the value
  // it is already putting out -- which only a curve has any use for.
  static blank(opts) {return {}}

  // How long a loaded payload is, in bars
  static barsOf(payload, beats = 4) {return 1}


  // How long ONE TIME ROUND of a clip's content is, in bars.  Stored on the
  // clip, for a kind whose content is AUTHORED: a curve is as long as it was
  // drawn and only the drawing says so.  A kind whose content says it ITSELF
  // overrides this and answers from the payload, so there is no second copy to
  // drift (see SampleKind, SeqKind, and clips.barsOf, which is what asks).
  //
  // `beats` is the song's beats to a bar, for a kind whose content is measured
  // in beats and not bars.
  static contentBars(clip, beats = 4) {return 0 < clip?.bars ? clip.bars : 0}


  // ...and how long the CONTENT is in the units it is authored in: a curve is
  // one (it IS 0..1 of itself), a pattern or a sequence is beats, a sample is
  // frames.
  //
  // This is the whole of what a kind has to say about its PLAY REGION.  The
  // region lives on the clip as `off` and `span`, in bars, and every editor
  // marks one out in its own units instead -- so the conversion is written once
  // against this number and no editor does arithmetic of its own (see
  // clips.regionOf / regionTo).  Before that each of them converted for itself,
  // and the sample's was wrong (Joseph, 2026-09-20).
  //
  // `ctx` is what the clip cannot say: `beats` is the song's beats to a bar,
  // `frames` how many samples the audio a clip names turned out to be.
  static units(clip, ctx) {return 1}

  // Reading a library FILE is not here: it is I/O, and this module is imported
  // by the worker to play a lane.  A kind's other half does it (see
  // ui/kinds/, `read`), and `media` above is what joins the two.


  // --- what it is worth ------------------------------------------------------
  static valueAt(clip, phase) {return 0}

  // Its region and its repeats written into its content, so the clip can stand
  // alone.  `reps` is the placement's walk over the repetitions, which every
  // kind that can bake walks the same way (see clips.stretches).
  static chop(clip, reps) {return null}


  // --- how it SOUNDS ---------------------------------------------------------
  // A lane plays each of its ports -- `auto`, `note`, `audio` -- through the
  // kinds of the clips on it, and nothing outside asks which kind a clip is
  // (see audio/Lanes.playPort).
  //
  // What a port does where NO clip is playing is the PORT's, not a clip's: a
  // curve lane holds what its last clip ended on, a note lane rests, an audio
  // lane is silent.  `port` is the kind that answers for the port this one
  // feeds -- itself, unless it shares one (see SeqKind).
  static get port() {return this}

  // Whether the port goes on playing where the head has stopped: a curve holds
  // the value it stopped on, notes and audio fall silent
  static idle = false

  // Whether a clip has what it needs to be heard at all: a sample with no audio
  // handed over yet has nothing to read (see audio/Lanes.mediaBags)
  static ready(clip) {return true}

  // What a port keeps between samples on one lane, built once per edit.  `was`
  // is the last edit's, so what is held across an edit -- a sounding note --
  // is carried rather than started again.  `ctx` is the lane's: `nv` voices,
  // `beats` to a bar, the `rate`.
  static lane(ctx, was) {return {}}

  // Whatever is worth working out once per edit, per clip: a note pattern lays
  // its notes onto voices, a sample opens its source.  Against the same `ctx`.
  static prepare(clip, ctx) {return null}

  // ONE sample of one clip, `at` 0..1 through its content, into `out` at `s`.
  // `e` is the lane's entry for the clip: `clip`, its `prep`, and what the
  // placement worked out -- `bars` one time round, `span` of lane it repeats
  // over, `end` the value it ends on.  `c` is the block's: `voices`, `beats`,
  // `rate`, `rand`, the lane's `pool`, and per sample `x` (bars), `pass`,
  // `bps`, `bpm`.
  static play(e, at, out, s, st, c) {}

  // ...one sample where no clip is -- `before` is the entry that ended last, or
  // null -- and the edges of a block.  `begin` answering false skips the port
  // for the block.
  static rest(out, s, st, before, c) {}

  static begin(out, st, c) {}

  static end(out, st, c) {}

  // What a painter reads off a clip is not here either, for the same reason
  // reading a file is not: it needs the library's picture of a sample and the
  // song's beats to a bar, neither of which exists down here (see
  // ui/kinds/, `view`).
}


// A kind this build has never heard of.  A file may name one -- written by a
// later Skwerl, or by one with a kind that has since gone -- and the two halves
// of what to do pull opposite ways: it should still DRAW, so the clip can be
// seen and moved and deleted rather than silently vanishing, and it must not
// PLAY, because nothing here knows what it would sound like.
export class UnknownKind extends ClipKind {
  static kind    = 'unknown'
  static label   = 'Unknown'
  static canChop = false
}
