import {sampleCurve} from '../algo/CurveShape.js'
import {slotsFor, activeAt, emit, stepAt} from '../algo/noteSched.js'
import {GATE, FREQ, VEL, PRES} from './note.js'
import {BLANK_SEQ, MAX_STEPS, stepBeats, loopBeats} from './seqData.js'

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
// back out, and how a kind is DRAWN is `ui/clipPaint.js`, because a canvas has
// no business in the worker's bundle.

// The closest two points in a shape may be.  A zero-length segment is not a
// shape, and the PAIR either side of a repeat boundary is what this leaves room
// for.  Not the same number `clips.stretches` guards its loop with, though they
// are equal: that one is a stretch of TIME too short to bother with, this one
// two points too close to be two.
const EPS_T = 1e-6

const clamp01 = t => t < 0 ? 0 : 1 < t ? 1 : t


export class ClipKind {
  // --- what it is ------------------------------------------------------------
  static kind  = 'clip'
  static key   = null      // where the payload lives on a clip
  static out   = null      // which of a lane's ports it feeds
  static media = null      // the library kind it loads, saves and previews as
  static label = 'Clip'

  // ...and every library kind it can be made of, which is that one unless the
  // kind says otherwise: a recording is a sample too (see SampleClip)
  static get takes() {return this.media ? [this.media] : []}

  // Whether its play region can be baked into its content.  A sample cannot: it
  // names a file, and there is nowhere to write a region into a name.
  static canChop = true

  // ...and whether what it plays can be RENDERED to a file of its own and the
  // clip pointed at that -- which is the sample's way of baking itself in (see
  // LanesEditor.bounceClip)
  static canBounce = false

  // Whether a clip keeps a PHASE into its content, `off`, so that trimming its
  // left edge leaves the content where it was in time.  A sequence does not:
  // its steps always start at the clip's start (see clips.clampClip).
  static phased = true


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
  // drift (see SampleClip, SeqClip, and clips.barsOf, which is what asks).
  //
  // `beats` is the song's beats to a bar, for a kind whose content is measured
  // in beats and not bars.
  static contentBars(clip, beats = 4) {return 0 < clip?.bars ? clip.bars : 0}


  // ...and how long the CONTENT is in the units it is authored in: a curve is
  // one (it IS 0..1 of itself), a pattern is beats, a sequence is steps, a
  // sample is frames.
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
  // ui/clipPaint.js, `read`), and `media` above is what joins the two.


  // --- what it is worth ------------------------------------------------------
  static valueAt(clip, phase) {return 0}

  // Its region and its repeats written into its content, so the clip can stand
  // alone.  `reps` is the placement's walk over the repetitions, which every
  // kind that can bake walks the same way (see clips.stretches).
  static chop(clip, reps) {return null}


  // --- how it SOUNDS ---------------------------------------------------------
  // A kind that feeds the note port says how here, and nothing outside asks
  // which kind it is (see audio/Lanes.playNotes).
  //
  // `prepare` is whatever is worth working out once per edit -- a note pattern
  // lays its notes onto voices, a step pattern has nothing to lay out.  `play`
  // writes ONE sample of one clip and returns which voices sounded, as a
  // boolean array the caller owns.
  static prepare(clip, nv, beats) {return null}

  static play(e, at, out, s, st, ctx) {}

  // What a painter reads off a clip is not here either, for the same reason
  // reading a file is not: it needs the library's picture of a sample and the
  // song's beats to a bar, neither of which exists down here (see
  // ui/clipPaint.js, `view`).
}


// A curve: breakpoints over 0..1 of its own length, exactly a `.skwerl-curve`.
export class CurveClip extends ClipKind {
  static kind  = 'curve'
  static key   = 'points'
  static out   = 'auto'
  static media = 'curve'
  static label = 'Curve'

  // Flat at whatever the lane is already putting out, so a clip drawn into a
  // gap picks up where the one before it left off rather than jumping to zero
  static blank({held} = {}) {
    const v = held ?? 0
    return {points: [{t: 0, v}, {t: 1, v}]}
  }

  static barsOf(p) {return 0 < p?.bars ? p.bars : 1}

  static valueAt(clip, phase) {return sampleCurve(clip.points || [], phase)}


