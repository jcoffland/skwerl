import {shallowReactive} from 'vue'
import {paintCurve, paintBends, paintPoints, paintHandles, paintNotes,
  paintSteps, paintWave} from './curvePaint.js'
import {KINDS}       from '../engine/clipKinds.js'
import registry      from '../engine/MediaRegistry.js'
import preview       from '../engine/mediaPreview.js'
import {sentPeaks}   from '../engine/MediaResolve.js'
import {relinkFields} from '../engine/relink.js'
import {midiPattern} from '../engine/mediaDrop.js'

// How a clip is DRAWN on a lane, and which editor opens it.  One class per
// kind, keyed by the same name `engine/clipKinds.js` uses.
//
// Two files and not one, because they belong to different sides.  What a clip
// HOLDS and what it is WORTH is the engine's -- the worker imports it to play a
// lane, and a canvas painter has no business in that bundle.  What it LOOKS
// like is the UI's and needs the whole of curvePaint.  The kind NAME is the
// join, and `test/lanescomp.js` checks it from both ends.
//
// Each answers four questions:
//
//   view     the fields it draws FROM, read off a clip
//   body     draw one pass of the clip's content into its rect
//   overlay  ...and whatever of it can be grabbed, drawn once per REPETITION
//   editor   the panel component that opens when the block is opened
//
// The split between body and overlay is the repetition, and the kind knows
// which side it falls on: a curve's body repeats per PIXEL inside `samples`, so
// it is drawn once for the whole rect, while a point is drawn at its own t and
// has to be laid down again in every copy.  Walking the repetitions is the
// view's.
//
// A painter reads the fields its own `view(clip)` hands over and nothing else,
// so the block on a lane and the ghost on the pointer are drawn from the same
// fields by the same code.  They were not: the ghost built a lane carrying
// `points` alone, so a sample or a pattern being dragged previewed as an empty
// curve and then landed as something else again (Joseph, 2026-09-20).
//
// `view` is HERE and not on the engine's half, where it started: what a painter
// reads is the painter's own business, and only up here can it reach what the UI
// knows -- the library's picture of a file, and how many beats a bar is.


// What a clip's FILE looks like, answered synchronously.  This is the FALLBACK
// -- a clip in the config is drawn from the audio that reached the DSP (see
// SamplePaint.view) -- and what a clip on the pointer has, since nothing has
// fetched for something that is not in the config yet.
//
// The library already builds a picture for every kind it has, memoized for the
// session and cached in the store, so nothing new is decoded here at all (see
// engine/mediaPreview.js).
//
// Reactive because a painter is not.  The first read misses, starts the fetch
// and draws nothing; the write brings back every view holding that uri, through
// whatever computed built its lanes.  Shallow on purpose -- the peaks are a
// typed array and a deep proxy over one would be read a pixel at a time.
//
// A failure is remembered rather than retried, as a missing file is everywhere
// else; a reload tries again (see MediaResolve.load).
const shown = shallowReactive(new Map())      // uri -> preview, or null

export function clipArt(uri) {
  if (!uri) return null
  if (shown.has(uri)) return shown.get(uri)

  shown.set(uri, null)
  preview(uri).then(p => shown.set(uri, p ?? null))
    .catch(e => console.log(`Cannot show ${uri}: ${e.message}`))

  return null
}


export class ClipPaint {
  static kind   = 'clip'
  static editor = null

  // The fields `body` and `overlay` read, as a flat bag.  `ctx` is what the
  // clip cannot say for itself: `beats` is how many beats a bar is, which is the
  // song's and not the clip's.
  static view(clip, ctx) {return {}}

  static body(ctx, view) {}
  static overlay(ctx, view) {}


  // How long a loaded file is, IN BARS.  Usually the payload says -- a curve
  // carries its length, a MIDI file its beats -- so this hands the question
  // straight to the engine half, and is here for the kind whose answer is in
  // the file itself rather than in anything read out of it.
  static async barsOf(uri, load, {beats = 4, bpm = 120} = {}) {
    return KINDS[this.kind]?.barsOf(load, beats) ?? 1
  }


  // A library file as this kind's payload, or null where the file is not one.
  //
  // The READING lives here and not on the engine's half, because it is I/O and
  // that half is imported by the worker to play a lane.  A curve and a sequence
  // are JSON; a MIDI file and a sample are binary, and asking the registry for
  // json on either throws on the first byte -- `MThd` is not valid JSON
  // (Joseph, 2026-09-20).  A caller deciding which to use would be the switch
  // this design exists to delete, so the kind decides.
  static async read(uri) {return null}
}


// How long a clip's CONTENT is, in bars -- the same rule the lane specs place a
// block by (see LanesEditor.laneSpecs).  `bars` is the content and `len` is how
// much lane it covers; they are equal until a clip is trimmed or repeated.
const barsOf = clip => 0 < clip?.bars ? clip.bars : clip?.len || 1


export class CurvePaint extends ClipPaint {
  static kind   = 'curve'
  static editor = 'ClipEditor'

  static view(clip) {return {points: clip.points}}

  static body(ctx, {lane, rect, hue, bipolar, buf}) {
    paintCurve(ctx, lane, rect, lane.samples(buf), hue, bipolar)
  }

  static overlay(ctx, {lane, hue, picked}) {
    paintBends(ctx, lane, hue)
    paintPoints(ctx, lane, hue, picked)
    paintHandles(ctx, lane, hue)
  }

  static async read(uri) {
    const json = await registry.json(uri)

    return json?.points?.length
      ? {points: json.points, bars: 0 < json.bars ? json.bars : 1} : null
  }
}


