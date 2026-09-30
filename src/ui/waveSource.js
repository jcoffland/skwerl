import {BUCKET, pyramid, pyramidUp, levelFor, columns, sampleColumns}
  from '../algo/peaks.js'
import {SILENCE} from '../algo/PieceList.js'

// What a wave view draws, whichever end is holding it.  Three of them: channel
// data this thread has decoded, the decimated envelope a worker pushes for a
// buffer only it owns (see Sampler.update), and a clip too long to hold at all,
// read back from pages on disk (see PageStore).  All three answer in
// interleaved min/max pairs over a column range, so the view has one drawing
// path and never asks which it was given.

const MIN_SPAN = 64    // the deepest a channel source zooms, in samples


// mm:ss.mmm, dropping the fraction once a tick is a second or more apart
export const clock = (sec, frac = true) => {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60

  return `${m}:${(s < 10 ? '0' : '') + s.toFixed(frac ? 3 : 0)}`
}


// A view window kept inside what there is to see, and no narrower than the
// source can draw
// How far a view may hang over either end of its axis, as a share of itself.
// Without it a marker sitting on zero was half off the canvas, and one on the
// last frame was jammed against whatever is beside the view (Joseph,
// 2026-09-23).  A share and not a pixel count, so it is the same margin at
// every zoom and needs nothing measured.  Only the VIEW overhangs: there is
// still no such thing as a position before zero (see WaveEditor.snapOne).
export const PAD = 1 / 32


// How wide a view may be: no narrower than the source resolves, no wider than
// all of it with the overhang either side
export function clampSpan(span, source, extent = 0) {
  const len = extent || source?.length || 0
  return Math.min(Math.max(span, source.minSpan), len / (1 - 2 * PAD))
}


export function clampView(start, end, source, extent = 0) {
  const len = extent || source?.length || 0
  if (!len) return {start: 0, end: 0}

  const span = clampSpan(end - start, source, extent)
  const over = span * PAD
  start = Math.max(-over, Math.min(start, len - span + over))

  return {start, end: start + span}
}


// Decoded audio: every sample is here, so this is the one that zooms all the
// way in and hands out the samples themselves once there is no envelope left
export class ChannelSource {
  constructor(chans, rate) {
    this.chans    = chans
    this.rate     = rate
    this.channels = chans.length
    this.length   = chans[0]?.length ?? 0
    this.minSpan  = MIN_SPAN
    this.levels   = pyramid(chans, this.length)
  }


  // The samples themselves over a range, for a view zoomed in past one sample
  // a pixel.  `at` is the sample `data` starts at -- always zero here, and not
  // for a source that only has part of the clip in hand (see PagedSource).
  window(ch) {return {data: this.chans[ch], at: 0}}


  peaks(ch, from, to, cols, out) {
    const lvl = levelFor(this.levels, (to - from) / cols)

    if (lvl) columns(lvl, ch, from, to, cols, out)
    else sampleColumns(this.chans[ch], from, to, cols, out)
  }
}


// The worker's decimated peak: one signed extreme per bucket, standing for a
// buffer this thread does not have (see Sampler.update).  Nothing here knows
// how many samples that was, so a BUCKET is the unit -- `length` is the bucket
// count, and a marker arriving as a fraction of the buffer lands on the same
// scale.  There is nothing finer to zoom into, so it does not.
export class EnvelopeSource {
  constructor(data, channels) {
    this.data     = data
    this.channels = channels
    this.length   = Math.floor(data.length / channels)
    this.rate     = 0                 // buckets are not seconds
    this.minSpan  = this.length
  }


  window() {return null}


  peaks(ch, from, to, cols, out) {
    const off = ch * this.length
    const spp = (to - from) / cols

    for (let x = 0; x < cols; x++) {
      const a = Math.max(0, Math.floor(from + x * spp))
      const b = Math.min(this.length,
        Math.max(a + 1, Math.ceil(from + (x + 1) * spp)))
      let min = 0
      let max = 0

      // A bucket holds the extreme of what it covered, sign and all, so the
      // column runs from zero out to it -- which reads as the envelope
      for (let i = a; i < b; i++) {
        const v = this.data[off + i]
        if (v < min) min = v
        if (max < v) max = v
      }

      out[x * 2]     = min
      out[x * 2 + 1] = max
    }
  }
}


// Least recently used, by what the values cost rather than by how many there
// are: pages and peak chunks are wildly different sizes and it is the
// megabytes that have to be bounded.
class LRU {
  constructor(budget) {
    this.budget = budget
    this.bytes  = 0
    this.map    = new Map()
  }


  get(key) {
    const hit = this.map.get(key)
    if (!hit) return null

    this.map.delete(key)          // ...and back in at the fresh end
    this.map.set(key, hit)

    return hit.value
  }