  // `bars` becomes `len`, `off` goes, and the curve holds every repetition
  // drawn out.  The points inside each repetition are carried over as they
  // stand, bends and all; only where a repetition is CUT is a point invented,
  // and that one is sampled so the value at the cut is what was drawn there.
  static chop(clip, {bars, end, list}) {
    const pts = clip.points || []
    if (pts.length < 2) return null

    const out = []
    const vAt = ph => sampleCurve(pts, ph)

    const add = (t, v, from) => {
      const p = {t: clamp01(t), v}
      if (from?.c) p.c = from.c
      if (from?.s) p.s = from.s
      if (from?.out) p.out = from.out
      if (from?.in)  p.in  = from.in

      if (!out.length || EPS_T / 2 < p.t - out[out.length - 1].t) out.push(p)
    }

    for (const {phase, room, t0, t1} of list) {
      // Where a stretch lands exactly ON a source point -- every stretch of a
      // clip that was never trimmed -- that point comes over WHOLE: its bend
      // describes the segment leaving it, and synthesizing a bare point there
      // threw the curvature away (Joseph, 2026-09-19).
      const at0 = pts.find(p => Math.abs(p.t * bars - phase) < EPS_T * bars)

      add(t0, at0 ? at0.v : vAt(phase / bars), at0)

      for (const p of pts) {
        const at = p.t * bars - phase
        if (at <= EPS_T * bars || room <= at) continue
        add(t0 + at / clip.len, p.v, p)
      }

      // Where the shape STARTS OVER, both sides of it: the last value then the
      // first, a hair apart.  Without the pair the wrap reads as a ramp across
      // the whole next repetition, which is the one thing a repeat is not.
      if (t1 < 1) add(t1 - EPS_T, vAt((phase + room) / bars))
    }

    add(1, vAt(end))

    const next = {...clip, bars: clip.len, points: out}
    delete next.off

    return next
  }
}


// A note pattern: what a Piano Roll holds -- {t, dur} in beats, note 0-127,
// vel/pres, glide, chance and range.  The roll's whole expression set, because
// it is data and a schedule, and a format that starts lossy cannot be widened
// later without a conversion.
//
// It answers no `valueAt`: a note is an EVENT and not a value at a phase, so
// what a lane does with these is schedule them onto voices (see audio/Lanes.js).
//
// What plays is its LOOP, `play: {from, bars}`, exactly as a sample document's
// is: `from` in the content's own units -- beats, where the notes are -- and
// the loop's length in bars, the one number the lane repeats at.  Notes outside
// it stay in the pattern and are not heard.  So a note clip has no window of
// its own either, and setting the loop in the roll IS setting how often the
// lane repeats (see SampleClip.contentBars, docs/Sample_Clips.md).
export class NoteClip extends ClipKind {
  static kind  = 'note'
  static key   = 'notes'
  static out   = 'note'
  static media = 'midi'
  static label = 'Notes'

  static blank({bars = 1} = {}) {return {notes: [], play: {from: 0, bars}}}

  static barsOf(p) {return 0 < p?.play?.bars ? p.play.bars : 1}

  // A `bars` left on an older clip is ignored rather than read, as a sample's is
  static contentBars(clip) {return 0 < clip?.play?.bars ? clip.play.bars : 0}


  // The loop in BEATS: where it starts and how long it is.  A clip whose
  // pattern has no loop yet plays as much as it covers.
  static loop(clip, beats = 4) {
    const bars = NoteClip.contentBars(clip) || (0 < clip?.len ? clip.len : 1)

    return {from: clip?.play?.from ?? 0, len: bars * beats}
  }


  // The notes laid onto voices, so no voice ever holds two at once.  Once per
  // edit, because the assignment is the expensive half (see algo/noteSched.js).
  //
  // Laid out from the loop's start, so a position is how far into the loop it
  // is and the wrap the voices are scored against is the loop's.  A note that
  // ends before the loop starts is not in it.
  static prepare(clip, nv, beats) {
    const {from, len} = NoteClip.loop(clip, beats)
    const notes = (clip.notes ?? []).filter(n => from < n.t + n.dur)
      .map(n => ({...n, t: n.t - from}))

    return {slots: slotsFor(notes, len, nv), len}
  }


  // `at` is how far into the loop this sample is, as 0..1 of it.  Each voice
  // reads its own slot list; a note that lost its chance roll holds the lane at
  // rest and claims nothing.
  static play(e, at, out, s, st, {nv, bps, rand, playing}) {
    const pos = at * (e.prep?.len ?? 0)

    for (let v = 0; v < nv; v++) {
      const slot = e.prep?.slots?.[v]
      const on   = slot ? activeAt(slot, pos) : null

      if (emit(out, v, s, on, st.hold[v], bps, rand)) playing[v] = true
    }
  }


