// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {sampOf, playOf, extentOf, fxOf, isPlain, lenOf, framesOf, needsFreeze,
  freezeKey} from './sampleDoc.js'
import SampleWindow from '../algo/SampleWindow.js'
import {fadeGain} from '../algo/sampleParams.js'

// What a player READS: a sample document, as a buffer it does not have.
//
// A document names a file and says which stretches of it to play, where each
// one sits and what is done to it (see engine/sampleDoc.js).  This turns that
// into the one question a player asks -- "what is the sample at this position"
// -- so the grain loop, the lane and the transport go on reading exactly as
// they read a window, and nothing downstream knows there is a document.
//
// FRAMES here, seconds there.  The document is in seconds because it outlives
// the file it points at; a reader has a window at a known rate in front of it,
// so it converts once, on build, and the inner loop is integers and multiplies.
//
// The buffer it presents is the PLAY REGION: position 0 is where playing
// starts, `length` is how long it runs, and a position no region covers is
// silence.  That is what makes this a drop-in -- a Sampler's `start`/`end` are
// still fractions of what it plays, and a lane still maps clip time onto a
// length (see docs/Sample_Clips.md).
//
// What it does NOT do is resynthesise.  A stretch by resampling is a step
// through the file and is done here; a vocoder stretch or a pitch shift that
// holds its length is an FFT per frame, which has no business on the audio
// thread -- those regions are rendered once into a store of their own and this
// reads that instead (see needsFreeze; not built yet, so such a region plays
// unaffected).

// A bag with nothing in it to read differently: the window IS the answer, and
// wrapping it would be a per-sample indirection for nothing.  This is what
// every sample is until something edits one.
//
// A loop that starts anywhere but the top counts as something: where it starts
// is the one part of a play region a READER cares about, and a bag carrying one
// with no regions -- which is what a whole file with its loop moved in is --
// went down this path and played from the top (Joseph, 2026-09-23).  How LONG
// the loop is never matters here; that is the caller's, in bars.
const plainBag = bag =>
  !bag?.regions && !bag?.slip && !(0 < bag?.play?.from) && isPlain(bag?.params)


// The source a player reads `bag` through, given the audio that arrived for it.
// The window itself where the document says nothing a window does not.
export function sourceFor(bag, win, rate, frozen = null) {
  if (!win?.length) return null
  if (plainBag(bag)) return win

  return new SampleSource(sampOf(bag, {secs: win.length / rate, rate}),
    win, rate, frozen)
}


// A document's regions in FRAMES, which is what both a reader and a view work
// in.  Everything a read needs, worked out once:
//
//   id       the region's own, carried through so that a view can name one
//            back to the editor.  NOT its place in this list, which is the
//            time order and moves (see sampleDoc's header)
//   d0, d1   where it sits on the document, in doc frames from the document's
//            own zero.  A stretched region covers more of those than the audio
//            it reads
//   from, to what it reads out of the file, with `slip` already in it
//   step     file frames per doc frame, which is the stretch and nothing else
//   level    its gain, its phase, and what `norm` works out to
//   fade     its fades, in frames, or null where it has none
//
// `win` is only wanted for `norm`, which is a question about the AUDIO: a view
// that has no window yet gets the region without it (see level).
export function regionsOf(doc, rate, win = null, frozen = null) {
  const slip = framesOf(doc?.slip ?? 0, rate)

  return (doc?.regions ?? []).map(r => {
    const fx = fxOf(r.fx)
    const d0 = Math.round(r.at * rate)

    // A region that asks for a vocoder is read from its OWN buffer, rendered
    // once and at its final length -- so document time maps onto it one for
    // one and there is nothing left to resynthesise (see engine/freeze.js).
    // Until that render arrives there is none, and the region plays as if it
    // had asked for nothing.
    const fz  = needsFreeze(fx) ? frozen?.[freezeKey(doc, r)] : null
    const own = fz ? new SampleWindow(fz) : null
    const len = fz ? fz.length : Math.round(lenOf(r) * rate)

    return {
      id: r.id, name: r.name ?? '',
      d0, d1: d0 + len,
      from: fz ? 0 : slip + framesOf(r.from, rate),
      to:   fz ? len : slip + framesOf(r.to, rate),
      step: fz ? 1 : (0 < fx.stretch ? 1 / fx.stretch : 1),
      rev:  fx.reverse, fx, win: own,
      level: level(fx, own ?? win, fz ? 0 : slip, rate, fz ? {from: 0,
        to: len / rate} : r),
      fade: 0 < fx.fadeIn.len || 0 < fx.fadeOut.len
        ? {fadeIn:  {len: framesOf(fx.fadeIn.len, rate), curve: fx.fadeIn.curve},
          fadeOut: {len: framesOf(fx.fadeOut.len, rate),
            curve: fx.fadeOut.curve}} : null,
    }
  }).filter(r => r.d0 < r.d1)
}


