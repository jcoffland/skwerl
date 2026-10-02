import {shallowReactive} from 'vue'
import {KINDS} from '../../../engine/kinds/index.js'
import preview from '../../../engine/mediaPreview.js'
import {sentPeaks, sentSamples} from '../../../engine/MediaResolve.js'
import {sampOf, playOf, spbOf, sampFile} from '../../../engine/sampleDoc.js'
import {regionsOf} from '../../../engine/SampleSource.js'
import {fadeGain} from '../../../algo/sampleParams.js'
import {sampleFields} from './sampleBag.js'
import {barsOf} from '../../../engine/clips.js'
import {ClipUI}    from '../ClipUI.js'
import T from '../../theme.js'

// What a clip's FILE looks like, answered synchronously.  This is the FALLBACK
// -- a clip in the config is drawn from the audio that reached the DSP (see
// SampleUI.view) -- and what a clip on the pointer has, since nothing has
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
// drawn on (see docPeaks, SampleUI.paintWave).  The document is laid over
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


export class SampleUI extends ClipUI {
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
    ClipUI.body(ctx, args)
    paintWave(ctx, args.lane, args.rect, args.hue)
  }

  // What opening the file gives any sample holder: for audio the uri IS the
  // payload and the audio arrives later, written onto the worker's copy by the
  // fetch (see audio/Lanes.mediaBags); for a document, the file it names and
  // the regions it plays of it (see ui/kinds/sample/sampleBag.sampleFields).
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

// A sample as a block on a lane: its peaks, mirrored about the middle.
//
// From the PEAKS and not the samples: a clip a few hundred pixels wide over a
// file of millions of them would be a million reads a frame, and the peaks are
// what every other waveform in the app is drawn from (see ui/kinds/sample/SampleFace.vue,
// engine/mediaPreview.js).  A clip with none yet -- the fetch has not landed --
// draws nothing, which is the same bargain every other kind makes.
//
// Through the lane's own fold, exactly as a curve is: a clip longer than its
// content REPEATS the file, and one trimmed plays a window into it.  Drawn
// straight across the rect instead, a clip dragged out to five bars showed one
// waveform stretched over all five while the repeat lines said otherwise
// (Joseph, 2026-09-20).
//
// `ts` is the folded position of every column (see Lane.phases), and
// a column covers the stretch between its own position and the next -- so what
// it shows is the extreme over that stretch, not one sample out of the middle
// of it.  A column that spans a repeat boundary wraps, and takes the near side.
// Each column the extremes of EVERYTHING it covers (see Lane.cover),
// so a sample repeated faster than the pixels can follow stays itself, smaller,
// and becomes a solid band once one time round is less than a pixel.
//
// Zoomed in past the envelope -- a pixel covering less than what one of its
// columns resolves (see SampleUI.DocAudio.grain) -- the extremes are of the
// SAMPLES the pixel covers, and past one sample a
// pixel it is a line through them, with a dot on each once they are far enough
// apart to see (Joseph, 2026-09-30).  From `lane.audio`, where the audio was
// sent (see SampleUI.DocAudio); the envelope alone where it was not.
// Short of this many of the envelope's columns a pixel, the frames themselves
// are read: a column taken whole at a pixel's edge reaches past it, and over
// only one or two that reach IS the picture -- spikes a pixel apart.  No more
// than FINE_MAX frames a pixel, though, which is the cost of a long file.
const FINE_COLS = 4
const FINE_MAX  = 1024

export function paintWave(ctx, lane, rect, hue) {
  const pk   = lane.peaks
  const cols = (pk?.length ?? 0) >> 1          // interleaved min/max PAIRS
  const au   = lane.audio
  if (cols < 2 && !au) return

  // How many frames of one time round a pixel covers: the axis is in time
  // rounds (see ui/kinds/index.clipSpec)
  const fpp = au ? Math.abs(lane.uAt(1) - lane.uAt(0)) * au.over : Infinity
  if (fpp < LINE_FPP) return paintSamples(ctx, lane, rect, hue, 1 / fpp)

  const fine = cols < 2 || au && fpp < Math.max(au.grain,
    Math.min(FINE_COLS * au.grain, FINE_MAX))
  const mid  = rect.y + rect.h / 2
  const amp  = rect.h / 2
  let whole  = null
  ctx.fillStyle = T.wave(hue)

  // The extremes over intervals of 0..1 of the content
  const range = ivs => {
    const out = [0, 0]

    for (const [p0, p1] of ivs) {
      const a = Math.min(cols - 1, Math.floor(p0 * cols))
      const b = Math.min(cols, Math.max(a + 1, Math.ceil(p1 * cols)))

      for (let i = a; i < b; i++) {
        if (pk[i * 2] < out[0])     out[0] = pk[i * 2]
        if (out[1] < pk[i * 2 + 1]) out[1] = pk[i * 2 + 1]
      }
    }

    return out
  }

  // ...or of the frames themselves, where a column is wider than a pixel
  const frames = ivs => {
    const out = [0, 0]
    for (const [p0, p1] of ivs) au.range(p0, p1, out)
    return out
  }

  const ext = fine ? frames : range

  for (let px = 0; px < rect.w; px++) {
    const cov = lane.cover(px, px + 1)
    const [lo, hi] = cov ? ext(cov) : whole ??= ext(lane.round())

    const y0 = mid - hi * amp
    const y1 = mid - lo * amp

    ctx.fillRect(rect.x + px, y0, 1, Math.max(0.5, y1 - y0))
  }
}


