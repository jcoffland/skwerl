// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SampleWindow, {chansOf} from '../algo/SampleWindow.js'
import {sourceFor} from '../engine/SampleSource.js'
import {playOf}    from '../engine/sampleDoc.js'
import STFTStretch  from '../algo/STFTStretch.js'
import PSOLA        from '../algo/PSOLA.js'
import VoiceValues  from '../engine/VoiceValues.js'
import RingBuffer   from '../engine/RingBuffer.js'
import {FREQ, GATE} from '../engine/note.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'
import {HEAD, BLOCK, blockLen} from '../engine/sampleBlock.js'
import {bankAt}     from '../algo/util.js'

// `gate` starts playback and `play` says what follows (see PlayHead).  An
// unwired gate falls back to the voice's own, so a sample plays on its note
// without anything patched.  Position is in samples within [start, end).
//
// The audio itself is a SampleWindow, and how much of it is in memory is a
// property of the sample rather than of this class: a short one is held whole
// and costs its own length, a long one is a window over the pages of its cache
// which a worker keeps filled (see algo/SampleWindow.js, SampleServer.js).
// Recording is the same window, written into rather than read, with a flusher
// trailing the record head -- so a take is bounded by the disk and not by what
// a tab can hold.
//
// Playing a window that is not all here is only glitch-free if nothing can read
// outside it, which is what `pin` is for: a region that fits is made resident
// whole and then no grain, jump or reversal can miss, and one that does not is
// streamed with every read clamped into what is resident.

// Seconds of audio requested ahead of a streaming head.  The same depth the
// wave editor's ring holds, and for the same reason: a read that takes its time
// has to be absorbed rather than heard (see PagedFeed).
const LEAD = 1

// The window a take is recorded into: 64 pages of 8192 samples, 11s at 48k and
// 4MB.  It is sized by the flush lag and not by the take -- what has been
// recorded is on disk, and comes back through the same window as any other page
// -- so this is allocated when recording starts rather than held by every
// Sampler against the chance that it might.
//
// Deliberately deeper than the ring it flushes down (see samplePages): a writer
// that stalls fills the ring, and the room past that is what lets the recorder
// carry on and catch up rather than losing the take.
export const TAKE_PAGE  = 8192
export const TAKE_SLOTS = 64

// Missed reads that mean something is wrong rather than a page still on its way
const MISS_WARN = 24000

// The most grains a voice can run at once.  Cheap to raise -- the loop visits
// only the ones that are live, and the state is a small object each -- and what
// it buys is a denser cloud than eight can make.
const MAX_GRAINS = 32

// The spectral reader's frame.  2048 at 48k is a 43ms window on a 512-sample
// hop: long enough to resolve a bass note into its own bin, short enough that a
// transient is smeared rather than lost outright.  Four-fold overlap is what
// the vocoder's phase advance assumes.
const STFT_SIZE = 2048
const STFT_HOPS = 4
const STFT_HOP  = STFT_SIZE / STFT_HOPS


// The grain window, tabulated.  Eight `Math.cos` an output sample was a quarter
// of what the grain modes cost; a raised cosine this dense, read with linear
// interpolation, is 1.7e-7 out at worst -- -135dB, a few times a float32
// sample's own quantization step and nowhere near what a grain window decides.
//
// 4096 and not more because the error falls as the SQUARE of the table and the
// cache does not: eight grains read eight unrelated phases, and 16KiB of them
// stays in L1 where 64KiB would not.
//
// One entry past the end: the phase is below 1 by construction -- a grain
// restarts before its window runs out -- and the spare means a `grsize` pulled
// out from under a running grain reads a number rather than `undefined`, which
// would be a NaN through the whole voice.
const WIN_BITS = 12
const WIN_SIZE = 1 << WIN_BITS
const WIN      = Float32Array.from({length: WIN_SIZE + 2},
  (_, i) => 0.5 * (1 - Math.cos(2 * Math.PI * i / WIN_SIZE)))

// A component's document as one string: everything in its data but what the
// engine hands over beside it (`_window`, `_take`, ...), which is the audio
// and not what is done with it
const docKey = data =>
  JSON.stringify(data, (k, v) => k[0] == '_' ? undefined : v)


// What a bank plays.  The component's fields of these names are the slot in
// hand's (see `use`), so the code that reads one sample reads whichever bank a
// voice is on, and outside a voice the bank on show's.
const SLOT   = ['win', 'desc', 'samples', 'src', 'bag', 'doc', 'bars', 'pinned']
const slotOf = () => ({
  win:     null,   // the audio, held or paged
  desc:    null,   // ...as a window descriptor, held or paged
  samples: null,   // ...and its channels, where it is all here
  src:     null,   // ...and what it plays out of that: its document
  bag:     null,   // ...which is this, the bank's own data
  doc:     null,   // ...as docKey has it
  bars:    0,      // its loop, in bars, 0 for none (see loopLen)
  pinned:  false,  // all a block reads is resident (see pin)
})


export default class Sampler {
  constructor(ctx) {
    this.nVoices   = ctx.voices.length
    this.maxGrains = MAX_GRAINS
    this.rate      = ctx.rate
    this.vizRes    = 1024

    this.viz     = new Float32Array(this.vizRes * _CHS_)
    this.vout    = new Uint8Array(this.viz.buffer)
    this.env     = new Float32Array(this.vizRes * _CHS_)
    this.slots   = [slotOf()] // a bank each
    this.slot    = this.slots[0]
    this.edited  = 0          // the bank on show: recorded into, drawn
    this.take    = null       // the flush to disk, while recording

    // The newest note's bank, for the face, and whether anything picks it
    this.last     = -1
    this.wired    = false
    this.msg      = new Float32Array(1)
    this.msgBytes = new Uint8Array(this.msg.buffer)

    // Scratch for the grain loop: one read out of the window, and the block's
    // running sum.  Doubles, so the eight grains add at full precision and the
    // one rounding is the store into the output.
    this.tap = new Float64Array(_CHS_)
    this.acc = new Float64Array(_CHS_)

    // The spectral analysis frame, one at a time and one channel at a time,
    // and the magnitude and envelope the formant warp works over
    this.frame = new Float32Array(STFT_SIZE)
    this.fSum  = new Float64Array((STFT_SIZE >> 1) + 1)
    this.fEnv  = new Float32Array((STFT_SIZE >> 1) + 1)

    // The formant pass shifts the envelope and nothing else, so the pitch it
    // is handed is a block of zero semitones -- and it cannot write over its
    // own input, hence somewhere to put the answer
    this.zeros = new Float32Array(_BLOCK_)
    this.fOut  = new Float32Array(_BLOCK_)

    this.init()
  }


  init() {
    this.recHead = 0 // record head
    this.flushed = 0 // ...and how much of it has reached the disk
    this.dirty   = true
    this.warned  = false
    this.recording = false // a take is open
    this.stalled = false   // ...but not being written to, the flush is behind
    this.ending  = false   // ...or over, once the ring has taken the rest of it
    this.voices  = this._makeVoices()
    this.heads   = new VoiceValues(this.nVoices)
    this.envInit()
  }