export default class SampleSource {
  // NO TEMPO.  A document is audio -- where it reads and where each stretch of
  // it sits are seconds -- and how long one time round of the loop is is the
  // only musical number there is.  That one belongs to whoever is playing this,
  // because it is worth a different number of frames at every tempo and the
  // tempo can move while a note is held (see sampleDoc's header, audio/Lanes).
  //
  // So `length` here is how much AUDIO there is to read, not how long the loop
  // is.  A reader asks for a position and gets what is there, or silence past
  // the end of it -- which is exactly what a loop longer than its audio should
  // sound like.
  constructor(doc, win, rate, frozen = null) {
    const play = playOf(doc)
    const ext  = extentOf(doc)

    this.win    = win
    this.doc    = doc
    this.rate   = rate
    this.from   = Math.round(play.from * rate)
    this.length = Math.max(0, Math.round(ext.to * rate) - this.from)
    this.cur    = 0                  // the region the last read landed in

    // In the DOCUMENT's frames, which is where a view has them too; a read is
    // asked in positions from the start of PLAY, so `from` is added going in
    // (see at).  One list, one set of numbers, one place they are worked out.
    this.regions = regionsOf(doc, rate, win, frozen)

    // Whether any two of them meet at all, once: a document of one region --
    // which is what every sample is until it is chopped -- never walks the list
    this.over = this.regions.some((r, i) => i && r.d0 < this.regions[i - 1].d1)
  }


  // Delegated, every one of them: what is resident is a property of the WINDOW,
  // and a document does not change which pages a file has.
  get misses() {return this.win.misses}
  get held()   {return this.win.held}
  get chans()  {return this.win.chans}


  // Where in the file position `pos` reads, and at what level.  Null where no
  // region covers it, which is silence.
  //
  // The search starts at the region the last read landed in.  Playback walks
  // forward and a region is long compared to a block, so that is a hit almost
  // every time; the fallback is a scan of a list that is short by construction.
  at(pos) {
    const rs = this.regions
    if (!rs.length) return null

    const x = pos + this.from       // ...into the document's own frames

    for (let n = 0; n < rs.length; n++) {
      const i = (this.cur + n) % rs.length
      const r = rs[i]

      if (x < r.d0 || r.d1 <= x) continue

      this.cur = i

      return r
    }

    return null
  }


  // The file position a region is at, doc position `pos`.  Reversed, it runs
  // down from the far end -- the same range of the file, the other way round.
  //
  // A frame BEFORE that end, because `to` is where the region stops and the
  // frame there belongs to whatever comes next: read from `to` and the first
  // sample of a reversed region is off the end of the file, which is silence.
  // The document says the same thing in seconds, where there is no such frame
  // to step back over (see sampleDoc.readAt).
  fileAt(r, pos) {
    const into = (pos + this.from - r.d0) * r.step

    return r.rev ? r.to - 1 - into : r.from + into
  }


  // ...and what it is multiplied by there: the region's own level, and its
  // fades, which are measured against the REGION and not against what is being
  // read out of it
  gain(r, pos) {
    return r.fade
      ? r.level * fadeGain(pos + this.from - r.d0, r.d1 - r.d0, r.fade)
      : r.level
  }


  // One channel, interpolated, with this position's effects on it.  Regions may
  // overlap only under a fade, and what a reader does about that is add -- so a
  // crossfade is two fades that meet and needs no case of its own.
  //
  // The region the cursor found is read without touching the list, and the list
  // is walked only where a document HAS an overlap: this runs per output sample
  // per voice, so an array built to iterate would be a garbage collection on
  // the audio thread.
  sample(ch, pos) {
    const hit = this.at(pos)
    if (!hit) return 0

    let out = (hit.win ?? this.win).sample(ch, this.fileAt(hit, pos)) *
      this.gain(hit, pos)
    if (!this.over) return out

    for (const r of this.regions)
      if (r !== hit && r.d0 <= pos + this.from && pos + this.from < r.d1)
        out += (r.win ?? this.win).sample(ch, this.fileAt(r, pos)) *
          this.gain(r, pos)

    return out
  }


