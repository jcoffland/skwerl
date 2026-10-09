import WaveFile from './WaveFile.js'
import RealFFT  from './RealFFT.js'
import {isPowerOfTwo, bytesToBase64, base64ToBytes} from './util.js'

// Wavetable model shared by the audio component, the UI views and the media
// server: a stack of single-cycle frames plus a pyramid of band-limited
// copies, so a frame can be read at any pitch without aliasing.  This follows
// Bristow-Johnson, "Wavetable Synthesis 101, A Fundamental Perspective" (AES
// 101, 1996): multiple band-limited tables, crossfaded between neighbours.
//
// Level k holds `size >> k` samples per frame, band limited by FFT harmonic
// truncation to a QUARTER of that -- half of the level's own Nyquist.  That
// 2x oversampling is what RBJ means by keeping "the index of the highest
// nonzero harmonic much less than K/2": a critically sampled table cannot be
// read by any cheap interpolator without audible error.  read() pairs it with
// Niemitalo's 4-point 3rd-order interpolator optimized for 2x-oversampled
// input ("Polynomial Interpolators for High-Quality Resampling of Oversampled
// Audio"), ~66 dB SNR at Catmull-Rom's operation count.
//
// Level selection is therefore just `log2(size * dt)`: its floor is always
// alias free, so the fractional crossfade between neighbouring levels never
// blends in a level that aliases.  Delivered bandwidth runs from half to all
// of Nyquist across each octave.
//
// Standard on-disk form is Serum's: mono 32-bit float WAV, frames
// concatenated, frame size declared in a `clm ` chunk.

const TAU       = Math.PI * 2
export const SIZE = 2048   // default frame size
const MIN_LEVEL = 4      // shortest level (holds the fundamental alone)
const SIZES     = [2048, 4096, 1024, 512, 256, 128, 64]  // frame size guesses

let defTable = null      // lazily built default table, shared by all instances


// Frames as base64 Int16, the form config.data persists
function encodeFrames(data) {
  const q = new Int16Array(data.length)

  for (let i = 0; i < q.length; i++) {
    const v = data[i]
    q[i] = Math.round(32767 * (v < -1 ? -1 : (1 < v ? 1 : v)))
  }

  return bytesToBase64(new Uint8Array(q.buffer))
}


// Niemitalo's optimal-2x coefficients.  His grouping pairs the taps first --
// e1/d1/e2/d2 -- which costs 8 multiplies instead of 16 and is used both to
// interpolate directly and to build a Farrow bank.
const A =  0.45868970870461956, B = 0.04131401926395584
const C =  0.48068024766578432, D = 0.17577925564495955
const E = -0.246185007019907091, F = 0.24614027139700284
const G = -0.36030925263849456, H = 0.10174985775982505


// Niemitalo's 4-point 3rd-order optimal-2x polynomial, given the four taps and
// z = frac - 0.5.  Same arithmetic as the bank builder below, kept in registers
// -- this one runs per sample, where a scratch array would cost more than the
// duplication saves.
function poly4(ym, y0, y1, y2, z) {
  const e1 = y1 + y0
  const d1 = y1 - y0
  const e2 = y2 + ym
  const d2 = y2 - ym

  const c0 = e1 * A + e2 * B
  const c1 = d1 * C + d2 * D
  const c2 = e1 * E + e2 * F
  const c3 = d1 * G + d2 * H

  return ((c3 * z + c2) * z + c1) * z + c0
}


// Read a Farrow bank: the polynomial coefficients for every table position,
// interleaved c0..c3, so a read is four contiguous loads and a Horner in z
// rather than four masked loads and the whole interpolator.  `ph` may run to
// just under 2 -- the position is masked and scaling by a power-of-two length
// is exact, so an unwrapped phase lands where its wrapped self would.
export function sampleFarrow(c, L, ph) {
  const p = ph * L
  const j = p | 0
  const z = p - j - 0.5
  const o = (j & (L - 1)) * 4

  return ((c[o + 3] * z + c[o + 2]) * z + c[o + 1]) * z + c[o]
}