  // The voice domain's width changed, so only the per-voice state is rebuilt.
  // The recorded buffer is not per voice and is the one thing here the project
  // does not hold a copy of -- rebuilding this component would destroy it.
  setVoices(ctx) {
    this.nVoices = ctx.voices.length
    this.voices  = this._makeVoices()
    this.heads   = new VoiceValues(this.nVoices)
  }


  _makeVoices() {
    return Array.from({length: this.nVoices}, () => ({
      pos:     0,
      bank:    0,       // which slot it plays, taken as a run starts
      head:    new PlayHead,
      from:    0,       // the resident span it may read, while streaming
      to:      0,

      // Spectral, built on the first block that asks for it: an FFT per
      // channel is a wasm allocation, and no other mode touches it
      stft:    null,
      avail:   0,       // output made and not yet handed over
      psola:   null,    // ...and the formant pass, built the same way
      forming: false,   // ...once the knob has left centre, for this run
      top:     0,       // grains past this one have nothing to do
      grain: Array.from({length: this.maxGrains}, () => ({
        pos:    0,
        offset: 0,       // where in its own window it is, in output samples
        speed:  1,
        dir:    1,
        gain:   new Float32Array(_CHS_).fill(1),   // where `spread` put it
        active: false,
      }))
    }))
  }


  // Reset clears what was recorded, but a sample loaded from the library is
  // what the component is set to -- it comes back rather than leaving silence.
  reset() {
    this.viz.fill(0)
    this.take = null
    this.init()
    this.fill()
  }


  // A library sample arrives as a WINDOW already at the engine's rate (see
  // MediaResolve): decoding here would stall the audio thread.  One short
  // enough to keep comes filled, one too long comes empty over the pages of its
  // cache, and a take being recorded arrives as somewhere to flush it to.
  //
  // A window a bank: `_banks[i]` is what was decoded for `banks[i]`, and one on
  // the bag itself is an audition, heard on the bank on show.  A bag of the old
  // shape -- one sample, no banks -- is one bank.
  onEdit(config) {
    const data  = config.data ?? {}
    const banks = data.banks?.length ? data.banks : [data]

    if (data._take !== this.taken) this.setTake(data._take ?? null)

    this.edited = Math.min(banks.length - 1, Math.max(0, data.bank | 0))
    while (this.slots.length < banks.length) this.slots.push(slotOf())
    this.slots.length = banks.length

    banks.forEach((bank, i) => {
      const got = i == this.edited && data._window ? data
        : data.banks ? data._banks?.[i] : data

      this.load(i, {...bank, _window: got?._window, _frozen: got?._frozen})
    })

    this.use(this.edited)
  }


  // One bank's audio and document.  `samples` is the same memory read a channel
  // at a time, for the one thing that needs it after the window has been
  // replaced by a take's (see heldAt).
  load(i, bag) {
    this.use(i)

    // ...and the DOCUMENT over the same audio: an edit to its regions, its
    // loop or its fades arrives with the window it already had, and returning
    // on the window alone left every one of them drawn on the face and never
    // heard (Joseph, 2026-10-06)
    const doc = docKey(bag)

    if (bag._window === this.desc) {
      if (doc == this.doc) return
      this.bag = bag
      this.doc = doc
      if (i == this.edited && this.recording) return

      this.source()
      if (i == this.edited && !this.envOff) this.envDraw()
      return
    }

    this.desc    = bag._window ?? null
    this.samples = chansOf(this.desc)
    this.bag     = bag
    this.doc     = doc

    if (i == this.edited) this.reset()
    else this.fill()
  }


  // The bank in hand, which every field in SLOT is read off
  use(i) {this.slot = this.slots[Math.min(i, this.slots.length - 1)]}


  // What the component is set to, as a window over it.  One shape for both: a
  // held window is a window whose one page is already here (see
  // algo/SampleWindow.js).
  fill() {
    const desc = this.desc

    this.win = desc?.length ? new SampleWindow(desc) : null
    this.src = null
    if (!this.win) return

    this.win.length = desc.length
    this.source()

    // The head of a paged clip, asked for straight away rather than on the
    // first block that reads it -- a hardware sampler's preload.  So a note
    // played the moment a long sample loads has something to read, and an
    // offline render can have the pages in hand before its first block (see
    // RenderWorker).
    if (!this.win.held) this.src.want(0, this.win.capacity)

    // Recording and the plot are the bank on show's
    if (this.slot != this.slots[this.edited]) return
    this.recHead = this.flushed = this.win.length

    // Twelve hours is not scanned (see update); what is all here is, once
    this.envOff = !this.win.held
    if (!this.envOff) this.envDraw()
  }


  // What the component is holding, for saving it to the library (see
  // AudioEngine.dump).  Copied, since these are the live playback buffers.  A
  // window that is not all here has nothing to hand over: what a long sample or
  // a long take IS lives on disk, and is streamed from there instead (see
  // engine/sampleStream.js, streamStore).
  dump() {
    const win = this.src
    if (!win?.length || !win.held) return null

    const channels = Array.from({length: _CHS_},
      () => new Float32Array(win.length))

    win.read(channels, win.length)

    return {rate: this.rate, channels}
  }


  static get config() {
    return {
      sink:   true,

      inputs: {
        audio:    {type: 'audio', bypass: 'audio'},
        note:     {type: 'note'},
        // A value-only knob: the pitch to play at when no note is wired
        freq:     {type: 'signal', port: false, min: 20, max: 20000,
          default: 440, scale: 'log'},
        play:     playInput('trigger'),
        mode:     {type: 'enum',
          choices: ['repitch', 'granular', 'stretch', 'spectral']},
        window:   {type: 'enum', choices: ['hann', 'tri']},
        speed:    {type: 'signal', min: -4,   max: 4, default: 1, rest: 1},
        position: {type: 'signal', min: 0,    max: 1, default: 0},
        root:     {type: 'scalar', min: 0, max: 127, default: 60, step: 1,
          format: 'note'},
        // Down to a millisecond, where the grain RATE is the pitch and the
        // cloud stops being a texture and becomes an oscillator -- and
        // geometric, because that bottom decade is where the sound changes
        // fastest and a linear knob spends 1% of its travel on it
        // `ratio` and not `log`: log is the shifted form, for a range whose min
        // can be 0, and over a thousandth to a second it is barely a curve
        grsize:   {type: 'signal', min: 0.001, max: 1, default: 0.1,
          scale: 'ratio', format: 'duration'},
        // Grains, not a fraction of them: the knob says how many are sounding
        // at once, and what it costs is linear in it
        density:  {type: 'signal', min: 1, max: MAX_GRAINS, default: 8,
          step: 1, format: 'uint'},
        // Fractions of what one time round plays (see loopLen)
        start:    {type: 'signal', min: 0,    max: 1, default: 0},
        end:      {type: 'signal', min: 0,    max: 1, default: 1},
        // A time and not a fraction of the region: a spray measured against
        // `start`..`end` means something different the moment either is dragged
        jitter:   {type: 'signal', min: 0, max: 1, default: 0,
          format: 'duration'},
        // An interval, so it reads as one: semitones either way
        pitchjit: {type: 'signal', min: 0, max: 12, default: 0,
          format: 'semitones'},
        // The envelope, moved without moving the pitch.  An octave either way
        // is the whole useful range of one (see algo/PSOLA).
        formant:  {type: 'signal', min: -12, max: 12, default: 0,
          format: 'semitones'},
        spread:   {type: 'signal', min: 0, max: 1, default: 0,
          format: 'percent'},
        rec:      {type: 'signal'},
        dub:      {type: 'signal'},
        bank:     {type: 'signal'},        // [0, 1] across the banks
      },

      outputs: {audio: {type: 'audio'}},

      // A sample a bank: `src` names a library sample, and the samples
      // themselves are fetched by MediaResolve and never travel through the
      // command system.  `bank` is the one on show.
      data: {banks: [{src: null, name: null}], bank: 0},

      state:   {
        waveform: {channels: 2},
        position: {},
        bank:     {},
      },

    }
  }