  put(key, value, bytes) {
    this.map.set(key, {value, bytes})
    this.bytes += bytes

    for (const [k, v] of this.map) {
      if (this.bytes <= this.budget) break
      if (k == key) continue

      this.map.delete(k)
      this.bytes -= v.bytes
    }
  }
}


// A clip that is on disk and not in memory.
//
// Every draw answers at once, from the coarsest thing that can: the whole
// envelope of a twelve hour clip is a megabyte or two and stays in memory, so
// there is always SOMETHING correct to draw.  What the zoom actually asks for
// is fetched behind it, and the view is told when it lands -- so zooming in
// shows the shape immediately and sharpens a frame later, rather than showing
// a hole while a read finishes.
//
// What it draws is the clip as EDITED, which is not what is on disk.  The
// document is a list of extents over the pages (see PagedDoc), so a column of
// the view is turned into the stretches of the original it is made of, each
// one read where it really sits and then put under whatever that piece carries
// -- a gain, a phase flip.  A cut through the middle of twelve hours changes
// nothing on disk and the waveform redraws immediately.
export class PagedSource {
  constructor(doc, opts = {}) {
    const store = doc.store

    this.doc      = doc
    this.store    = store
    this.rate     = store.rate
    this.channels = store.channels
    this.bucket   = store.bucket
    this.minSpan  = MIN_SPAN
    this.levels   = []
    this.pages    = new LRU(opts.pageBytes ?? 64 << 20)
    this.chunks   = new LRU(opts.peakBytes ?? 16 << 20)
    this.busy     = new Set()
    this.ready    = opts.onReady ?? (() => {})
  }


  static async open(doc, opts) {
    const src    = new PagedSource(doc, opts)
    const coarse = await doc.store.coarseLevel()

    src.levels = coarse ? pyramidUp(coarse) : []

    return src
  }


  // The clip as it now is, which is the document's business and not the
  // store's: an edit changes this and nothing on disk
  get length() {return this.doc.length}


  // Whatever is in hand, or nothing and a read started.  One read per tile at
  // a time, and the view hears about it once they have all landed.
  want(cache, key, load, size) {
    const hit = cache.get(key)
    if (hit) return hit
    if (this.busy.has(key)) return null

    this.busy.add(key)
    load().then(got => {
      if (got) cache.put(key, got, size(got))
    }).finally(() => {
      this.busy.delete(key)
      if (!this.busy.size) this.ready()
    })

    return null
  }


  page(i) {
    return this.want(this.pages, `p${i}`, () => this.store.page(i),
      got => got.length * got[0].length * 4)
  }


  chunk(i) {
    return this.want(this.chunks, `c${i}`, () => this.store.peakChunk(i),
      got => got.mins.length * got.mins[0].length * 8)
  }


  // The samples themselves, for a view zoomed past one sample a pixel.  Built
  // rather than pointed at: the window may be made of more than one stretch of
  // the original, and each comes with its own gain, flip or direction -- so
  // what goes back is the samples as the clip now reads, in the clip's own
  // numbering, which is what the view draws with.
  window(ch, from, to) {
    const a   = Math.max(0, Math.floor(from))
    const b   = Math.min(this.length, Math.ceil(to) + 1)
    const len = b - a
    if (len <= 0 || (1 << 16) < len) return null

    const data = new Float32Array(len)

    for (const s of this.doc.spans(a, b)) {
      const first = this.store.pageOf(s.at)
      const last  = this.store.pageOf(s.at + s.len - 1)
      const got   = s.src == SILENCE ? [] : this.tiles(i => this.page(i), first,
        last)
      if (!got) return null

      for (let i = 0; i < s.len; i++) {
        // A reversed run reads its base range from the far end
        const at = s.reverse ? s.at + s.len - 1 - i : s.at + i
        const p  = got[this.store.pageOf(at) - first]
        const v  = p ? (p[ch] ?? p[0])[at - this.store.pageAt(
          this.store.pageOf(at))] : 0

        data[s.from - a + i] = (s.invert ? -v : v) * s.gain
      }
    }

    return {data, at: a}
  }


  // Finest first, and whatever answers.  A read that is not in yet falls
  // through to the coarser thing that is, so a draw never waits and never
  // leaves a hole -- it sharpens on the next frame instead (see want).
  peaks(ch, from, to, cols, out) {
    const spp   = (to - from) / cols
    const spans = this.doc.spans(Math.max(0, from), Math.min(this.length, to))
    const top   = this.levels[0]

    if (spp < this.bucket &&
      this.fill(spans, ch, from, to, cols, out, this.pageTier)) return

    if (top && spp < top.spp &&
      this.fill(spans, ch, from, to, cols, out, this.chunkTier)) return

    this.fill(spans, ch, from, to, cols, out,
      this.levelTier(levelFor(this.levels, spp) ?? top))
  }