// Crossfade weight between level `lvl|0` and the next.  Level k is alias free
// well past its own octave -- the pyramid carries half of each level's Nyquist
// -- so the lower half-octave reads level k alone and only the upper half pays
// for two reads.  Still continuous: the weight hits 0 at the half-octave, which
// is what a pure level k read means, and 1 as the next level takes over.
export const levelFade = lvl => 2 * (lvl - (lvl | 0)) - 1


// The pyramid's shape: level k holds `size >> k` samples per frame, down to the
// level that carries the fundamental alone.
function levelsFor(count, size) {
  const levels = []
  for (let L = size; MIN_LEVEL <= L; L >>= 1)
    levels.push(new Float32Array(count * L))
  return levels
}


// Scratch for a build, per frame size: the forward spectrum, and a truncated one
// per level.  Module-level rather than per instance because a build is
// synchronous and single-threaded, and because rebuilding ONE frame has to
// allocate nothing -- that happens per mouse move (see bandLimit).
let scratch = null

function scratchOf(size) {
  if (scratch?.size != size)
    scratch = {size, fwd: RealFFT.of(size),
      re:  new Float64Array(size), im: new Float64Array(size),
      lre: levelsFor(1, size).map(l => new Float64Array(l.length)),
      lim: levelsFor(1, size).map(l => new Float64Array(l.length))}

  return scratch
}


// One cycle band limited into a pyramid: `into[k]` takes `size >> k` samples at
// frame `at`.  Truncating harmonics is a brick wall, which no affordable
// time-domain filter gives us, and it is exactly RBJ's Eq. (11) mapping between
// additive and wavetable data.
//
// A frame at a time because that is the granularity an EDIT has: rebuilding
// every frame of a 256-frame table is 256 forward transforms and ten times that
// many inverses, which is why a whole pyramid rides a commit and this rides the
// drag (see frameLevels and engine/MediaResolve.previewFrame).
function bandLimit(cycle, size, into, at = 0) {
  const {fwd, re, im, lre, lim} = scratchOf(size)

  re.set(cycle)
  im.fill(0)
  fwd.transform(re, im)

  for (let k = 0; k < into.length; k++) {
    const L  = size >> k
    const H  = Math.max(1, L >> 2)      // content: half of this Nyquist
    const sr = lre[k]
    const si = lim[k]
    const g  = L / size                 // fold the inverse scale in here

    sr.fill(0)
    si.fill(0)
    sr[0] = re[0] * g

    // Hermitian pairs, so the inverse comes out real
    for (let h = 1; h <= H; h++) {
      sr[h]     =  re[h] * g
      si[h]     =  im[h] * g
      sr[L - h] =  re[h] * g
      si[L - h] = -im[h] * g
    }

    RealFFT.of(L).transform(sr, si, true)

    const out = into[k]
    const off = at * L
    for (let i = 0; i < L; i++) out[off + i] = sr[i] / L
  }
}


// Linear resample of one cycle (periodic, so it wraps)
function resampleFrame(src, dst) {
  const r = src.length / dst.length
  for (let i = 0; i < dst.length; i++) {
    const p  = i * r
    const j  = p | 0
    const f  = p - j
    dst[i] = src[j] + (src[(j + 1) % src.length] - src[j]) * f
  }
}


export default class WaveTable {
  // `data` holds `count` frames of `size` samples, concatenated.  Pass
  // `levels` to adopt a pyramid built elsewhere instead of building one.
  constructor(data, size = SIZE, levels = null) {
    if (!isPowerOfTwo(size))
      throw new Error(`Frame size ${size} is not a power of 2`)

    this.size  = size
    this.count = Math.max(1, Math.floor(data.length / size))
    this.data  = data.length == this.count * size ? data
      : Float32Array.from(data.subarray(0, this.count * size))

    if (!levels) return this.build()
    this.levels   = levels
    this.maxLevel = levels.length - 1
  }