  // The repeats laid out as notes, over the same walk a curve's chop takes.
  // The walk is in bars and the notes in beats, hence `beats`.
  static chop(clip, {list, beats = 4}) {
    const notes = clip.notes || []
    if (!notes.length) return null

    const {from} = NoteClip.loop(clip, beats)
    const out    = []

    for (const {phase, room, t0} of list)
      for (const n of notes) {
        const at = n.t - from - phase * beats
        if (at < -EPS_T || room * beats <= at) continue

        out.push({...n, t: t0 * clip.len * beats + at})
      }

    const next = {...clip, notes: out, play: {from: 0, bars: clip.len}}
    delete next.off

    return next
  }
}


// A step sequence: what a Beat Seq holds -- a row of steps with a velocity and
// a length each and no pitch at all.  It feeds the note port, because a trigger
// and a velocity IS a note as far as the wire is concerned.
//
// Its LOOP is its steps at its step size, `steps × div`, and the clip repeats
// it through its whole length.  No play region and no phase into it: nothing is
// stored on the clip, so changing either IS changing how often the lane
// repeats, and the steps always start at the clip's start (see
// docs/BeatSeq_Clips.md).
export class SeqClip extends ClipKind {
  static kind   = 'seq'
  static key    = 'seq'
  static out    = 'note'
  static media  = 'seq'
  static label  = 'Sequence'
  static phased = false

  static blank() {return {seq: BLANK_SEQ()}}

  static contentBars(clip, beats = 4) {
    return clip?.seq ? loopBeats(clip.seq) / (0 < beats ? beats : 4) : 0
  }

  // A loaded sequence is a clip's payload whole, so the same answer
  static barsOf(p, beats) {return SeqClip.contentBars(p, beats)}

  // A step pattern is its steps, which is what a step editor marks out in
  static units(clip) {return Math.max(1, clip?.seq?.steps | 0)}


  // A step pattern has no voices of its own: every step is the same trigger, so
  // it sounds on voice 0 and the rest of the lane's width sits at rest.
  //
  // `at` is how far into the loop this sample is, as 0..1 of it.  `cycle` is
  // which pass over the loop this is, which the caller counts -- the loop
  // wraps, so the step index alone cannot tell it coming round from standing
  // still (see algo/noteSched.stepAt).
  static play(e, at, out, s, st, {nv, cycle, playing}) {
    const seq = e.clip.seq
    const on  = stepAt(seq, at * (seq?.steps || 1), cycle, st.step)

    out[0][GATE][s] = on
    out[0][VEL][s]  = st.step.vel
    out[0][FREQ][s] = 0
    out[0][PRES][s] = 0
    if (on) playing[0] = true

    for (let v = 1; v < nv; v++)
      for (let l = 0; l < out[v].length; l++) out[v][l][s] = 0
  }


  // Its repeats written out as steps, so the clip's whole length is one pass:
  // as many steps of its size as the clip covers, up to what a sequence holds.
  static chop(clip, {beats = 4}) {
    const seq   = clip.seq
    const steps = seq?.steps | 0
    if (!steps) return null

    const n    = Math.round(clip.len * beats / stepBeats(seq))
    const vels = [], lens = []

    for (let i = 0; i < Math.max(1, Math.min(MAX_STEPS, n)); i++) {
      vels.push(seq.vels?.[i % steps] ?? 0)
      lens.push(seq.lens?.[i % steps] ?? 1)
    }

    return {...clip, seq: {...seq, steps: vels.length, vels, lens}}
  }
}


// A sample: a REFERENCE to a file, plus how to play it.  The audio itself is
// never in the clip -- the worker's copy is fetched and written on as
// `_window`, exactly as a Sampler's is (see audio/Lanes.mediaBags,
// engine/MediaResolve.js), and the UI draws the library's own envelope of the
// same file (see ui/clipPaint.clipArt).
//
// Basic playback: a rate, a gain and an optional loop.  No grain train and no
// stretch -- those are Sampler's, and a clip that needs them is a Sampler wired
// to a note lane.
export class SampleClip extends ClipKind {
  static kind    = 'sample'
  static key     = 'src'
  static out     = 'audio'
  static media   = 'sample'
  static takes   = ['sample', 'recording']
  static label   = 'Sample'
  static canChop = false
  static canBounce = true

  static blank() {return {src: null, rate: 1, gain: 1, loop: false}}