  // --- The envelope the plot draws -------------------------------------------
  // 1024 columns of signed extreme, stretched across the plot's whole width
  // (see ui/kinds/sample/samplePeaks.js, EnvelopeSource) -- so what is sent always spans the
  // buffer, whatever its length.
  //
  // Accumulated as the audio arrives, with the bucket doubling when it runs out
  // of columns, because a take has no buffer to rescan: what has been recorded
  // is on disk.  The old code rescanned the whole buffer on every update, which
  // for an eighty second one is four million samples thirty times a second.
  // The bucket is FRACTIONAL, and a column ends where the buffer's own scale
  // says it does -- `floor((c + 1) * bucket)`.  A floored bucket would cover
  // 1024 * floor(bucket) samples and leave the rest of the plot empty, which is
  // the stretch against the markers that was fixed once already.
  envInit(bucket = 1) {
    this.env.fill(0)
    this.envBucket = bucket
    this.envUsed   = 0     // the column being filled
    this.envAt     = 0     // samples taken
    this.envOff    = false
  }


  envAdd(ch, v) {
    const at = ch * this.vizRes + this.envUsed
    if (Math.abs(this.env[at]) < Math.abs(v)) this.env[at] = v
  }


  envStep() {this.envAt++}


  // The column the next sample belongs to, reached before it is added and not
  // after: a buffer whose last sample lands exactly on the final boundary would
  // otherwise fold the whole envelope in half with nothing left to put in it
  envSeek() {
    const res = this.vizRes

    while (Math.floor((this.envUsed + 1) * this.envBucket) <= this.envAt) {
      if (++this.envUsed < res) continue

      // Out of columns: fold pairs and take twice as many samples each
      const env = this.env

      for (let ch = 0; ch < _CHS_; ch++) {
        const off = ch * res

        for (let i = 0; i < res >> 1; i++) {
          const a = env[off + 2 * i]
          const b = env[off + 2 * i + 1]

          env[off + i] = Math.abs(b) < Math.abs(a) ? a : b
        }

        env.fill(0, off + (res >> 1), off + res)
      }

      this.envUsed    = res >> 1
      this.envBucket *= 2
    }
  }


  // A whole buffer at once, for a sample that has just been loaded.  Its bucket
  // is known here, so the columns come out full and recording carries on from
  // where this left off.
  //
  // Read through the SOURCE, so the plot is the audio the component plays and
  // not the file behind it: a region reversed, faded or turned down looks on
  // the plot the way it sounds (see engine/SampleSource.js).
  envDraw() {
    const src = this.src
    const len = src?.length ?? 0

    this.envInit(Math.max(1, len / this.vizRes))

    for (let i = 0; i < len; i++) {
      this.envSeek()

      for (let ch = 0; ch < _CHS_; ch++) this.envAdd(ch, src.sample(ch, i))

      this.envStep()
    }

    this.dirty = true
  }


  // Out to the plot, stretched over the full width: the columns in hand cover
  // the buffer, and there are between half and all of them
  envSend(config, ctx) {
    const res  = this.vizRes
    const used = Math.min(res, this.envUsed + 1)
    if (!this.envAt) return

    for (let ch = 0; ch < _CHS_; ch++)
      for (let x = 0; x < res; x++) {
        const a = Math.floor(x * used / res)
        const b = Math.max(a + 1, Math.floor((x + 1) * used / res))
        let extreme = 0

        for (let i = a; i < b; i++) {
          const v = this.env[ch * res + i]
          if (Math.abs(extreme) < Math.abs(v)) extreme = v
        }

        this.viz[ch * res + x] = extreme
      }

    ctx.update(config.state.waveform._index, this.vout)
  }


  // --- Recording -------------------------------------------------------------
  // Somewhere to flush a take to, from the main thread: a ring the worker
  // drains into the take's own store, and how much of the take is already there
  // -- what the component was holding when recording started is written by the
  // side that still has it (see engine/samplePages.js).
  setTake(desc) {
    this.taken = desc
    if (!desc) return this.take = null

    this.take = {
      ring:  new RingBuffer(desc.ring, Float32Array),
      block: new Float32Array(blockLen(_CHS_)),
      run:   desc.run ?? 1,
    }

    this.flushed = desc.from ?? 0
  }


  // Recording begins: a window of its own, since a take is not bounded by what
  // the component was holding.  Reads below the take window come back from the
  // store once the flush has been there (see fill).
  //
  // Allocated HERE, on the audio thread, rather than asked for -- four
  // megabytes once, at a button press -- because the alternative is a take that
  // starts
  // whenever the main thread got round to answering.  A punch-in is worth more
  // than the allocation.
  startTake(ctx, over) {
    const held = this.win

    this.win = new SampleWindow(SampleWindow.allocate(_CHS_,
      {length: 0, pageSamples: TAKE_PAGE, slots: TAKE_SLOTS, shared: true}))

    // The take appends to what the component holds, as it always has -- or,
    // where `dub` says so, starts at the top and records OVER it, adding what
    // is already there in as it goes (see record).  Those samples are not
    // copied here -- the main thread writes them into the store, which is where
    // this window reads them back from -- so only the length carries over.
    //
    // Only from a HELD sample though: appending to one that is itself paged
    // would mean copying hours of it into a second store, so recording over one
    // starts a take of its own and says so.
    if (held && !held.held)
      ctx.warn('Sampler: recording over a long sample starts a new take')

    const len = held?.held ? held.length : 0

    // Into the DESC as well as into this view of it: that is what the other
    // side builds its own window from, and how much of the take is already on
    // disk is read straight off it (see samplePages.openTake)
    this.win.length = this.win.desc.length = len
    // What is being recorded is played back as itself -- a document describes
    // the file the component was pointed at, and a take is not that file
    this.src        = this.win
    this.recHead    = this.flushed = over ? 0 : len
    this.recording  = true
    this.stalled    = false

    // An overdub redraws the plot from the left as it goes over what is there,
    // on the loaded sample's own scale -- so the bucket stays and only the
    // cursor goes back.  An append carries on from where the sample left off.
    if (over && len) this.envInit(this.envBucket)

    return this.win.desc
  }