  // Adopt a pyramid built on another thread.  Building costs tens of
  // milliseconds, which is a dropout if it happens on the audio thread, so the
  // main thread builds and the worker takes the arrays as they are.
  static fromLevels(levels, size) {
    return new WaveTable(levels[0], size, levels)
  }


  // Band-limited pyramid, one forward FFT per frame and one inverse per level
  build() {
    const {size, count} = this

    this.levels   = levelsFor(count, size)
    this.maxLevel = this.levels.length - 1

    for (let f = 0; f < count; f++)
      bandLimit(this.data.subarray(f * size, (f + 1) * size), size,
        this.levels, f)
  }


  // One cycle as a pyramid of its own, which is how an EDITED frame travels to
  // the audio thread: a whole one is far too much to rebuild per mouse move, and
  // this is that over the frame count (see engine/MediaResolve.previewFrame).
  static frameLevels(cycle, size = SIZE) {
    const levels = levelsFor(1, size)
    bandLimit(cycle, size, levels)
    return levels
  }


  // ...and spliced in, in place.  A pyramid is per-frame contiguous, so it is a
  // copy per level and nothing has to be transformed again.
  //
  // Returns false where the levels do not describe this table -- a frame added
  // or deleted, or a document over a table of another size -- rather than
  // writing part of one: the full pyramid is on its way behind any of those (see
  // audio/Wavetable.onEdit).
  setFrame(f, levels) {
    if (f < 0 || this.count <= f || levels?.[0]?.length != this.size)
      return false

    for (let k = 0; k <= this.maxLevel; k++)
      this.levels[k].set(levels[k], f * (this.size >> k))

    return true
  }


  // Highest frame index
  get last() {return this.count - 1}


  // Fractional level for a phase increment (cycles/sample), before any detune
  // ratio.  A unison lane adds log2(ratio) -- exactly cents/1200 -- instead of
  // paying its own log for what differs only by a constant.
  levelBase(dt) {return dt <= 0 ? -Infinity : Math.log2(this.size * dt)}


  // Level k carries `(size >> k) / 4` harmonics, so it is alias free while that
  // is at most `0.5 / dt`; floor() of the unclamped level satisfies it with an
  // octave to spare, which is what lets levelFade() read one level at a time
  // over the lower half.
  clampLevel(l) {return l < 0 ? 0 : (this.maxLevel < l ? this.maxLevel : l)}


  level(dt) {return this.clampLevel(this.levelBase(dt))}


  // One level: four taps, each morphed across the two frames.  `ph` may run to
  // just under 2; see sampleCycle().
  sampleLevel(k, a0, a1, ff, ph) {
    const L = this.size >> k
    const b = this.levels[k]
    const m = L - 1
    const p = ph * L
    const j = p | 0

    const jm = (j - 1) & m
    const j0 = j & m
    const j1 = (j + 1) & m
    const j2 = (j + 2) & m

    const o0 = a0 * L
    const o1 = a1 * L

    return poly4(
      b[o0 + jm] + (b[o1 + jm] - b[o0 + jm]) * ff,
      b[o0 + j0] + (b[o1 + j0] - b[o0 + j0]) * ff,
      b[o0 + j1] + (b[o1 + j1] - b[o0 + j1]) * ff,
      b[o0 + j2] + (b[o1 + j2] - b[o0 + j2]) * ff, p - j - 0.5)
  }


