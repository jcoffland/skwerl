// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import STFTStretch from './STFTStretch.js'

// A buffer played at a length and a pitch that can be changed while it plays.
//
// The offline stretch renders a whole clip and hands back samples; this reads
// the clip as it goes, so moving a value is heard on the next frame instead of
// after a render.  Same vocoder, driven from the other end: there the synthesis
// hop was varied to make the output longer, here the synthesis hop is fixed --
// the audio callback wants the same number of samples every block whatever is
// being asked for -- and the ANALYSIS hop moves instead.
//
//   hopA = hop / (stretch * pitch)
//
// Reading the analysis frame through a resampler at the pitch factor is what
// shifts the pitch; it also shortens what is read, which is why the pitch is in
// that denominator too.  The read pointer then advances by `hopA * pitch`
// source samples a frame, so the net rate the clip is consumed at is exactly
// 1/stretch however the two are combined.
//
// Nothing here knows about worklets: it is fed blocks and fills blocks, so the
// same object runs on the audio thread and in a test (see test/sampleplayer.js).

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// Samples the end of a clip is taken down over.  Running out is not a reason
// to stop on whatever sample the waveform was on -- that is a step, and a step
// is a click.  The transport's own start and stop are faded on the other side
// (see SampleEditor); this is only the clip reaching its end by itself.
const TAIL = 256


export default class SamplePlayer {
  constructor(size = 2048, overlap = 4) {
    this.size    = size
    this.hop     = size / overlap
    this.overlap = overlap
    this.frame   = new Float32Array(size)

    this.chans   = []
    this.st      = []
    this.rate    = 48000

    this.stretch = 1
    this.pitch   = 0        // semitones
    this.algo    = 'resample'  // ...and how the stretch is done
    this.loop    = true
    this.start   = 0
    this.end     = 0
    this.pos     = 0        // where it is reading, in source samples
    this.avail   = 0        // output already made and not yet handed over
    this.ended   = false
    this.tail    = 0        // ...and what is left of the fade out of it
    this.plainly = true     // read straight through, for this run
  }


  load(chans, rate) {
    this.chans = chans
    this.rate  = rate

    // Kept where the shape has not changed.  A clip is re-sent after every
    // edit, and each of these builds an FFT -- rebuilding them per edit is
    // real work, and a wasm allocation, for nothing.
    if (this.st.length != chans.length)
      this.st = chans.map(() => new STFTStretch(this.size, 'ipl', 'hann'))

    this.setRegion(0, chans[0]?.length ?? 0)
    this.seek(0)
  }


  setRegion(start, end) {
    this.start = Math.max(0, start)
    this.end   = Math.max(this.start, end)
  }


  // Somewhere new to read from, and nothing left over from where it was.
  // Which way it will be read is settled here and held for the whole run.
  seek(at) {
    this.pos   = clamp(at, this.start, this.end)
    this.avail = 0
    this.ended = false
    this.tail  = 0
    this.plainly = this.direct

    for (const st of this.st) {
      st.reset()
      st.ola.output.consume(st.ola.output.fill)
    }

    if (this.plainly) return          // nothing to prime; it is read as it is

    // The overlap-add divides by the window energy that has landed, so the
    // first frames out are a ramp rather than the clip.  Run them here, on the
    // audio that is about to play, and throw them away.
    const was = this.pos

    for (let i = 0; i < this.overlap; i++) this.fill()

    this.pos   = was
    this.avail = 0

    for (const st of this.st) st.ola.output.consume(st.ola.output.fill)
  }


  // Four-point Lagrange, with the ends held rather than wrapped: a read that
  // runs off the region is silence arriving, not the far end coming round
  read(ch, at) {
    const data = this.chans[ch]
    const i    = Math.floor(at)
    const f    = at - i

    if (i < -2 || data.length + 1 < i) return 0

    const s0 = data[i - 1] ?? 0
    const s1 = data[i]     ?? 0
    const s2 = data[i + 1] ?? 0
    const s3 = data[i + 2] ?? 0

    const a = s3 - s2 - s0 + s1
    const b = s0 - s1 - a
    const c = s2 - s0

    return ((a * f + b) * f + c) * f + s1
  }


  // One synthesis frame per channel: `hop` samples of output, however much of
  // the clip that turns out to have taken
  fill() {
    const p    = Math.pow(2, this.pitch / 12)
    const hopA = clamp(this.hop / (this.stretch * p), 1, this.size)
    const at   = this.pos

    for (let ch = 0; ch < this.chans.length; ch++) {
      for (let i = 0; i < this.size; i++)
        this.frame[i] = this.read(ch, at + i * p)

      this.st[ch].start(this.frame, hopA, this.hop)
      while (this.st[ch].next());
    }

    this.pos += hopA * p

    // Round the region, or stop at the end of it
    if (this.end <= this.pos) {
      if (this.loop) {
        const over = this.pos - this.end
        const span = Math.max(1, this.end - this.start)

        this.pos = this.start + over % span

      } else {
        this.ended = true
        this.tail  = TAIL
      }
    }

    this.avail = this.hop
  }


