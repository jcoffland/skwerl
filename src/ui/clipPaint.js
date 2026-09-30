import {shallowReactive} from 'vue'
import {paintCurve, paintBends, paintPoints, paintHandles, paintNotes,
  paintSteps, paintStepLines, paintWave} from './curvePaint.js'
import {KINDS}       from '../engine/clipKinds.js'
import registry      from '../engine/MediaRegistry.js'
import preview       from '../engine/mediaPreview.js'
import {sentPeaks, sentSamples} from '../engine/MediaResolve.js'
import {sampOf, playOf, spbOf, sampFile} from '../engine/sampDoc.js'
import {regionsOf}   from '../engine/SampleSource.js'
import {fadeGain}    from '../algo/waveParams.js'
import {sampleFields} from './sampleBag.js'
import {barsOf, offOf, spanOf} from '../engine/clips.js'
import {Lane, sampleBuf} from './curveLane.js'
import {docPoints}   from '../engine/frameDoc.js'
import {midiPattern} from '../engine/mediaDrop.js'
import {SEQ_MODES, seqsOf} from '../engine/seqData.js'
import T             from './laneTheme.js'

// How a clip is DRAWN on a lane, and which editor opens it.  One class per
// kind, keyed by the same name `engine/clipKinds.js` uses.
//
// Two files and not one, because they belong to different sides.  What a clip
// HOLDS and what it is WORTH is the engine's -- the worker imports it to play a
// lane, and a canvas painter has no business in that bundle.  What it LOOKS
// like is the UI's and needs the whole of curvePaint.  The kind NAME is the
// join, and `test/lanescomp.js` checks it from both ends.
//
// Each answers these questions:
//
//   view     the fields it draws FROM, read off a clip
//   body     draw one pass of the clip's content into its rect
//   overlay  ...and whatever of it can be grabbed, drawn once per REPETITION
//   editor   the panel component that opens when the block is opened
//   edit     what the lane edits in place, if anything: 'points' or 'steps'
//   modes    which values its body can show and edit, cycled by its badge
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

  // What a gesture on the block's body edits on the lane itself.  Null opens
  // the editor instead, which is all a note or a sample offers there (see
  // LaneView.onDblClick).
  static edit = null

  // The values the body can show and edit, as [{key, label, default}], and
  // the clip's `mode` names the one on show -- a VIEW setting, never an undo
  // step (see LanesEditor.onMode).  Two or more put a badge on the header that
  // cycles them.  A note clip's velocity and pressure go here when it has them.
  static modes = null

  static modeOf(clip) {
    return this.modes?.find(m => m.key == clip?.mode) ?? this.modes?.[0] ?? null
  }

  // The fields `body`, `overlay` and `handles` read, as a flat bag.  `ctx` is
  // what the clip cannot say for itself: `beats` is how many beats a bar is,
  // which is the song's and not the clip's.
  static view(clip, ctx) {return {}}

  // What the clip HOLDS, in two halves by how it repeats: `body` is drawn once
  // across the clip and folds its own repeats per pixel, `overlay` is drawn at
  // its own t and so once per repetition (see LaneView).
  static body(ctx, {rect}) {
    ctx.fillStyle = T.clipBody
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
  }

  static overlay(ctx, view) {}

  // ...and what can be GRABBED in it, drawn only where it can be: the panel's
  // own clips, not the face and not the clip on the pointer.  Split from `overlay` because the two were one method --
  // content for a note clip, handles for a curve -- so the face could draw a
  // note clip's notes only by drawing a curve's breakpoints with them (Joseph,
  // 2026-09-23).
  static handles(ctx, view) {}


  // How long a loaded file is, IN BARS.  Usually the payload says -- a curve
  // carries its length, a MIDI pattern its loop -- so this hands the question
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
  //
  // `song` is what `barsOf` is handed, for a payload whose length depends on
  // the bar: a MIDI file's loop is a whole number of them.
  static async read(uri, song) {return null}

  // ...and the other way: which entry of the library's writers a clip of this
  // kind is SAVED by, handed the clip as its data (see engine/mediaSave.SAVABLE).
  // Null where there is none yet.  The Lanes clip menu sent every clip out as a
  // curve, so a sample was written as an empty `.skwerl-curve` (Joseph,
  // 2026-09-23); a kind with no writer is now refused rather than written as
  // something it is not.
  static save = null

  // ...and what that writer is handed: the clip, unless the kind's file is
  // something made FROM the clip
  static saveData(clip) {return clip}
}