  // Band-limited read.  idx is 0..1; `lvl` comes from level(), and its fraction
  // crossfades to the next level so a sweep doesn't step.  The hot path in the
  // Wavetable component hoists the frame position out of its inner loops and
  // drives sampleLevel() directly; this is for readers with one sample to take.
  read(idx, ph, lvl) {
    const last = this.last
    const fp   = idx * last
    let a0     = fp | 0
    if (last <= a0) a0 = last
    const ff   = fp - a0
    const a1   = a0 < last ? a0 + 1 : a0

    const k = lvl | 0
    const a = this.sampleLevel(k, a0, a1, ff, ph)
    const f = this.maxLevel <= k ? 0 : levelFade(lvl)
    if (f <= 0) return a
    return a + (this.sampleLevel(k + 1, a0, a1, ff, ph) - a) * f
  }


  // --- Persistence (base64 Int16; the project file is JSON text) ----------
  // Assumes a little-endian host, as does every platform we target.

  toBase64() {return encodeFrames(this.data)}


  // Frames alone, for callers that only display or export them and shouldn't
  // pay to build a pyramid
  static decodeBase64(b64) {
    const bytes = base64ToBytes(b64)
    const q     = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
    const data  = new Float32Array(q.length)
    for (let i = 0; i < q.length; i++) data[i] = q[i] / 32767
    return data
  }


  static fromBase64(b64, size = SIZE) {
    return new WaveTable(WaveTable.decodeBase64(b64), size)
  }


  // --- WAV interchange ---------------------------------------------------

  // Frame size from Serum's `clm ` chunk ("<!>2048 ..."), else the largest
  // standard size that divides the sample count evenly.  A declared size is
  // trusted even if it isn't a power of two; fromWav() resamples those.
  static frameSize(len, chunks) {
    const clm = chunks?.['clm ']
    if (clm) {
      const m = String.fromCharCode(...clm).match(/<!>\s*(\d+)/)
      if (m && 0 < +m[1] && +m[1] <= len) return +m[1]
    }

    for (const s of SIZES) if (len % s == 0) return s
    return SIZE
  }


  // Frames of a WAV, resampled if it declares a frame size we can't index
  static framesFromWav(buffer) {
    const wav  = WaveFile.parse(buffer)
    const src  = wav.channels[0]
    const size = WaveTable.frameSize(src.length, wav.chunks)
    if (isPowerOfTwo(size)) return {data: src, size}

    const n    = Math.max(1, Math.floor(src.length / size))
    const data = new Float32Array(n * SIZE)

    for (let f = 0; f < n; f++)
      resampleFrame(src.subarray(f * size, (f + 1) * size),
        data.subarray(f * SIZE, (f + 1) * SIZE))

    return {data, size: SIZE}
  }


  static fromWav(buffer) {
    const {data, size} = WaveTable.framesFromWav(buffer)
    return new WaveTable(data, size)
  }


  // A WAV straight to persistable form, skipping the pyramid the UI has no
  // use for
  static encodeWav(buffer) {
    const {data, size} = WaveTable.framesFromWav(buffer)
    return {table: encodeFrames(data), frameSize: size,
      count: Math.max(1, Math.floor(data.length / size))}
  }


  static framesToWav(data, size, rate = 44100) {
    const clm = `<!>${size} 00000000 wavetable (skwerl)`
    return WaveFile.write([data], rate,
      {'clm ': Uint8Array.from(clm, c => c.charCodeAt(0))})
  }


  toWav(rate = 44100) {
    return WaveTable.framesToWav(this.data, this.size, rate)
  }


  // --- Display previews --------------------------------------------------