// Notes as bars across the clip, pitch up the row.  Nothing to grab: a note is
// aimed at in the editor, where there is room for one.
//
// An OVERLAY, because a note is at its own t.  It was a body, so a repeating
// clip drew its notes in the first repetition and nothing in the rest -- the
// same mistake the sample block made in the other direction (Joseph,
// 2026-09-20).
export class NotePaint extends ClipPaint {
  static kind   = 'note'
  static editor = 'PianoRollEditor'

  // A note's `t` is in BEATS, and the axis it is drawn on is 0..1 of the
  // content -- so what turns one into the other is how many beats the content
  // is, which is its bars times the song's.  It was `clip.len`, which is bars:
  // the same clip drew its notes right on the pointer, where a freshly read
  // pattern still carried its length in beats, and four times too wide once it
  // had landed.
  static view(clip, {beats = 4} = {}) {
    return {notes: clip.notes, beats: barsOf(clip) * beats}
  }

  static overlay(ctx, {lane, rect, hue}) {
    paintNotes(ctx, lane, rect, hue, lane.beats)
  }

  // A `.mid`, through the same parser the roll's own import uses: every track
  // flattened into one pattern, since a clip has nowhere to ask which (see
  // engine/mediaDrop.midiPattern)
  static async read(uri) {
    const pat = await midiPattern(uri)

    return pat?.notes?.length ? {notes: pat.notes, len: pat.len} : null
  }
}


// Steps as bars, tall by velocity -- what a drum lane looks like at a glance.
// An overlay for the same reason a note is: a step is at its own t.
export class SeqPaint extends ClipPaint {
  static kind   = 'seq'
  static editor = 'BeatSeqEditor'

  static view(clip) {return {seq: clip.seq}}

  static overlay(ctx, {lane, rect, hue}) {paintSteps(ctx, lane, rect, hue)}

  static async read(uri) {
    const json = await registry.json(uri)

    return 0 < json?.steps ? {seq: json} : null
  }
}


// The waveform of the audio this clip plays
export class SamplePaint extends ClipPaint {
  static kind   = 'sample'
  static editor = 'SampleClipEditor'

  // THE AUDIO ITSELF, where this clip is in the config: the envelope of the
  // very arrays that went to the DSP, edits and values and all (see
  // MediaResolve.sentPeaks).  So the block shows what is played rather than a
  // likeness of it -- and an empty block means the audio never got there, which
  // is worth being able to see.
  //
  // The library's own picture of the file is the fallback, which is what a clip
  // still on the POINTER has: it is not in the config, so nothing has fetched
  // for it, and what it will play when it lands is that file (see clipArt).
  static view(clip, {key} = {}) {
    return {peaks: sentPeaks(key) ?? clipArt(clip.src)?.peaks ?? null}
  }

  // A BODY, since a waveform repeats per pixel inside the fold exactly as a
  // curve does -- which is the question every kind has to answer and this file
  // exists to hold the answers to
  static body(ctx, {lane, rect, hue, buf}) {paintWave(ctx, lane, rect, hue, buf)}

  // Nothing is read at all: the uri IS the payload, and the audio arrives later,
  // written onto the worker's copy by the fetch (see audio/Lanes.mediaBags).
  //
  // Through `relinkFields` for the same reason a Sampler opens a file through
  // it: `src` on its own leaves the last file's edit list playing over the new
  // file's samples (see engine/relink.js).
  static async read(uri) {
    return {...relinkFields('sample', uri), rate: 1, gain: 1, loop: false}
  }


  // ...and how long it is: the FILE's own length at the project tempo, so
  // dropping a two-bar break makes a two-bar clip (Joseph, 2026-09-20).
  //
  // That is what makes a sample clip's CONTENT the file.  Everything else here
  // is measured against the content -- the waveform fills one repetition, the
  // repeat lines mark real repeats of it, and the play region names a window
  // into it -- so with the content a bar long whatever the file, all three were
  // measuring against something the file has nothing to do with: a selection
  // half-way into a short sample landed past its end and played silence.
  //
  // From the library's own preview, which carries the duration and is cached
  // (see engine/mediaPreview.audioPreview).  NOT rounded to a musical length: a
  // one-shot is as long as it is, and a loop recorded in time already lands on
  // one.
  static async barsOf(uri, load, {beats = 4, bpm = 120} = {}) {
    const art = await preview(uri).catch(() => null)
    const sec = 0 < art?.sec ? art.sec : 0

    return sec ? sec * (bpm / 60) / beats : 1
  }
}


// A kind with no painter here.  It draws NOTHING rather than guessing: the
// block's frame, its name strip and its repeat boundaries are the view's and go
// down either way, so an unknown clip is still a visible, selectable, movable
// block -- just an empty one.  The same bargain `clipKinds.UnknownClip` makes.
export class BlankPaint extends ClipPaint {}


const PAINT = {
  curve:  CurvePaint,
  note:   NotePaint,
  seq:    SeqPaint,
  sample: SamplePaint,
}

export const CURVE = CurvePaint
export const BLANK = BlankPaint

// How to draw a clip of this kind.  No kind at all is a curve, which is what
// every clip written before kinds existed is.
export const paintOf = kind =>
  kind == undefined ? CurvePaint : PAINT[kind] ?? BlankPaint


// The painter for a LIBRARY kind, or null -- which is what a lane asks when a
// file is dropped on it.  The engine's half says which media each kind is, so
// that mapping is written once (see engine/clipKinds.ClipKind.media).
export const paintForMedia = media => {
  const k = Object.values(KINDS).find(k => k.media == media)
  return k ? paintOf(k.kind) : null
}