// How long a clip's CONTENT is, in bars -- the same rule the lane specs place a
// block by (see LanesEditor.laneSpecs).  `bars` is the content and `len` is how
// much lane it covers; they are equal until a clip is trimmed or repeated.

export class CurvePaint extends ClipPaint {
  static kind   = 'curve'
  static editor = 'ClipEditor'
  static save   = 'Curve'
  static edit   = 'points'

  static view(clip) {return {points: clip.points}}

  static body(ctx, args) {
    ClipPaint.body(ctx, args)
    const {lane, rect, hue, bipolar, buf} = args
    const top = new Float64Array(buf.length), bot = new Float64Array(buf.length)

    lane.envelope(top, bot)
    paintCurve(ctx, lane, rect, lane.samples(buf), hue, bipolar, top, bot)
  }

  static handles(ctx, {lane, hue, picked}) {
    paintBends(ctx, lane, hue)
    paintPoints(ctx, lane, hue, picked)
    paintHandles(ctx, lane, hue)
  }

  static async read(uri) {
    const json = await registry.json(uri)

    // The polyline, or the one its DOCUMENT derives where the file carries only
    // that -- a curve authored as an expression is still a curve to put on a
    // lane (see engine/mediaSave.SAVABLE.Curve)
    const points = json?.points?.length ? json.points
      : json?.frames?.length ? docPoints(json) : null

    return points ? {points, bars: 0 < json.bars ? json.bars : 1} : null
  }
}


// Notes as bars across the clip, pitch up the row.  Nothing to grab: a note is
// aimed at in the editor, where there is room for one.
//
// An OVERLAY, because a note is at its own t.  It was a body, so a repeating
// clip drew its notes in the first repetition and nothing in the rest -- the
// same mistake the sample block made in the other direction (Joseph,
// 2026-09-20).  The body is only the ground they sit on.
export class NotePaint extends ClipPaint {
  static kind   = 'note'
  static editor = 'PianoRollEditor'

  // A note's `t` is in BEATS, and the axis it is drawn on is 0..1 of the
  // LOOP -- so the notes are moved to where the loop starts, and what turns
  // one into the other is how many beats the loop is (see clipKinds.NoteClip).
  // It was `clip.len`, which is bars: the same clip drew its notes right on the
  // pointer, where a freshly read pattern still carried its length in beats,
  // and four times too wide once it had landed.
  static view(clip, {beats = 4} = {}) {
    const {from, len} = KINDS.note.loop(clip, beats)

    return {notes: from ? clip.notes.map(n => ({...n, t: n.t - from}))
      : clip.notes, beats: len}
  }

  static overlay(ctx, {lane, rect, hue}) {
    paintNotes(ctx, lane, rect, hue, lane.beats)
  }

  // A `.mid`, through the same parser the roll's own import uses: every track
  // flattened into one pattern, since a clip has nowhere to ask which, and a
  // loop over all of it in the song's bars (see engine/mediaDrop.midiPattern)
  //
  // How long one time round is, is then the loop it came with (see
  // clipKinds.NoteClip.barsOf).  Never a `len`, which in a pattern was BEATS,
  // and spread onto a clip it became the clip's length in BARS -- a two-bar
  // file went down eight bars long, playing four times over (Joseph,
  // 2026-09-23).
  static async read(uri, {beats = 4} = {}) {
    const pat = await midiPattern(uri, beats)

    return pat.notes.length ? pat : null
  }
}


// Steps as bars, tall by velocity -- what a drum lane looks like at a glance.
// An overlay for the same reason a note is: a step is at its own t.
//
// Edited on the lane, a step at a time, in whichever of its modes it shows.
export class SeqPaint extends ClipPaint {
  static kind   = 'seq'
  static editor = 'BeatSeqEditor'
  static save   = 'BeatSeq'       // a `.skwerl-seq` of the one sequence
  static edit   = 'steps'
  static modes  = SEQ_MODES

  static saveData(clip) {return {patterns: [clip.seq]}}

  static view(clip) {return {seq: clip.seq}}

  static overlay(ctx, {lane, rect, hue}) {paintSteps(ctx, lane, rect, hue)}

  static handles(ctx, {lane, rect}) {paintStepLines(ctx, lane, rect)}