  // The three things a column can be read out of, behind one interface: which
  // tile a base sample is in, where that tile starts, and the min/max of a
  // base range inside one.  A level held in memory is a single tile that never
  // has to be fetched, which is what makes it the one that always answers.
  get pageTier() {
    const store = this.store

    return {
      of:   at => store.pageOf(at),
      get:  i => this.page(i),
      span: (ch, tile, i, a, b, pair) => {
        const data = tile[ch] ?? tile[0]

        sampleColumns(data, a, b, 1, pair, store.pageAt(i), data.length)
      },
    }
  }


  get chunkTier() {
    const store = this.store

    return {
      of:   at => store.chunkOf(at),
      get:  i => this.chunk(i),
      span: (ch, tile, i, a, b, pair) =>
        columns(tile, ch, a, b, 1, pair, store.chunkAt(i)),
    }
  }


  levelTier(level) {
    return level && {
      of:   () => 0,
      get:  () => level,
      span: (ch, tile, i, a, b, pair) => columns(tile, ch, a, b, 1, pair),
    }
  }


  // The tiles a range covers, or null with reads started for the ones that are
  // missing.  All or nothing: a window drawn half from samples and half from an
  // envelope has a seam down it, and the whole of it is redrawn a moment later
  // anyway.
  tiles(get, first, last) {
    const got = []
    let all   = true

    // Every one asked for, not just up to the first miss: they are wanted
    // together, so they may as well be read together
    for (let i = first; i <= last; i++) {
      const tile = get(i)
      if (!tile) all = false

      got.push(tile)
    }

    return all ? got : null
  }


  // Column by column, span by span: each stretch of the clip is looked up
  // where it really lives, and what it carries is put on before it is merged
  // with whatever else lands in the same column.
  fill(spans, ch, from, to, cols, out, tier) {
    if (!tier) {
      out.fill(0, 0, cols * 2)

      return true
    }

    const held = new Map()

    for (const s of spans) {
      if (s.src == SILENCE) continue

      const got = this.tiles(i => tier.get(i), tier.of(s.at),
        tier.of(s.at + s.len - 1))
      if (!got) return false

      held.set(s, got)
    }

    const spp  = (to - from) / cols
    const pair = this.pair ??= new Float32Array(2)
    const seen = this.seen && this.seen.length >= cols
      ? this.seen.fill(0, 0, cols) : (this.seen = new Uint8Array(cols))

    for (const s of spans) {
      const got = held.get(s)
      const x0  = Math.max(0, Math.floor((s.from - from) / spp))
      const x1  = Math.min(cols - 1, Math.ceil((s.to - from) / spp))

      for (let x = x0; x <= x1; x++) {
        const va = Math.max(s.from, from + x * spp)
        const vb = Math.min(s.to, from + (x + 1) * spp)
        if (vb <= va) continue

        // The clip's own numbering into the original's.  Backwards for a
        // reversed run, which for a min and a max is the same range read the
        // other way -- so only where it sits has to be worked out.
        const a = s.reverse ? s.at + s.len - (vb - s.from) : s.at + (va - s.from)
        const b = s.reverse ? s.at + s.len - (va - s.from) : s.at + (vb - s.from)

        let min = 0
        let max = 0

        if (got) {
          const first = tier.of(s.at)
          const i0 = Math.max(first, tier.of(a))
          const i1 = Math.max(i0, Math.min(tier.of(s.at + s.len - 1),
            tier.of(b - 1)))

          min = 1
          max = -1

          for (let i = i0; i <= i1; i++) {
            tier.span(ch, got[i - first], i, a, b, pair)
            if (pair[0] < min) min = pair[0]
            if (max < pair[1]) max = pair[1]
          }

          if (max < min) min = max = 0
        }

        this.add(out, seen, x, min * s.gain, max * s.gain, s.invert)
      }
    }

    for (let x = 0; x < cols; x++)
      if (!seen[x]) out[x * 2] = out[x * 2 + 1] = 0

    return true
  }


  // A flip turns the envelope upside down, which swaps its ends
  add(out, seen, x, min, max, invert) {
    const lo = invert ? -max : min
    const hi = invert ? -min : max

    if (seen[x]) {
      if (lo < out[x * 2])     out[x * 2]     = lo
      if (out[x * 2 + 1] < hi) out[x * 2 + 1] = hi

    } else {
      out[x * 2]     = lo
      out[x * 2 + 1] = hi
      seen[x]        = 1
    }
  }
}