  // ...and every channel at once, which is what a grain reads
  sampleAll(pos, buf) {
    const n   = buf.length
    const hit = this.at(pos)

    if (!hit) {
      for (let c = 0; c < n; c++) buf[c] = 0

      return buf
    }

    const g = this.gain(hit, pos)

    ;(hit.win ?? this.win).sampleAll(this.fileAt(hit, pos), buf)
    for (let c = 0; c < n; c++) buf[c] *= g

    if (!this.over) return buf

    for (const r of this.regions) {
      if (r === hit || pos + this.from < r.d0 ||
        r.d1 <= pos + this.from) continue

      const g2 = this.gain(r, pos)

      ;(r.win ?? this.win).sampleAll(this.fileAt(r, pos), TAP)
      for (let c = 0; c < n; c++) buf[c] += TAP[c] * g2
    }

    return buf
  }


  // ...and out again, a frame at a time, for a save.  What a document PLAYS is
  // what is saved off it, which is why this reads rather than handing back the
  // window's memory (see audio/Sampler.dump).
  read(chans, len, at = 0, into = 0) {
    for (let i = 0; i < len; i++)
      for (let c = 0; c < chans.length; c++)
        chans[c][into + i] = this.sample(c, at + i)

    return len
  }


  // --- residency ---------------------------------------------------------------
  // Asked in DOC positions and answered by the window in FILE positions, region
  // by region.  A stretch of document no region covers is silence, and silence
  // is always here.
  want(from, to, keep = Infinity) {
    for (const r of this.regions) {
      const a = Math.max(from, r.d0 - this.from)
      const b = Math.min(to, r.d1 - this.from)
      if (b <= a) continue

      const x = this.fileAt(r, a), y = this.fileAt(r, b)

      ;(r.win ?? this.win).want(Math.min(x, y), Math.max(x, y), keep)
    }
  }


  resident(i) {
    const r = this.at(i)

    return !r || (r.win ?? this.win).resident(this.fileAt(r, i))
  }


  fits(from, to) {
    for (const r of this.regions) {
      const a = Math.max(from, r.d0 - this.from)
      const b = Math.min(to, r.d1 - this.from)
      if (b <= a) continue

      const x = this.fileAt(r, a), y = this.fileAt(r, b)

      if (!(r.win ?? this.win).fits(Math.min(x, y), Math.max(x, y)))
        return false
    }

    return true
  }


  // The run around `i` a read cannot fall out of: what the window says, brought
  // back into doc positions, and never past the region's own edges -- outside
  // them the answer belongs to another region or to silence.
  span(i) {
    const r = this.at(i)
    if (!r) return {from: i, to: i + 1}

    const f = this.fileAt(r, i)
    const s = (r.win ?? this.win).span(f)
    const a = (s.from - f) / r.step, b = (s.to - f) / r.step

    const d0 = r.d0 - this.from, d1 = r.d1 - this.from

    return r.rev
      ? {from: Math.max(d0, i - b), to: Math.min(d1, i - a)}
      : {from: Math.max(d0, i + a), to: Math.min(d1, i + b)}
  }
}


// One read's worth of channels, reused: `sampleAll` is called per output sample
// and a buffer per call would be a garbage collection in the audio thread.
const TAP = new Float32Array(_CHS_)


// What a region is multiplied by: its gain, its phase, and the gain that brings
// its peak to the level `norm` asks for.
//
// The peak comes from the window rather than from the document, because it is a
// property of the AUDIO and the audio under a region is the one thing about a
// document that changes (see sampleDoc.FX).  A window that is not all here
// answers what it can see, which is the honest answer and not a scan of twelve
// hours.
function level(fx, win, slip, rate, r) {
  let g = Math.pow(10, fx.gain / 20) * (fx.invert ? -1 : 1)

  // Nothing to measure is nothing to normalize BY: a caller with no window --
  // a view drawing a block before the fetch lands -- gets the region without
  // it rather than a crash.  The comment above said so for a while before the
  // code did (Joseph, 2026-09-22).
  if (fx.norm == null || !win) return g

  const from = slip + framesOf(r.from, rate)
  const n    = Math.max(1, framesOf(r.to - r.from, rate))
  let peak   = 0

  for (let ch = 0; ch < win.chans; ch++)
    peak = Math.max(peak, Math.abs(win.peak(ch, from, n)))

  return peak ? g * Math.pow(10, fx.norm / 20) / peak : g
}