  // A `.skwerl-seq` is a LIST of sequences, a Beat Seq's banks, and a clip
  // holds one: the first, with the step size an older file kept for all of
  // them (see engine/seqData.seqsOf).  A bare one still reads.
  static async read(uri) {
    const [seq] = seqsOf(await registry.json(uri))
    return seq ? {seq} : null
  }
}


// The waveform of the audio this clip plays
// The envelope of the DOCUMENT, out of the envelope of the file it reads.
//
// What went to the DSP is the file as it is -- nothing is rendered any more --
// so the file's picture is a picture of the wrong thing the moment a clip is
// chopped, faded, turned down or reversed.  This walks the block's own
// timeline instead: for each column, which region covers it, where that region
// reads, and what it is multiplied by there.  A stretch of document no region
// covers comes out flat, which is the silence it plays (Joseph, 2026-09-22).
//
// Over the PLAY REGION, since that is what the clip's content IS (see
// engine/SampleSource.js, which reads exactly this way).
//
// The file's own envelope is handed straight back where the clip says nothing
// a file does not: a clip nobody has edited costs nothing here.
// An ENVELOPE as something `regionsOf` can measure a region against.  It asks a
// window two things -- how many channels, and the peak over a run -- and an
// envelope answers both: it is the same question at a coarser resolution, which
// is all a normalize needs to be drawn right (see SampleSource.level).
const peakWin = (file, full) => ({
  chans: 1,

  peak(ch, from, n) {
    const cols = file.length >> 1
    const a    = Math.max(0, Math.min(cols - 1, Math.floor(from / full * cols)))
    const b    = Math.max(a, Math.min(cols - 1,
      Math.ceil((from + n) / full * cols) - 1))
    let top = 0

    for (let i = a; i <= b; i++)
      top = Math.max(top, Math.abs(file[i * 2]), Math.abs(file[i * 2 + 1]))

    return top
  },
})


const clampCol = (j, cols) => Math.max(0, Math.min(cols - 1, j))


// A clip's AUDIO as it plays, for a picture too fine for the envelope: the
// samples themselves, over 0..1 of one time round -- the axis the envelope is
// drawn on (see docPeaks, curvePaint.paintWave).  The document is laid over
// the file at the audio's own rate, exactly as the player lays it (see
// SampleSource.regionsOf), so a sample is drawn where it sounds.  Mono, as the
// envelope is.  Zoomed in, the envelope's columns were blocks however fine
// they were made (Joseph, 2026-09-30).
//
// `cols` is how many columns the file's envelope has, which says how finely it
// resolves the audio: `grain` is that in the document's frames -- not the
// picture's columns, which spread a file's column over several where a clip
// plays a stretch of it, and drew each as a block (Joseph, 2026-09-30).
export class DocAudio {
  constructor(clip, chans, rate, spb = 1, cols = 0) {
    const len = chans[0].length

    this.chans = chans
    this.len   = len
    this.cur   = 0                    // the last region a read started from

    if (!clip?.regions?.length) {
      this.rs    = null               // the file, as it is
      this.from  = 0
      this.over  = len
      this.grain = 0 < cols ? len / cols : Infinity
      return
    }

    const doc = sampOf(clip, {secs: len / rate, rate, spb})
    this.rs   = regionsOf(doc, rate, winOf(chans)).sort((a, b) => a.d0 - b.d0)
    this.from = playOf(doc).from * rate
    this.over = Math.max(1, barsOf(clip) * (0 < spb ? spb : 1) * rate)

    // The furthest any region up to each ends, so a read can tell how far back
    // a region under it can be
    let end = -Infinity
    this.ends = this.rs.map(r => end = Math.max(end, r.d1))

    // ...and a file column at the slowest a region reads the file, or one of
    // the picture's where that is coarser
    const step  = Math.min(1, ...this.rs.map(r => r.step))
    this.grain  = 0 < cols
      ? Math.max(this.over, len / step) / cols : Infinity
  }


  // Where `u` of one time round is, in the document's frames
  frameAt(u) {return this.from + u * this.over}