  // ...and its content length is its DOCUMENT's loop, which is already in bars
  // and is the only musical number a sample document has (see sampDoc's
  // header).  Nothing is stored on the clip and nothing keeps anything in step:
  // setting the loop in the editor IS setting how often the lane repeats.
  //
  // A `bars` left on an older clip is ignored rather than read, so a stale one
  // cannot come back and win.
  static contentBars(clip) {return 0 < clip?.play?.bars ? clip.play.bars : 0}

  // No `units`.  That is how a clip's own `off`/`span` are turned into an
  // editor's units and back, and a sample clip has neither: its loop is its
  // document's, and the wave editor is already showing that document (see
  // clips.regionOf, components/SampleClipEditor.loopRange).


  // How much BAR a stretch of audio covers at a given tempo.  Used to decide
  // how long one time round of a NEW clip should be -- the file, once -- and
  // for nothing after that: from then on the loop is the document's and moving
  // it is the only thing that changes it (see contentBars, Lanes.settleBags).
  //
  // The one place this arithmetic is written, so the block a drop makes and the
  // loop the settle writes cannot disagree about it (see
  // ui/clipPaint.SamplePaint.barsOf, which asks).
  static barsOfAudio(frames, {rate = 48000, bpm = 120, beats = 4} = {}) {
    const secs = frames / (0 < rate ? rate : 48000)

    return secs * (bpm / 60) / (0 < beats ? beats : 4)
  }
}


// A kind this build has never heard of.  A file may name one -- written by a
// later Skwerl, or by one with a kind that has since gone -- and the two halves
// of what to do pull opposite ways: it should still DRAW, so the clip can be
// seen and moved and deleted rather than silently vanishing, and it must not
// PLAY, because nothing here knows what it would sound like.
export class UnknownClip extends ClipKind {
  static kind    = 'unknown'
  static label   = 'Unknown'
  static canChop = false
}


export const KINDS = {
  curve:  CurveClip,
  note:   NoteClip,
  seq:    SeqClip,
  sample: SampleClip,
}

export const CURVE   = CurveClip
export const UNKNOWN = UnknownClip


// A clip's kind, always.  No `kind` at all is a curve -- which is what every
// clip written before kinds existed is, so nothing already saved needs
// converting -- and a kind this build does not have is UNKNOWN, not a curve.
export const kindOf = clip =>
  clip?.kind == undefined ? CurveClip : KINDS[clip.kind] ?? UnknownClip


// The kinds a user may MAKE, in the order they are offered.  Every one of them,
// so adding a kind puts it in the menu with no second list to keep in step.
export const kindList = () => Object.values(KINDS)


// A new clip of `kind`, placed and sized by the caller.  `kind` is left OFF a
// curve, since absent means curve and that is what every clip written before
// kinds existed says.
export function blankClip(kind, at, len, opts) {
  const k = KINDS[kind] ?? CurveClip

  return {at, len, ...storedBars(k, len),
    ...(k.kind == 'curve' ? {} : {kind: k.kind}), ...k.blank({...opts, bars: len})}
}


// ...and one made FROM a loaded file: the payload its kind read, plus the
// PLACEMENT that makes it a clip.  Same shape as a blank one, for the same
// reason -- a payload on its own has nowhere to be, and every reader of a lane
// skips a clip with no length, so one dropped from the library was invisible
// and silent while its audio was fetched anyway (Joseph, 2026-09-20).
// `bars` may be NULL: nothing knows how long the content is yet, which is a
// sample whose file has no preview.  The clip is a bar of lane either way, and
// is sized the moment its audio turns up -- guessing here would be a length it
// then keeps (see ui/clipPaint.SamplePaint.barsOf, audio/Lanes.settleBags).
export function clipFrom(kind, load, bars) {
  const k   = KINDS[kind] ?? CurveClip
  const len = 0 < bars ? bars : 1

  return {at: 0, len, ...storedBars(k, bars),
    ...(k.kind == 'curve' ? {} : {kind: k.kind}), ...load}
}


// Whether a kind keeps its content length ON THE CLIP, or works it out from
// what the clip holds.  ASKED rather than declared, so there is no second thing
// to say and no way for the two to disagree: offer the kind a stored length and
// see whether it takes it.
export const storesBars = kind => 0 < kind.contentBars({bars: 1})


// ...and a content length to WRITE DOWN, or nothing.  Storing a second copy
// beside what a kind derives its length from is the whole of what went wrong
// with sample clips (see SampleClip.contentBars).
export const storedBars = (kind, bars) =>
  0 < bars && storesBars(kind) ? {bars} : {}