  // Reduce raw frames to a rows x cols grid for 3D display.  Box averaging
  // both band-limits and keeps the shape readable.  Frames are never
  // upsampled, so `rows` may come back smaller.  Same shape as
  // decodePreview() returns, so display code takes either.
  static preview(data, size, rows = 64, cols = 128) {
    const count = Math.max(1, Math.floor(data.length / size))
    const nr    = Math.min(rows, count)
    const box   = Math.max(1, size / cols)
    const out   = new Float32Array(nr * cols)

    for (let r = 0; r < nr; r++) {
      const f   = nr < 2 ? 0 : Math.round(r * (count - 1) / (nr - 1))
      const off = f * size

      for (let c = 0; c < cols; c++) {
        const end = Math.min(size, Math.round((c + 1) * box))

        // Sample 0 sits on the seam, and a series truncated to size/2
        // harmonics converges there to the MIDPOINT of whatever jump the cycle
        // has.  Averaged into the first bin, that one sample drags the left
        // edge of the plot toward zero -- the bent tip on a saw or a square.
        // It is the end of the cycle as much as the start, so it is left out
        // of both, unless the bin is that sample alone.
        const start = c || end < 2 ? Math.round(c * box) : 1
        let acc     = 0

        for (let i = start; i < end; i++) acc += data[off + i]
        const v = acc / Math.max(1, end - start)
        out[r * cols + c] = v < -1 ? -1 : (1 < v ? 1 : v)
      }
    }

    return {rows: nr, cols, count, size, data: out}
  }


  // 16-byte header + Int16 grid, the form the media server caches and ships
  static encodePreview(p) {
    const out  = new Uint8Array(16 + p.data.length * 2)
    const view = new DataView(out.buffer)

    out.set([0x53, 0x57, 0x54, 0x50])      // 'SWTP'
    view.setUint16(4, p.rows, true)
    view.setUint16(6, p.cols, true)
    view.setUint32(8, p.count, true)
    view.setUint32(12, p.size, true)

    for (let i = 0; i < p.data.length; i++)
      view.setInt16(16 + i * 2, Math.round(32767 * p.data[i]), true)

    return out
  }


  static decodePreview(buffer) {
    const b    = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)

    if (view.getUint32(0, false) != 0x53575450)
      throw new Error('Not a wavetable preview')

    const rows  = view.getUint16(4, true)
    const cols  = view.getUint16(6, true)
    const count = view.getUint32(8, true)
    const size  = view.getUint32(12, true)
    const data  = new Float32Array(rows * cols)

    for (let i = 0; i < data.length; i++)
      data[i] = view.getInt16(16 + i * 2, true) / 32767

    return {rows, cols, count, size, data}
  }


  // --- Default table -----------------------------------------------------

  static default() {
    if (!defTable) defTable = new WaveTable(defaultFrames(), SIZE)
    return defTable
  }
}


// Where a voice is, as a Wavetable's `wave` state carries it: the bank it plays
// and its index into that bank's table, one number per voice -- the shape every
// per-voice display reads (see engine/VoiceValues).  An index is [0, 1], so a
// bank is 2 wide and an index of 1 is still its own bank's.  Bank -1 is the one
// on show (see audio/Wavetable.update).
export const wavePos  = (bank, index) => 2 * bank + index
export const posBank  = v => Math.floor(v / 2)
export const posIndex = v => v - 2 * Math.floor(v / 2)


// Scratch holding the frame pair blended into one cycle per level, and that
// cycle turned into a Farrow bank.
//
// Two things collapse here.  With unison every lane re-lerps the same two
// frames at its own taps, so blending up front makes a read four loads instead
// of eight plus four lerps.  And the interpolator is linear in those taps and
// cubic in the fraction, so its polynomial coefficients are a property of the
// table position, not of the read -- four fixed 4-tap FIRs over the cycle (the
// Farrow structure, see Julius Smith, PASP).  Precompute them, interleaved
// c0..c3, and a read is four CONTIGUOUS loads and a Horner in z: ~6 flops
// where the direct form takes ~20.  Contiguous matters twice over -- one cache
// line, and one v128 load for the WASM kernel.
//
// Both are linear, so blending before convolving gives the same answer and
// computes each blended sample once.  Levels are built on demand and survive
// until the frame position moves, so a held index costs one pass per level,
// once.  Coefficients land in f32 like the pyramid they came from: measured
// -146 dB against evaluating the interpolator directly, well under its own
// 66 dB.  The pyramid is shared between component instances, so none of this
// can live on the table.
export class WaveMorph {
  constructor() {this.table = null}