  // What plays at document frame `at`: the file read where each region under
  // it reads it, with that region's gain -- 0 where none is.  More than one
  // only where they cross under a fade, and those add, as they do in the
  // player (see SampleSource.fileAt, gain).  Found from the last read, since
  // a picture reads forwards.
  valueAt(at) {
    const rs = this.rs
    if (!rs) return 0 <= at && at < this.len ? this.sample(at) : 0

    let i = rs[this.cur]?.d0 <= at ? this.cur : 0
    while (i + 1 < rs.length && rs[i + 1].d0 <= at) i++
    this.cur = i

    let v = 0
    for (let k = i; 0 <= k && at < this.ends[k]; k--) {
      const r = rs[k]
      if (at < r.d0 || r.d1 <= at) continue

      const into = (at - r.d0) * r.step
      const g    = r.fade
        ? r.level * fadeGain(at - r.d0, r.d1 - r.d0, r.fade) : r.level

      v += this.sample(r.rev ? r.to - 1 - into : r.from + into) * g
    }

    return v
  }


  // The file at frame `f`, mono, between the two frames either side of it
  sample(f) {
    const i = Math.floor(f), k = f - i
    let a = 0, b = 0

    for (const ch of this.chans) {
      a += ch[i] ?? 0
      b += ch[i + 1] ?? 0
    }

    return (a + (b - a) * k) / this.chans.length
  }


  // ...and the extremes of every frame from `u0` to `u1` of one time round,
  // into `out` -- which starts at [0, 0], as an envelope's column does
  range(u0, u1, out) {
    const a = this.frameAt(u0), b = this.frameAt(u1)

    for (let at = Math.floor(a); at < Math.max(b, a + 1); at++) {
      const v = this.valueAt(at)
      if (v < out[0]) out[0] = v
      if (out[1] < v) out[1] = v
    }

    return out
  }
}


// The audio as a window `regionsOf` can measure a normalize against: its
// channels, and the peak over a run of one (see SampleSource.level)
const winOf = chans => ({
  chans: chans.length,

  peak(ch, from, n) {
    const c = chans[ch], end = Math.min(c.length, from + n)
    let top = 0

    for (let i = Math.max(0, Math.floor(from)); i < end; i++)
      top = Math.max(top, Math.abs(c[i]))

    return top
  },
})

export function docPeaks(clip, file, secs, spb = 1) {
  if (!file || !clip?.regions?.length || !(0 < secs)) return file

  // The reader's own units, at a scale of its own: `rate` is 1000 here, so a
  // "frame" is a millisecond and the numbers are small.  It is not a fact about
  // anything -- it only has to be the same on both sides (see regionsOf, which
  // this asks for the same placement the DSP reads).
  const rate = 1000
  const doc  = sampOf(clip, {secs, rate, spb})
  const from = Math.round(playOf(doc).from * rate)
  const rs   = regionsOf(doc, rate, peakWin(file, secs * rate))
  const cols = file.length >> 1
  const out  = new Float32Array(cols * 2)
  const full = secs * rate

  // How much AUDIO one time round covers: the loop's length is bars and this
  // is the one place the picture needs to know what a bar is worth.  The audio
  // inside runs at its own rate, so at one tempo the loop is filled and at
  // another it stops half way and plays silence -- which is what the block on
  // the lane has to show (Joseph, 2026-09-22).
  const over = Math.max(1, Math.round(barsOf(clip) * (0 < spb ? spb : 1) * rate))

  // Where in the FILE audio `at` of region `r` lands, as a share of it --
  // which is the axis the file's own envelope is indexed on
  const fileAt = (r, at) =>
    (r.rev ? r.to - (at - r.d0) * r.step : r.from + (at - r.d0) * r.step) / full

  for (let i = 0; i < cols; i++) {
    // How far through one time round this column is, as audio
    const at = from + (i + 0.5) / cols * over
    const r  = rs.find(x => x.d0 <= at && at < x.d1)
    if (!r) continue

    // The extremes of every column of the file this one covers, not of the
    // one under its middle: covering several, that dropped all but one, and
    // covering a part of one, it repeated it -- blocks (Joseph, 2026-09-30)
    const h  = over / cols / 2
    const f0 = fileAt(r, Math.max(r.d0, at - h))
    const f1 = fileAt(r, Math.min(r.d1, at + h))
    const a  = clampCol(Math.floor(Math.min(f0, f1) * cols), cols)
    const b  = Math.max(a + 1,
      Math.min(cols, Math.ceil(Math.max(f0, f1) * cols)))
    const g  = r.fade
      ? r.level * fadeGain(at - r.d0, r.d1 - r.d0, r.fade) : r.level
    let lo = 0, hi = 0

    for (let j = a; j < b; j++) {
      if (file[j * 2] < lo)     lo = file[j * 2]
      if (hi < file[j * 2 + 1]) hi = file[j * 2 + 1]
    }

    // ...times the region's gain, which is negative for an inverted one and
    // swaps them: drawn as they came, its column had nothing in it
    out[i * 2]     = Math.min(lo * g, hi * g)
    out[i * 2 + 1] = Math.max(lo * g, hi * g)
  }

  return out
}