  // The take down the ring, headed with where it belongs so the writer needs no
  // counter of its own (see sampleBlock.js, PagedFeed).
  //
  // Read out of the WINDOW rather than gathered in the record loop, because the
  // window is what holds the take: a flush that fell behind -- a full ring, or
  // a session that only arrived a moment after the button -- catches up by
  // reading it again, and there is one account of what was recorded instead of
  // two that could disagree.
  //
  // Answers whether there is nothing left to send.  A forced flush the ring had
  // no room for is not the end of anything: the caller has to come back, or the
  // tail and the marker below it are dropped and the take never finishes.
  flush(force = false) {
    const take = this.take
    if (!take) return true

    const win = this.win
    const len = take.block.length

    while (this.flushed < this.recHead) {
      const n = Math.min(BLOCK, this.recHead - this.flushed)

      if (n < BLOCK && !force) return true    // a part block waits for the rest
      if (take.ring.space() < len) return false  // the writer is behind

      for (let i = 0; i < n; i++) {
        const base = win.baseOf(this.flushed + i)

        for (let ch = 0; ch < _CHS_; ch++)
          take.block[HEAD + i * _CHS_ + ch] =
            base < 0 ? 0 : win.data[base + ch * win.stride]
      }

      take.block[0] = take.run
      take.block[1] = n
      take.block[2] = this.flushed
      take.block[3] = 0

      take.ring.push(take.block, len)
      this.flushed += n
    }

    if (!force) return true
    if (take.ring.space() < len) return false

    // The one that says the take is over, so the writer finishes rather than
    // waiting on audio that is not coming (see PagedFeed.finish)
    take.block.fill(0)
    take.block[0] = take.run
    take.block[3] = 1
    take.ring.push(take.block, len)

    return true
  }


  // What an overdub adds to: the audio the component was holding when the take
  // opened.  Not the take window -- that one is fresh, and `claim` zeroes each
  // page as the head crosses into it -- and not the store, which is on the far
  // side of a disk.  A PAGED sample is not on this thread at all, which is the
  // case startTake already warns about: there is nothing there to add to, and a
  // dub over one records plain.
  heldAt(ch, at) {
    const chans = this.samples
    if (!chans) return 0

    const chan = chans[ch] ?? chans[0]
    return at < chan.length ? chan[at] : 0
  }


  // What is recorded goes into the window and, a block at a time, down the ring
  // -- and the window is only allowed to run as far ahead of the flush as it
  // holds, or a page would be evicted before it reached the disk.  Hitting that
  // pauses the writing; the take itself carries on.
  record(ins, rec, dub, ctx) {
    const win = this.win

    for (let s = 0; s < _BLOCK_; s++) {
      if (rec[s] <= 0) continue

      const at = this.recHead

      if (!win.held) {
        // Everything from `flushed` on is still in the window -- that is what
        // this limit protects -- so the way out is to drain, not to start
        // again.  Starting again is what would lose it.
        if (win.capacity <= at - this.flushed) {
          if (!this.stalled)
            ctx.warn('Sampler: recording paused, the disk is behind')
          this.stalled = true

          this.flush()
          return
        }

        if (this.stalled) this.stalled = false
        win.claim(at)
      }

      const base = win.baseOf(at)
      if (base < 0) return

      this.envSeek()

      for (let ch = 0; ch < _CHS_; ch++) {
        const to = base + ch * win.stride
        const v  = ins[ch][s] + (0 < dub[s] ? this.heldAt(ch, at) : 0)

        win.data[to] = v
        this.envAdd(ch, v)
      }

      this.envStep()

      this.recHead++
      if (win.held && win.capacity <= this.recHead) this.recHead = 0
      if (win.length < this.recHead) win.length = this.recHead
    }

    this.flush()
    this.dirty = true
  }


  // --- Residency -------------------------------------------------------------
  // What this block may read, and asking for what it will need.  A held sample
  // is all here; a window is pinned to the region where the region fits, and
  // streamed where it does not -- and then every read is clamped into the run
  // that is actually resident, so a miss cannot be heard.
  //
  // Per bank, the voices on it streaming out of its window
  pinAll(inputs, ctx) {
    for (let i = 0; i < this.slots.length; i++) {
      this.use(i)
      this.pin(inputs, ctx, i)
    }
  }


  pin(inputs, ctx, i) {
    // Asked of the SOURCE and not of the window: a document reads a file at
    // positions of its own, so which pages a block will need is its question
    // (see engine/SampleSource.want)
    const win  = this.src
    if (!win || win.held) return this.pinned = true
    const keep = i == this.edited ? this.flushed : Infinity

    const len   = this.loopLen(ctx, 0)
    const start = Math.max(0, Math.floor(inputs.start[0][0] * len))
    const end   = Math.min(len, Math.ceil(inputs.end[0][0] * len))

    if (start < end && win.fits(start, end)) {
      win.want(start, end, keep)

      return this.pinned = win.resident(start) && win.resident(end - 1)
    }

    // Streaming: each sounding voice's own lookahead, and the span it may read
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active || this.bankOf(vo) != i) continue

      const voice = this.voices[vo]
      const speed = inputs.speed[vo][0]
      const lead  = LEAD * this.rate * Math.max(0.05, Math.abs(speed))
      const back  = speed < 0

      win.want(back ? voice.pos - lead : voice.pos,
        back ? voice.pos : voice.pos + lead, keep)

      // A loop's turn is a jump, and the lookahead has to cover where it lands
      // or the first block after it is a read nothing asked for
      const left = back ? voice.pos - start : end - voice.pos

      if (left < lead) {
        const rest = lead - left

        if (back) win.want(end - rest, end, keep)
        else win.want(start, start + rest, keep)
      }