// The EDITOR's picture of a wave: an envelope from `x0`, `w` px wide, `hi(x)`
// and `lo(x)` its top and bottom at each column -- the whole buffer, or one
// region through its own mapping (see SampleView.drawChannel, drawParts).
// Filled to the centre line `mid` wherever the peaks do not reach it, so a
// one-sided run hangs off zero instead of floating clear of it, as the trace
// does at a sample a pixel; outlined on the peaks themselves, which that clamp
// flattens.  Out along the top and back along the bottom, one shape a band.
export function paintEnvelope(ctx, x0, w, mid, hi, lo, hue) {
  const band = (top, bot) => {
    ctx.beginPath()
    ctx.moveTo(x0 + 0.5, top(0))
    for (let x = 1; x < w; x++) ctx.lineTo(x0 + x + 0.5, top(x))
    for (let x = w - 1; 0 <= x; x--) ctx.lineTo(x0 + x + 0.5, bot(x))
    ctx.closePath()
  }

  ctx.fillStyle   = T.waveFill(hue)
  ctx.strokeStyle = T.wave(hue)
  ctx.lineWidth   = 1

  band(x => Math.min(hi(x), mid), x => Math.max(lo(x), mid))
  ctx.fill()
  band(hi, lo)
  ctx.stroke()
}


// ...zoomed in so far that a frame is `ppf` pixels: a line through what plays
// at every pixel -- and through every frame between two pixels, where up to
// LINE_FPP share one, so it is the line through the samples either way --
// filled to the middle, as the columns are from it, so the one turns into the
// other without a seam.  And a dot on each sample once they are DOT_PX apart.
// Folded as the columns are, so a repeating clip repeats.
//
// From LINE_FPP frames a pixel and not from one: columns a few frames wide are
// already the jagged outline of a line, and read as bars (Joseph, 2026-10-01).
const DOT_PX   = 4
const LINE_FPP = 4

function paintSamples(ctx, lane, rect, hue, ppf) {
  const au   = lane.audio
  const mid  = rect.y + rect.h / 2, amp = rect.h / 2
  const at   = px => au.frameAt(lane.fold(lane.uAt(px)))
  const y    = v => mid - v * amp
  const line = new Path2D

  for (let px = 0; px <= rect.w; px++) {
    // The frames since the last pixel, where there are any: none across a
    // fold back to the start of the time round
    if (px && ppf < 1) {
      const f0 = at(px - 1), f1 = at(px)
      for (let f = Math.ceil(f0); f0 < f1 && f < f1; f++)
        line.lineTo(rect.x + px - 1 + (f - f0) / (f1 - f0), y(au.valueAt(f)))
    }

    const v = au.valueAt(at(px))
    if (px) line.lineTo(rect.x + px, y(v))
    else line.moveTo(rect.x, y(v))
  }

  const fill = new Path2D(line)
  fill.lineTo(rect.x + rect.w, mid)
  fill.lineTo(rect.x, mid)

  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = T.wave(hue)
  ctx.lineWidth   = 1
  ctx.fill(fill)
  ctx.stroke(line)
  if (DOT_PX <= ppf) {
    ctx.fillStyle = T.point(hue)

    // Where a whole frame falls between two pixels: a frame further on, and
    // not a fold back to the start of the time round
    for (let px = 0; px < rect.w; px++) {
      const f0 = at(px), f1 = at(px + 1), f = Math.ceil(f0)
      if (f1 <= f0 || f1 <= f) continue

      ctx.beginPath()
      ctx.arc(rect.x + px + (f - f0) / (f1 - f0), y(au.valueAt(f)), 1.5, 0,
        2 * Math.PI)
      ctx.fill()
    }
  }

  ctx.restore()
}