export class SamplePaint extends ClipPaint {
  static kind   = 'sample'
  static editor = 'SampleClipEditor'
  static save   = 'SampleDoc'   // the document, never the audio -- see Bounce

  // The document as its file: trimmed, and nothing about the clip it sits on
  static saveData(clip) {return sampFile(clip)}

  // THE AUDIO ITSELF, where this clip is in the config: the envelope of the
  // very arrays that went to the DSP, edits and values and all (see
  // MediaResolve.sentPeaks).  So the block shows what is played rather than a
  // likeness of it -- and an empty block means the audio never got there, which
  // is worth being able to see.
  //
  // The library's own picture of the file is the fallback, which is what a clip
  // still on the POINTER has: it is not in the config, so nothing has fetched
  // for it, and what it will play when it lands is that file (see clipArt).
  static view(clip, {key, rate = 48000, beats = 4, bpm = 120} = {}) {
    const art  = clipArt(clip.src)
    const file  = sentPeaks(key) ?? art?.peaks ?? null
    const chans = sentSamples(key)
    const sent  = chans?.[0]?.length ?? 0
    const spb   = spbOf(bpm, beats)

    // How long that file is, from whichever of the two it came from: without
    // it the document cannot be laid over the file, and a clip on the pointer
    // -- which has sent nothing -- drew the raw file, or nothing at all
    const secs = sent ? sent / rate : art?.sec ?? 0

    // ...and the samples themselves, where they were sent, for a lane zoomed
    // in past what the envelope can show
    return {peaks: docPeaks(clip, file, secs, spb),
      audio: sent ? new DocAudio(clip, chans, rate, spb, file?.length >> 1)
        : null}
  }

  // A BODY, since a waveform repeats per pixel inside the fold exactly as a
  // curve does -- which is the question every kind has to answer and this file
  // exists to hold the answers to
  static body(ctx, args) {
    ClipPaint.body(ctx, args)
    paintWave(ctx, args.lane, args.rect, args.hue)
  }

  // What opening the file gives any sample holder: for audio the uri IS the
  // payload and the audio arrives later, written onto the worker's copy by the
  // fetch (see audio/Lanes.mediaBags); for a document, the file it names and
  // the regions it plays of it (see ui/sampleBag.sampleFields).
  static async read(uri) {return sampleFields(uri)}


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
  // NULL where nothing knows the duration yet -- no preview, or one without
  // one.  A guess of "a bar" would be a length the clip then KEEPS, since a
  // content length is authored once and left alone; answering nothing lets the
  // clip be sized the moment its audio actually turns up (see
  // audio/Lanes.settleBags).
  static async barsOf(uri, load, {beats = 4, bpm = 120} = {}) {
    // A document says how long one time round is itself, in bars, and a clip
    // of it covers that once -- at any tempo
    if (0 < load?.play?.bars) return load.play.bars

    const art = await preview(uri).catch(() => null)
    const sec = 0 < art?.sec ? art.sec : 0

    return sec ? KINDS.sample.barsOfAudio(sec * 48000,
      {rate: 48000, bpm, beats}) : null
  }
}


// A kind with no painter here.  It draws NOTHING rather than guessing: the
// block's frame, its name strip and its repeat boundaries are the view's and go
// down either way, so an unknown clip is still a visible, selectable, movable
// block -- just an empty one.  The same bargain `clipKinds.UnknownClip` makes.
export class BlankPaint extends ClipPaint {}