  // Bind to a table and the frame position for the coming block.  `into` is
  // the SIMD kernel's bank when there is one, so the levels are built straight
  // into its memory and a block copies nothing.
  //
  // Another table of the same size reuses the scratch, which is what lets voices
  // reading different banks share one of these without allocating per block.
  begin(table, a0, a1, ff, into = null) {
    if (this.table?.size !== table.size || this.into !== into) {
      // Levels sum to 2*size positions, four coefficients each
      const buf  = into || new Float32Array(8 * table.size)
      this.into  = into
      this.tmp   = new Float32Array(table.size)   // blended cycle, reused
      this.bank  = []
      this.ready = new Uint8Array(table.levels.length)

      for (let k = 0, o = 0; k < table.levels.length; k++) {
        const n = (table.size >> k) * 4
        this.bank.push(buf.subarray(o, o + n))
        o += n
      }
    }

    if (this.table !== table) {
      this.table = table
      this.a0    = -1
    }

    if (this.a0 == a0 && this.a1 == a1 && this.ff == ff) return
    Object.assign(this, {a0, a1, ff})
    this.ready.fill(0)
  }


  // The table's samples changed under us, at the same object and the same frame
  // position, which is what an edited frame spliced in comes to: the banks are a
  // function of those samples, so they have to be built again (see
  // WaveTable.setFrame).
  invalidate() {this.ready?.fill(0)}


  // The Farrow bank for one level, read by sampleFarrow()
  level(k) {
    const c = this.bank[k]
    if (this.ready[k]) return c
    this.ready[k] = 1

    const L  = this.table.size >> k
    const b  = this.table.levels[k]
    const t  = this.tmp
    const m  = L - 1
    const ff = this.ff
    const o0 = this.a0 * L
    const o1 = this.a1 * L

    if (ff) for (let i = 0; i < L; i++) {
      const v = b[o0 + i]
      t[i] = v + (b[o1 + i] - v) * ff

    } else for (let i = 0; i < L; i++) t[i] = b[o0 + i]

    for (let j = 0; j < L; j++) {
      const ym = t[(j - 1) & m]
      const y0 = t[j]
      const y1 = t[(j + 1) & m]
      const y2 = t[(j + 2) & m]

      const e1 = y1 + y0
      const d1 = y1 - y0
      const e2 = y2 + ym
      const d2 = y2 - ym
      const o  = j * 4

      c[o]     = e1 * A + e2 * B
      c[o + 1] = d1 * C + d2 * D
      c[o + 2] = e1 * E + e2 * F
      c[o + 3] = d1 * G + d2 * H
    }

    return c
  }
}


// sine / triangle / square / saw as their ideal shapes, at full scale.  A
// frame does not have to arrive band limited: build() keeps size/4 harmonics
// at level 0 and half as many at each level above, so what the reader sees is
// band limited whatever the frame held.  Carrying a band-limited copy only
// cost amplitude -- a truncated series overshoots a jump by 17.9%, and
// normalizing THAT to 1 left the square and the saw 1.4dB down and short of
// the box they are drawn in.  These are the shapes the standard four-frame
// table carries (media/wavetables/standard-four.wt), to within its int16.
export function defaultFrames(size = SIZE) {
  const data = new Float32Array(4 * size)
  const half = size >> 1

  for (let i = 0; i < size; i++) {
    const p = i / size                  // phase, 0..1
    let u = p + 0.25                    // triangle leads the sine by a quarter
    if (1 <= u) u -= 1

    data[i]            = Math.sin(TAU * p)
    data[size + i]     = 1 - 4 * Math.abs(u - 0.5)
    data[2 * size + i] = i < half ? 1 : -1
    data[3 * size + i] = 2 * p - 1
  }

  return data
}