      const span = win.span(voice.pos)
      voice.from = span.from
      voice.to   = span.to
    }

    return this.pinned = false
  }


  // The bank a voice plays, which a deleted bank may have left past the end
  bankOf(vo) {return Math.min(this.voices[vo].bank, this.slots.length - 1)}


  // A position this voice can actually read.  Inside the pin, or inside the
  // resident run while streaming -- a jittered grain or a scrubbed position
  // that would land outside is brought to the edge of what is here, which is
  // the nearest audio there is.
  //
  // The edge is two samples in from the boundary, because the interpolator
  // reads four taps around the position: clamping to the last resident sample
  // still reads the two after it, which are in the page that is not here.  Only
  // where the run ends inside the clip, though -- past the clip's own end there
  // is nothing to be resident, and a tap there is silence by rights.
  ok(voice, pos) {
    if (this.pinned) return pos

    const win = this.src
    const lo  = voice.from ? voice.from + 1 : 0
    const hi  = voice.to < win.length ? voice.to - 3 : win.length - 1

    if (hi < lo) return pos

    return pos < lo ? lo : hi < pos ? hi : pos
  }


  // What it PLAYS out of its window, which is what its document says: which
  // stretches of the file, in what order, with what done to each.  A component
  // that says nothing a window does not plays the window itself (see
  // engine/SampleSource.js).  Again on every edit of the document, the window
  // staying (see onEdit).
  source() {
    if (!this.win) return

    this.src  = sourceFor(this.bag, this.win, this.rate, this.bag?._frozen)
    // ...and how long one time round of it is, in bars: nothing where there is
    // no loop, and it plays all of it (see loopLen)
    this.bars = playOf(this.bag).bars
  }


  sampler(ch, offset) {return this.src.sample(ch, offset)}


  // What `start` and `end` are fractions of, in frames: the document's LOOP at
  // the tempo this sample plays at, where it has one, and otherwise all of it.
  // A quarter note is a quarter note at any tempo, so the conversion is made
  // here, where the tempo is known (see docs/Sample_Clips.md, "ONE BAR
  // NUMBER").  A loop longer than its audio is silence past the end, as it is
  // on a lane (Joseph, 2026-09-24).
  loopLen(ctx, s) {
    return this.bars ? this.bars * ctx.barBeats * 60 / ctx.bpm[s] * this.rate
      : this.src.length
  }


  // `start`..`end` is all there is.  A read outside it is silence, in every play
  // mode: the two ends of a sample are not continuous with each other unless one
  // was written to be, so folding a read round from one to the other splices two
  // unrelated pieces of audio -- on a trimmed kick, the attack laid over the
  // tail.  A loop plays the sample and then plays it AGAIN, which is the head
  // going round; a bounce is the same with the direction alternating.  Neither
  // is a circular buffer, so only the head ever wraps and a grain or a frame
  // that is mid-window when it does simply runs out of audio.
  inside(pos, start, len) {return start <= pos && pos < start + len}


  // The play head is the one thing that is never outside the region: `position`
  // is a fraction of it, and what a modulation puts past either end is the end.
  clamp(pos, start, len) {
    const top = start + len - 1
    return pos < start ? start : top < pos ? top : pos
  }


  silence(outs, s) {for (let ch = 0; ch < _CHS_; ch++) outs[ch][s] = 0}


  // --- Spectral ---------------------------------------------------------------
  // A phase vocoder over the same play head.  The grain modes cut the sample
  // into windows and lay them down at a different spacing; this one analyses it
  // into bins and resynthesises them, which is what holds a sustained tone
  // together where grains smear it -- and what smears a drum hit where grains
  // keep it.  The two are worth having for opposite material.
  //
  // Same machinery as the wave editor's stretch and as SamplePlayer, and the same
  // arithmetic driven from the same end as SamplePlayer's: the synthesis hop is
  // fixed, because the block always wants the same number of samples, and the
  // ANALYSIS hop moves instead.
  //
  // What makes it fit the Sampler is that the analysis hop is not computed from
  // `speed` at all -- it is HOW FAR THE HEAD ACTUALLY MOVED since the last
  // frame.  A loop turn, a bounce, a freeze, a modulated `speed` and a wired
  // `position` then all come out right without the vocoder being told that any
  // of them exist.
  // The spectral envelope, moved without moving the harmonics under it.  Every
  // bin is divided by the envelope it sits on, the envelope is resampled by
  // `form`, and the product goes back: the peaks stay where they are, so the
  // pitch does not move, and only the shape over them does.
  //
  // The envelope is a moving average one harmonic wide.  That width is what
  // makes it an envelope rather than a blurred spectrum, and the Sampler is the
  // one place it is KNOWN rather than estimated -- `root` says what the
  // sample's pitch is and `ratio` says what it is being played at.  Shifter's
  // note that the STFT pair "would need the spectral envelope divided out and
  // re-applied, which is a different piece of work" is this, done where the
  // pitch does not have to be guessed at.
  warpFormant(fft, form, f0) {
    const bins = (STFT_SIZE >> 1) + 1
    const re   = fft.real
    const im   = fft.imag
    const sum  = this.fSum
    const env  = this.fEnv

    let run = 0

    for (let i = 0; i < bins; i++) {
      run   += Math.sqrt(re[i] * re[i] + im[i] * im[i])
      sum[i] = run
    }

    // Prefix summed, so the average is two reads however wide the window is
    const w = Math.max(1, Math.round(f0 * STFT_SIZE / this.rate))

    for (let i = 0; i < bins; i++) {
      const a = i < w ? 0 : i - w
      const b = bins <= i + w ? bins - 1 : i + w

      env[i] = (sum[b] - (a ? sum[a - 1] : 0)) / (b - a + 1)
    }

    for (let i = 0; i < bins; i++) {
      const at = i / form
      const e  = env[i]
      let   to = 0

      if (at < bins - 1) {
        const j = at | 0
        to = env[j] + (env[j + 1] - env[j]) * (at - j)
      }

      // Capped, or a bin where the envelope is near nothing turns into a
      // division by the noise floor.  Sixteen and not four: a formant moved UP
      // is asking a quiet part of the spectrum to carry a loud one, so a low
      // ceiling reads as the knob running out of travel -- measured on a 900Hz
      // vowel, +12 semitones landed at 1443Hz under a cap of 4 and 1746Hz under
      // 16, and 64 bought nothing more.
      let g = 1e-9 < e ? to / e : 0
      if (16 < g) g = 16

      re[i] *= g
      im[i] *= g
    }
  }


  stftFill(voice, speed, ratio, dir, start, len, form, f0) {
    const st  = voice.stft
    const f   = this.frame
    const win = this.src

    // Frame samples the head covers per output sample: it moves at `speed`
    // source samples, and the read steps at `ratio`, so a frame sample is
    // `ratio` source samples wide.
    //
    // Taken from `speed` and NOT from how far the head actually moved.
    // Measuring the head is tempting -- a loop turn and a freeze would need no
    // special case -- but it only holds while frames are rarer than blocks: as
    // soon as one block needs two of them the head has barely moved between
    // them, and the measurement reads as a standstill.  The head still decides
    // where to READ; only the hop comes from the rate.
    const r   = Math.abs(speed) / ratio

    // The two hops' ratio is the time scaling, and there are two ways to get
    // it.  Growing the ANALYSIS hop past `STFT_HOP` drops the analysis overlap
    // below the fourfold the phase estimate assumes, and it costs a partial at
    // a time: a harmonic landing between two bins stops being a peak the
    // vocoder can lock to and loses its energy to its neighbours -- measured,
    // the third partial of a saw sits at bin 33.5 and fell 26dB at `speed` 2
    // and nothing at all at `speed` 1.  So past unity the SYNTHESIS hop shrinks
    // instead: same ratio, fourfold overlap at every speed, and the cost is
    // more frames a second, which is the honest price of running faster.
    //
    // Never zero either: the vocoder divides the measured phase error by the
    // hop it expected (IPLVocoder, `err = delta / expect`), so a stopped head
    // would put a NaN into `cumPhase` and leave it there for the rest of the
    // note.  A freeze is the longest stretch there is, not a standstill.
    let hopS = STFT_HOP
    let hopA = hopS * r

    if (STFT_HOP < hopA) {
      hopS = Math.max(1, Math.round(STFT_HOP / r))
      hopA = hopS * r
    }

    if (hopA < 1) hopA = 1

    // The frame ends where the region does: past either edge it is zero-padded
    // rather than folded round, so what the vocoder analyses is the sample
    // running out and not the far end of it spliced on (see `inside`).
    for (let ch = 0; ch < _CHS_; ch++) {
      for (let i = 0; i < STFT_SIZE; i++) {
        const at = voice.pos + i * ratio * dir

        f[i] = this.inside(at, start, len) ? win.sample(ch, this.ok(voice, at)) : 0
      }

      st[ch].start(f, hopA, hopS)

      // The pipeline is run a stage at a time so the warp can sit between the
      // transform and the vocoder: the first `next` is the window and the FFT,
      // and what it leaves in `fft.real`/`fft.imag` is the spectrum to bend
      st[ch].next()
      if (form != 1) this.warpFormant(st[ch].fft, form, f0)

      while (st[ch].next());
    }

    voice.avail = hopS
  }


  // The vocoder's ring is primed by running it over the audio about to play and
  // throwing that away: an overlap-add divides by the window energy that has
  // landed, so the first frames out are a ramp and not the sample (see
  // SamplePlayer.seek, which does the same on a seek).
  stftStart(voice, speed, ratio, dir, start, len, form, f0) {
    if (!voice.stft) {
      voice.stft = Array.from({length: _CHS_},
        () => new STFTStretch(STFT_SIZE, 'ipl', 'hann'))

      // A hop of output, drained out of the ring in one go: the sample loop
      // takes it one at a time, and a ring read per sample per channel is a
      // call for every one of them
      voice.stftOut = Array.from({length: _CHS_},
        () => new Float32Array(STFT_HOP))
    }

    for (const st of voice.stft) {
      st.reset()
      st.ola.output.consume(st.ola.output.fill)
    }

    voice.avail = 0

    // Over the audio about to play, at the rate it is about to play at
    for (let i = 0; i < STFT_HOPS; i++)
      this.stftFill(voice, speed, ratio, dir, start, len, form, f0)

    for (const st of voice.stft) st.ola.output.consume(st.ola.output.fill)

    voice.avail = 0
  }


  // --- Formants where the pitch is the read rate ------------------------------
  // `repitch`, `granular` and `stretch` all set pitch by HOW FAST they read, so
  // reading faster carries the envelope up with it and there is nothing there
  // to move on its own.  `spectral` divides the envelope out of the spectrum
  // and can simply put it back somewhere else (see warpFormant); these three
  // need a pitch-synchronous resynthesis, which is what PSOLA is.
  //
  // The Sampler is the one caller of it that does not have to DETECT the
  // period: `root` says what the sample's pitch is, `freq` what it is being
  // played at, and `speed` whether the read rate moves it too.  Everywhere else
  // that number is a tracker's guess, and a wrong guess is what makes PSOLA
  // sound broken (see Shifter, and AutoTune's pitch oracle).
  //
  // `pitch` is a block of zero semitones, this being an envelope move and not a
  // transposition.  `formant` is the port itself -- PSOLA reads semitones, so
  // the units already agree.
  formantPass(voice, outs, formant, period) {
    if (!voice.psola)
      voice.psola = Array.from({length: _CHS_}, () => new PSOLA())

    for (let ch = 0; ch < _CHS_; ch++) {
      voice.psola[ch].process(outs[ch], this.fOut, this.zeros, period, formant)
      outs[ch].set(this.fOut)
    }
  }


  // What PSOLA has to be told the period is, in samples, or 0 for "unvoiced" --
  // which is what a pitch it cannot mark is, and what it does with one is leave
  // it alone rather than chop it up.  Past `maxPeriod` is the same answer: a
  // note below about 60Hz has no grain grid at this buffer size.
  formantPeriod(root, ratio, speed, repitch) {
    const hz  = root * ratio * (repitch ? Math.abs(speed) : 1)
    const per = 20 < hz ? this.rate / hz : 0

    return per < 800 ? per : 0
  }


  // Every grain back on the play head, rather than finishing where the last one
  // left off: a grain still running reads on from where the head USED to be for
  // as long as its window has left, so at `grsize` 1s the first thing a new note
  // plays is the whole of the old one's tail.
  //
  // A pass boundary is that same event.  Nothing folds round one (see `inside`),
  // so a grain that straddled it would play out the rest of its window as
  // silence -- measured on a seamless loop an octave up, a turn that should peak
  // at 1.00 peaked at 0.001.  Handing the cloud over whole is what makes every
  // pass sound like the first.
  //
  // The vocoder goes with it: its ring holds the frames either side of the head,
  // and the ones from the pass that ended are zero past the region's edge, so
  // left alone they overlap-add into the new pass for three hops and it fades
  // in.  Primed, it starts at level (see stftStart).
  respawn(voice) {
    for (const grain of voice.grain) grain.active = false
    voice.stftPrime = true
  }


  // A run starting over -- the cloud, the vocoder, and `formant`'s own latch
  newRun(voice) {
    this.respawn(voice)
    voice.forming = false
  }


  // The grain train, which both grain modes are.  A grain reads at `ratio`
  // alone -- the pitch and nothing else -- so `speed` moves the play head and
  // only the play head: that is what preserves pitch through a rate change,
  // and what makes `speed` 0 a freeze rather than a standstill.
  //
  // The two modes differ in how long a grain lasts:
  //
  //   granular   `grsize`, so the cloud is what the four knobs make of it
  //   cycles     the pitch's own period, so the seam between one grain and the
  //              next falls where the waveform repeats and there is nothing
  //              there to hear.  A sample whose `root` is right is then read
  //              out as a wavetable: `freq` plays it and `speed` scans it.
  //
  // `density` is the overlap in both -- how many grains sound at once, spread
  // evenly across the grain period -- and cycles needs two of them, one grain
  // at a time being a window with gaps in it.
  processGrains(voice, s, cycles, out, dir, ratio, root, _grsize, density,
      start, len, shape, jitter, pitchjit, spread) {

    const least  = cycles ? 2 : 1
    const grains = Math.min(this.maxGrains,
      Math.max(least, Math.round(density[s])))

    // The sample's own period, which is what `root` declares it to be.  A
    // cycles grain spans `grains` of them, so its window is that many periods
    // of the pitch being played and the hop is exactly one.
    const period = this.rate / root
    const grsize = cycles ? grains * period / ratio
      : Math.abs(_grsize[s] * this.rate)
    const hop    = grsize / grains
    const win    = this.src
    const hann   = shape != 'tri'

    // An overlap-add is normalized by the sum of the windows over it, not by a
    // count of them: `density` grains a hop apart sum to density/2, whichever
    // window shape it is, so this is unity at every overlap.  A count is what
    // put the grain modes 9dB over `repitch`.
    const acc = this.acc
    const tap = this.tap
    let   sum = 0

    acc.fill(0)

    // `density` can be lowered under a running cloud and a grain above the new
    // count finishes its window rather than being cut, so the loop cannot stop
    // at `grains` -- but it must not walk the whole ceiling either, or raising
    // that ceiling would cost every patch that does not use it.
    const top = grains < voice.top ? voice.top : grains
    let   live = 0

    for (let j = 0; j < top; j++) {
      const grain = voice.grain[j]
      const kill  = grains <= j
      const born  = !grain.active

      if (born || grsize <= grain.offset) {
        if (kill) {
          grain.active = false
          continue
        }

        // Where in its own window the grain starts.  A newborn is put a hop
        // behind the one before it, which is what spreads the windows evenly
        // across the grain period; a restart carries its overshoot instead, so
        // the phase does not quantize to the sample it happened to cross on.
        // Nothing re-phases after that -- a grain restarts on its own window
        // and not on anyone else's -- so the spacing keeps itself.
        const over   = grain.offset - grsize
        grain.offset = born ? j * hop : (over < grsize ? over : 0)
        grain.active = true
        grain.speed  = ratio
        grain.dir    = dir

        // An interval and not a rate: symmetric about the pitch the grain
        // would have played, never negative, and in semitones
        if (pitchjit[s])
          grain.speed *= Math.pow(2, (Math.random() * 2 - 1) * pitchjit[s] / 12)

        // Where it reads from now, back-dated to where its window began, so a
        // grain born mid-window still starts at the play head
        let at = voice.pos
        if (jitter[s])
          at += (Math.random() * 2 - 1) * jitter[s] * this.rate

        // Cycles reads WHOLE cycles out of the sample, so the anchor snaps to
        // the sample's own period: one grain and the next are then a period
        // apart in the source however fast the head is scanning it, and the
        // crossfade between them is between two copies of the same waveform
        // rather than two phases of it.  Without the snap, half speed anchors
        // them half a period apart and they cancel -- which is the phasiness
        // that granular stretching has and a wavetable does not.
        if (cycles) at = start + Math.floor((at - start) / period) * period

        // Kept as a plain source position, neither folded into the region nor
        // clamped into what is resident: the read below has to be able to tell a
        // grain that has run out of audio from one that is merely somewhere
        // else, and a wrapped anchor cannot say which it is.
        grain.pos = at - grain.offset * grain.dir * grain.speed

        // ...and where in the field it lands, which the sampling loop below
        // applies.  The house pan law (see algo/MixPan): the near channel keeps
        // unity and the far one falls away as the SQUARE of the distance, so
        // `spread` 0 is identity rather than every grain 3dB down.
        const pan  = spread[s] ? (Math.random() * 2 - 1) * spread[s] : 0
        const drop = 1 - Math.abs(pan)
        const far  = drop * drop

        for (let ch = 0; ch < _CHS_; ch++)
          grain.gain[ch] = (pan < 0) == !!(ch & 1) ? far : 1
      }

      const gpos = grain.pos + grain.offset * grain.dir * grain.speed

      // Grain envelop window, read out of the table rather than through a call
      // per grain: `shape` is a block's enum, so the branch on it hoists and
      // what is left is two loads and a lerp.  Bit-identical to the call.
      const t  = grain.offset / grsize
      const x  = t * WIN_SIZE
      const wi = x | 0
      const w  = hann ? WIN[wi] + (WIN[wi + 1] - WIN[wi]) * (x - wi)
        : 1 - Math.abs(2 * t - 1)

      // Sample the grain, where `spread` put it.  Every channel off one page
      // resolution, and into the accumulator rather than back through the
      // output buffer eight times.
      //
      // Past either edge of the region there is nothing to read, so the grain
      // plays the rest of its window as silence.  It stays counted in `sum`
      // though: the overlap it is part of is what the block is normalized by,
      // and leaving it in is what turns running out of audio into a fade over
      // the grains still on it rather than a step when the last one leaves.
      if (this.inside(gpos, start, len)) {
        win.sampleAll(this.ok(voice, gpos), tap)

        for (let ch = 0; ch < _CHS_; ch++)
          acc[ch] += tap[ch] * w * grain.gain[ch]
      }

      sum += w
      grain.offset++
      live = j + 1
    }

    voice.top = live

    // Never below one: a lone grain is its window and nothing more, and
    // dividing by its own tails would be a burst of noise at each end of it.
    const gain = 1 < sum ? 1 / sum : 1

    for (let ch = 0; ch < _CHS_; ch++)
      out[ch][s] = acc[ch] * gain
  }


  update(config, ctx) {
    this.use(this.edited)

    // A paged sample is not scanned: its envelope is on disk beside its pages
    // and the UI draws from there (see ui/kinds/sample/clipSource.js)
    if (this.dirty && !this.envOff) {
      this.dirty = false
      this.envSend(config, ctx)
    }

    // Reads the window could not answer.  A handful are the pages being fetched
    // for a note played the moment a long sample was loaded, and are not worth
    // mentioning; half a second's worth means nothing is filling the window at
    // all -- no worker, or a disk that has stopped answering -- and the
    // component is playing silence rather than the sample it was given.
    if (this.src && !this.warned && MISS_WARN < this.src.misses) {
      this.warned = true
      ctx.warn('Sampler: sample pages are not arriving; it is playing silence')
    }

    // Where each voice is playing.  Every note reads its own position -- its
    // own start, its own speed, its own place in a loop -- so the plot draws a
    // line for each rather than voice 0's and a guess (see VoiceValues).
    this.heads.update(config, ctx, 'position', vo => {
      this.use(this.bankOf(vo))
      const len = this.src ? this.loopLen(ctx, 0) : 0
      return len ? this.voices[vo].pos / len : NaN
    })

    // ...and which bank the newest note is playing -- -1 where nothing is
    // wired to `bank`, which is the one on show (see PianoRoll.update)
    this.use(this.edited)
    this.msg[0] = this.wired ? this.last : -1
    if (config.state.bank) ctx.update(config.state.bank._index, this.msgBytes)
  }


  // Recording is not per voice: there is one buffer, and a note is not a reason
  // to write what is on the input twice.  The lowest sounding voice is where it
  // is read from -- the whole block, so a gate that rises inside one starts the
  // take on the sample it rose on and not on the next boundary.
  recVoice(inputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const rec = inputs.rec[vo]

      for (let s = 0; s < _BLOCK_; s++)
        if (0 < rec[s]) return vo
    }

    return -1
  }


  process(inputs, outputs, ctx) {
    this.use(this.edited)
    this.wired = !!inputs.bank?.connected

    // Recording, which owns the window while it runs.  The take is announced
    // rather than asked for: this side allocates it so the first sample after
    // the edge is kept, and the main thread attaches somewhere to flush it to
    // whenever it gets there (see setTake, engine/samplePages.js).
    const rv = this.recVoice(inputs, ctx)

    if (0 <= rv) {
      // Not inside the optional call: an absent `take` would skip the argument
      // with it, and the take is what is being started
      if (!this.recording) {
        // `dub` at the sample the take opens on decides whether it appends or
        // records over what is held; recVoice found that sample already
        const rec = inputs.rec[rv]
        let at = 0
        while (rec[at] <= 0) at++

        const desc = this.startTake(ctx, 0 < inputs.dub[rv][at])

        ctx.take?.(this.cid, {open: desc})
      }

      this.ending = false
      this.record(inputs.audio[rv], inputs.rec[rv], inputs.dub[rv], ctx)

    } else if (this.recording) this.ending = true

    // A take is over when the ring has taken all of it, which is not always the
    // block the button came up in: the last blocks and the marker that finishes
    // the store go out here, one attempt a block, until they are away.
    if (this.ending && this.flush(true)) {
      this.recording = this.ending = this.stalled = false
      ctx.take?.(this.cid, {done: this.recHead})
    }

    if (!this.slots.some(slot => slot.src?.length)) {
      for (let vo = 0; vo < ctx.voices.length; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch].fill(0)

      return
    }

    const mode    = inputs.mode
    const play    = inputs.play
    const shape   = inputs.window
    const repitch  = mode == 'repitch'
    const spectral = mode == 'spectral'

    // A connected position input takes the play head over: freeze mode, which
    // overrides the gated play modes.
    const frozen   = inputs.position.connected
    const shift    = inputs.note.connected || inputs.freq.connected
    const gateConn = inputs.note.connected

    // An unwired gate is normalled per mode, as every player does it (see
    // PianoRoll, Curve, Lanes -- Joseph, 2026-09-27): a loop free-runs locked
    // to the song, on the transport's own frame count, and a finite mode waits
    // for a note.  Onto that clock from the audio one, or back, a head starts
    // over: an origin on one says nothing about where it is on the other.
    const free = !gateConn && (play == 'loop' || play == 'bounce')
    const song = ctx.songTime * ctx.rate

    if (free != this.free) {
      this.free = free
      for (const v of this.voices) v.head.playing = false
    }

    this.pinAll(inputs, ctx)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice    = this.voices[vo]
      if (!ctx.voices[vo].active) continue

      // Its bank: whichever `bank` picks, taken as a run starts and as a loop
      // comes round, so a note plays one sample through and a loop changes on
      // its own boundary
      const head     = voice.head
      const pick     = bankAt(inputs.bank, vo, this.slots.length, this.edited)
      if (!head.playing) voice.bank = pick
      this.use(this.bankOf(vo))

      const outs     = outputs.audio[vo]
      const gate     = inputs.note[vo][GATE]
      // A note with no pitch -- a sequence's, or a voice with no note under it
      // -- plays at the root, not at the `freq` knob a lane at rest falls back
      // to elsewhere (see note.laneOr).  It fell back: a Voice Stack on the
      // position's side left seven voices of eight nine semitones up (Joseph,
      // 2026-09-24), and a sequence played every hit there (2026-10-06).
      const freq     = gateConn ? inputs.note[vo][FREQ] : inputs.freq[vo]
      const speed    = inputs.speed[vo]
      const pos      = inputs.position[vo]
      const grsize   = inputs.grsize[vo]
      const jitter   = inputs.jitter[vo]
      const pitchjit = inputs.pitchjit[vo]
      const spread   = inputs.spread[vo]
      const formant  = inputs.formant[vo]
      const density  = inputs.density[vo]

      // Sample's root pitch, which `freq` shifts from
      const root = 440 * Math.pow(2, (inputs.root[vo] - 69) / 12)
      // ...and the ratio a pitch is to it
      const ratioOf = f => shift && 0 < f ? f / root : 1

      for (let s = 0; s < _BLOCK_; s++) {
        if (!this.src?.length) {
          this.silence(outs, s)
          continue
        }

        // Playback, over the loop
        const loop  = this.loopLen(ctx, s)
        const start = inputs.start[vo][s] * loop
        const end   = Math.max(inputs.end[vo][s] * loop, start)
        const len   = Math.max(0, end - start)

        if (!len) {
          this.silence(outs, s)
          continue
        }

        // Pitch ratio from the root note; the grains carry it in the granular
        // modes, which scan at `speed` alone
        const ratio = ratioOf(freq[s])

        // Advance the play head.  Freeze takes it over; otherwise the play mode
        // says where a gated run starts, turns around and ends.  Its clock is
        // the frame counter, so the rate is buffer samples per output sample.
        if (frozen)
          voice.pos =
            this.ok(voice, this.clamp(start + pos[s] * len, start, len))

        else {
          const now  = (free ? song : ctx.frame) + s
          const rate = speed[s] * (repitch ? ratio : 1)

          // Gated, or normalled per mode as every player is (see
          // algo/PlayHead.step) -- and a run that starts, starts the cloud, on
          // the bank picked now
          if (head.step(gateConn ? gate[s] : null, play, now, rate, len)) {
            this.newRun(voice)
            this.use(this.last = voice.bank = pick)
          }

          // A loop came round, or a bounce turned: the pass that was playing is
          // over and the cloud starts the next one whole (see `respawn`) -- on
          // the bank picked now too
          if (head.turned) {
            this.respawn(voice)
            this.use(this.last = voice.bank = pick)
          }

          if (!head.playing) {
            this.silence(outs, s)
            continue
          }

          // The last frame is end - 1; the head pins to the edge itself
          voice.pos = this.ok(voice,
            start + (head.pos < len ? head.pos : len - 1))
        }

        // Which way a grain or a frame reads, which is the way the HEAD is
        // going and not just the sign of `speed`: a bounce is the sample played
        // forwards and then backwards, so its backward leg reads backwards too.
        const dir = (speed[s] < 0 ? -1 : 1) *
          (play == 'bounce' && head.dir < 0 ? -1 : 1)

        if (repitch)
          for (let ch = 0; ch < _CHS_; ch++)
            outs[ch][s] = this.sampler(ch, voice.pos)

        else if (spectral) {
          if (!voice.stft || voice.stftPrime) {
            this.stftStart(voice, speed[s], ratio, dir, start, len,
              Math.pow(2, formant[s] / 12), ratio * root)
            voice.stftPrime = false
          }

          // A frame at a time, drained into the voice's own block.  The head
          // has moved a hop's worth by the time one runs out, which is what
          // `stftFill` reads as its analysis hop.
          if (voice.avail <= 0) {
            this.stftFill(voice, speed[s], ratio, dir, start, len,
              Math.pow(2, formant[s] / 12), ratio * root)

            // What the frame made, which is `STFT_HOP` only up to `speed` 1
            for (let ch = 0; ch < _CHS_; ch++)
              voice.stft[ch].ola.output.read(voice.stftOut[ch], voice.avail)

            voice.used = 0
          }

          for (let ch = 0; ch < _CHS_; ch++)
            outs[ch][s] = voice.stftOut[ch][voice.used]

          voice.used++
          voice.avail--

        } else
          this.processGrains(voice, s, mode == 'stretch', outs, dir, ratio,
            root, grsize, density, start, len, shape, jitter, pitchjit, spread)
      }

      // `spectral` moved the envelope itself, inside the transform.  For the
      // other three the block is finished first and then resynthesised, which
      // is the only way to move an envelope out of a read rate.
      //
      // Once on, on until the run ends: PSOLA has its own priming and latency,
      // so dropping in and out as the knob crosses centre would splice the
      // audio each way.  The same argument SamplePlayer makes for not leaving its
      // straight read once it has left it.
      if (!spectral && !voice.forming)
        for (let s = 0; s < _BLOCK_; s++)
          if (formant[s]) {
            voice.forming = true
            break
          }

      // The block's own ratio: PSOLA is told one period a block, so a `freq`
      // moving inside one is read where the grid is laid down
      if (!spectral && voice.forming)
        this.formantPass(voice, outs, formant, this.formantPeriod(root,
          ratioOf(freq[0]), speed[0], repitch))
    }

    this.use(this.edited)
  }
}


for (const k of SLOT)
  Object.defineProperty(Sampler.prototype, k,
    {get() {return this.slot[k]}, set(v) {this.slot[k] = v}})