// A clip's CONTENT drawn into `rect`: its kind's painter, the body once and
// what sits at its own t once per repetition, and nothing that can be grabbed.
//
// The one way a clip is drawn anywhere but the lane editor itself -- the Lanes
// face, the clip on the pointer, the library's preview, a Curve's own face --
// so a clip looks the same wherever it is shown.  The library drew every kind
// with drawing of its own, and a curve, a pattern and a sequence each looked
// one way there and another on a lane (Joseph, 2026-09-23).
//
// `spec` is what the view knows: what `clipSpec` makes of a clip, or only a
// kind and its painter's fields where there is no clip -- a Curve's shape.
// `buf` is scratch the caller keeps between draws, and the one used comes back.
export function drawClip(ctx, spec, rect, {hue, bipolar = false, logTime = false,
    buf} = {}) {
  const lane  = new Lane({rect, view: FULL, axis: spec.axis ?? {start: 0, end: 1},
    points: spec.points, notes: spec.notes, seq: spec.seq, peaks: spec.peaks,
    audio: spec.audio, mode: spec.mode, beats: spec.beats, repeat: spec.repeat,
    loop: spec.loop, logTime})
  const paint = paintOf(spec.kind)
  const arg   = {lane, rect, hue, bipolar}

  buf = sampleBuf(rect.w, buf)
  paint.body(ctx, {...arg, buf, beats: spec.beats})

  // Translated rather than re-mapped, the axis being affine in exactly that
  // coordinate (see curveLane.Lane.reps)
  const first = lane.xOf(0)

  for (const k of lane.repeat ? lane.reps(2) : [0]) {
    ctx.save()
    if (k) ctx.translate(lane.xOf(k) - first, 0)
    paint.overlay(ctx, arg)
    ctx.restore()
  }

  return buf
}

// The whole of a clip's axis across its rect, and 0..1 up it: none of these
// views zooms (see LaneView, which has the same window when it does not own
// its view)
const FULL = {t0: 0, t1: 1, v0: 0, v1: 1}


// What a view needs to DRAW one clip, in the clip's own units: which painter,
// what that painter reads, the window its content repeats over, and how far
// along that the clip runs.  WHERE it goes on the view -- its `span` -- is the
// view's own business and is not in here.
//
// One place, so the panel and the face draw a clip the same way.  The face drew
// every lane as Automation drew its curves -- the lane's value, sampled across
// the song -- so a sample or a note clip was a line along the bottom and a gap
// was the held value (Joseph, 2026-09-23).
//
// `key` is how the fetch tracks this clip's bag, which is what lets a sample
// block draw the audio that went to the DSP rather than a likeness of the file
// (see engine/MediaResolve.bagKey).  `rate` is what the file's frames are
// counted in, which is the one thing a painter cannot work out for itself.
export function clipSpec(c, {key, beats = 4, bpm = 120, rate = 48000} = {}) {
  const paint = paintOf(c.kind)
  // How long ONE TIME ROUND of the content is, asked of the kind: a sample's
  // is its document's loop and is not on the clip, a sequence's is its steps
  // at the song's bar (see clips.barsOf)
  const bars  = barsOf(c, beats)
  const o     = offOf(c, beats) / bars   // INTO the content -- see clips.offOf
  // What repeats is the REGION -- a window into the content -- so the axis
  // runs in those units and the view folds into it (see curveLane.Lane.fold).
  // A sequence has none: its steps are its loop.
  const reg   = spanOf(c, beats) / bars

  return {
    // What it HOLDS, which is what draws it and what opens it.  Absent on a
    // curve, as the format has it.
    kind:   c.kind,
    // ...and exactly the fields its painter reads.  ONE answer, shared with
    // the ghost, so a clip looks the same being dragged as it does once dropped
    ...paint.view(c, {beats, key, bpm, rate}),
    name:   c.name,
    // Which value its body shows and edits (see ClipPaint.modes)
    mode:   paint.modeOf(c)?.key,
    bars,
    points: c.points ?? FLAT,
    loop:   {from: o, to: o + reg},
    axis:   {start: o, end: o + c.len / bars},
    // It repeats when the slice it shows CROSSES a boundary, not merely when it
    // is longer than its content: a clip started part-way into one (`off`)
    // reaches the next boundary before it is a whole content long, and drew
    // neither the line nor the points past it until it was (Joseph,
    // 2026-09-19).
    repeat: reg + 1e-9 < c.len / bars,
  }
}

const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]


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
// file is dropped on it.  The engine's half says which media each kind is made
// of, so that mapping is written once (see engine/clipKinds.ClipKind.takes).
export const paintForMedia = media => {
  const k = Object.values(KINDS).find(k => k.takes.includes(media))
  return k ? paintOf(k.kind) : null
}