  // At its own length and its own pitch there is nothing for a vocoder to do,
  // and putting one in the way is not free: analysing and resynthesising a
  // signal smears its transients and leaves the phasiness a phase vocoder is
  // known for.  A clip played straight has to sound like the clip -- the same
  // as a Sampler reading it -- so at unity it is read, not rebuilt.
  // Read rather than resynthesised.  Either there is nothing to do, or the
  // asked-for algorithm IS a read at another rate -- which is a step through
  // the clip, and cheaper and cleaner than any vocoder can be.
  get direct() {
    return this.algo == 'resample' || (this.stretch == 1 && !this.pitch)
  }


  // Source samples per output sample.  One is the clip untouched.
  get step() {
    if (this.stretch == 1 && !this.pitch) return 1

    return Math.pow(2, this.pitch / 12) / this.stretch
  }


  // Straight out of the buffer, a sample at a time
  plain(outs, n) {
    const span = Math.max(1, this.end - this.start)
    const step = this.step

    for (let i = 0; i < n; i++) {
      if (this.end <= this.pos) {
        if (!this.loop) {
          this.ended = true
          for (let ch = 0; ch < outs.length; ch++) outs[ch].fill(0, i, n)

          return false
        }

        this.pos = this.start + (this.pos - this.end) % span
      }

      // The last few hundred samples taken down, so it does not stop on a
      // step.  Over the audio that is REALLY there and still advancing: held
      // on one sample and decayed, the clip's own end never plays at all.
      const left = this.end - this.pos
      const g    = !this.loop && left < TAIL * step ? left / (TAIL * step) : 1

      for (let ch = 0; ch < outs.length; ch++)
        outs[ch][i] = g * (this.chans[ch] ? this.read(ch, this.pos) : 0)

      this.pos += step
    }

    return true
  }


  // Fills `n` samples per channel.  Runs the vocoder only as often as it has
  // to, which is once every `hop` samples of output.
  process(outs, n) {
    if (!this.chans.length) {
      for (const out of outs) out.fill(0, 0, n)
      return false
    }

    // One way only, and once per run.  Leaving unity has to switch -- a plain
    // read cannot stretch -- and the vocoder is primed on the audio it is
    // about to play.  Coming BACK to unity does not switch back: a drag over
    // 1x or over no semitones at all crosses the line again and again, and
    // every crossing would be a re-prime, which is a click each way.
    if (this.plainly != this.direct && !this.direct) this.seek(this.pos)

    if (this.plainly) return this.plain(outs, n)

    let done = 0

    while (done < n) {
      if (!this.avail || (this.ended && !this.tail)) {
        if (this.ended) {
          for (const out of outs) out.fill(0, done, n)
          return false
        }

        this.fill()
      }

      const take = Math.min(n - done, this.avail)

      // What is left in the ring once the clip has run out is the end of it,
      // handed over under a ramp rather than cut off wherever it happened to be
      const fade = this.ended ? this.tail : 0

      // Once per channel the player HAS, not once per channel asked for.  A
      // ring read consumes what it hands over, so reading one twice gives the
      // second caller the next samples rather than the same ones -- and drains
      // it at twice the rate the bookkeeping thinks.  A mono clip played into
      // a stereo output did exactly that, on every block.
      for (let ch = 0; ch < this.st.length; ch++) {
        const out = outs[ch] ?? this.spare(take)

        this.st[ch].ola.output.read(out.subarray(ch < outs.length ? done : 0),
          take)

        if (!fade || outs.length <= ch) continue

        for (let i = 0; i < take; i++)
          out[done + i] *= Math.max(0, (fade - i) / TAIL)
      }

      done       += take
      this.avail -= take
      if (fade) this.tail = Math.max(0, this.tail - take)
    }

    return true
  }


  // Somewhere to drain a channel nobody asked for, so its ring cannot fill up
  // and start overwriting what has not been read yet
  spare(n) {
    if (!this._spare || this._spare.length < n)
      this._spare = new Float32Array(n)

    return this._spare
  }


  // Where it is in the clip, and where that is on the stretched timeline the
  // editor draws -- the two differ by exactly the stretch
  get sourcePos() {return this.pos}
  get playPos()   {
    const by = this.algo == 'resample' && this.pitch
      ? this.stretch / Math.pow(2, this.pitch / 12) : this.stretch

    return this.start + (this.pos - this.start) * by
  }
}
