import SampleWindow from '../algo/SampleWindow.js'
import VoiceValues  from '../engine/VoiceValues.js'
import RingBuffer   from '../engine/RingBuffer.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'
import {HEAD, BLOCK, blockLen} from '../engine/waveBlock.js'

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
// has to be absorbed rather than heard (see WaveFeed).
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


export default class Sampler {
  constructor(ctx) {
    this.nVoices   = ctx.voices.length
    this.maxGrains = 8
    this.rate      = ctx.rate
    this.vizRes    = 1024

    this.viz     = new Float32Array(this.vizRes * _CHS_)
    this.vout    = new Uint8Array(this.viz.buffer)
    this.env     = new Float32Array(this.vizRes * _CHS_)
    this.win     = null      // the audio, held or paged
    this.samples = null      // ...as channel data, where it is held
    this.paged   = null      // ...or as a window descriptor, where it is not
    this.take    = null      // the flush to disk, while recording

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
      head:    new PlayHead,
      from:    0,       // the resident span it may read, while streaming
      to:      0,
      grain: Array.from({length: this.maxGrains}, () => ({
        pos:    0,
        offset: 0,
        speed:  1,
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


  // A library sample arrives as channel data already at the engine's rate (see
  // MediaResolve): decoding here would stall the audio thread.  Mono fills both
  // channels.  One too long to hold arrives as a window over its cache instead,
  // and a take being recorded arrives as somewhere to flush it to.
  onEdit(config) {
    const data = config.data ?? {}

    if (data._take !== this.taken) this.setTake(data._take ?? null)
    if (data._samples === this.samples && data._window === this.paged) return

    this.samples = data._samples ?? null
    this.paged   = data._window ?? null
    this.reset()
  }


  // What the component is set to, as a window over it
  fill() {
    if (this.paged) {
      this.win = new SampleWindow(this.paged)
      this.win.length = this.paged.length
      this.recHead    = this.flushed = this.win.length
      this.envOff     = true       // twelve hours is not scanned; see update

      // The head of the clip, asked for straight away rather than on the first
      // block that reads it -- a hardware sampler's preload.  So a note played
      // the moment a long sample loads has something to read, and an offline
      // render can have the pages in hand before its first block (see
      // RenderWorker).
      this.win.want(0, this.win.capacity)

      return
    }

    this.envOff   = false
    const samples = this.samples
    const len     = samples?.[0]?.length ?? 0

    this.win = len ? SampleWindow.hold(_CHS_, len) : null
    if (!len) return

    this.win.write(samples, len)
    this.recHead = this.flushed = len
    this.envFill(samples, len)
  }


  // What the component is holding, for saving it to the library (see
  // AudioEngine.dump).  Copied, since these are the live playback buffers.  A
  // window that is not all here has nothing to hand over: what a long sample or
  // a long take IS lives on disk, and is streamed from there instead (see
  // engine/waveStream.js, streamStore).
  dump() {
    const win = this.win
    if (!win?.length || !win.held) return null

    const channels = Array.from({length: _CHS_},
      () => new Float32Array(win.length))

    win.read(channels, win.length)

    return {rate: this.rate, channels}
  }


  static get config() {
    return {
      cat:     'fx',
      sink:   true,
      width:  5,
      height: 3,
      resize: {minX: 5, maxX: 20, minY: 3, maxY: 12},

      inputs: {
        audio:    {type: 'audio', bypass: 'audio'},
        freq:     {type: 'signal', min: 20, max: 20000, default: 440,
          scale: 'log'},
        gate:     {type: 'signal'},
        play:     playInput('trigger'),
        mode:     {type: 'enum', choices: ['repitch', 'granular', 'stretch']},
        window:   {type: 'enum', choices: ['hann', 'tri']},
        speed:    {type: 'signal', min: -4,   max: 4, default: 1, rest: 1},
        position: {type: 'signal', min: 0,    max: 1, default: 0},
        root:     {type: 'scalar', min: 0, max: 127, default: 60, step: 1,
          format: 'note'},
        grsize:   {type: 'signal', min: 0.01, max: 1, default: 0.1},
        density:  {type: 'signal', min: 0,    max: 1, default: 1},
        start:    {type: 'signal', min: 0,    max: 1, default: 0},
        end:      {type: 'signal', min: 0,    max: 1, default: 1},
        jitter:   {type: 'signal', min: 0,    max: 1, default: 0},
        pitchjit: {type: 'signal', min: 0,    max: 1, default: 0},
        spread:   {type: 'signal', min: 0,    max: 1, default: 0},
        rec:      {type: 'signal'},
        dub:      {type: 'signal'},
        reset:    {type: 'scalar'},
      },

      outputs: {audio: {type: 'audio'}},

      // `src` names a library sample; the samples themselves are fetched by
      // MediaResolve and never travel through the command system
      data: {src: null, name: null},

      state:   {
        waveform: {channels: 2},
        position: {},
      },

      ui: [
        // Main display
        {
          ui:    'waveform',
          state: 'waveform',
          media: ['sample', 'recording'],
          browse: 'sample',      // the folder icon's gallery
          save:   'sample',      // ...and what the save icon writes
          edit:   true,          // ...which is the editor, not just the plot
          range:   ['start', 'end'],   // ...and the region marking one out sets
          record:  'rec',        // the input whose falling edge keeps a take
          markers: [{state: 'position', vertical: true, color: '#bbb'}],
          l: 0.75, t: 0, r: 0.75, b: 0.5
        },

        // Left column
        {ui: 'knob',     input: 'speed',    l: 0, t: 0.00, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'spread',   l: 0, t: 0.75, w: 0.75, h: 0.75},
        {
          ui:     'number',
          input:  'root',
          align:  'center',
          l: 0, t: 1.50, w: 0.75, h: 0.5
        },
        {
          ui:    'button',
          input: 'reset',
          icon:  'RotateCcw',
          momentary: true,
          l: 0, t: 2, w: 0.75, h: 0.5
        },

        // Right column
        {ui: 'knob',     input: 'grsize',   r: 0, t: 0.00, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'density',  r: 0, t: 0.75, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'jitter',   r: 0, t: 1.50, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'pitchjit', r: 0, t: 2.25, w: 0.75, h: 0.75},

        // Bottom row
        {ui: 'select',   input: 'mode',     l: 0,    b: 0, h: 0.5},
        {ui: 'select',   input: 'play',     l: 1.05, b: 0, h: 0.5},
        {
          ui:    'button',
          input: 'rec',
          icon:  'record',
          label: 'REC',
          l: 2.2, b: 0, h: 0.5
        },
        {
          ui:    'button',
          input: 'dub',
          icon:  'dub',
          label: 'DUB',
          l: 3.2, b: 0, h: 0.5
        },
      ],
    }
  }


  // --- The envelope the plot draws -------------------------------------------
  // 1024 columns of signed extreme, stretched across the plot's whole width
  // (see ui/waveSource.js, EnvelopeSource) -- so what is sent always spans the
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
  envFill(chans, len) {
    this.envInit(Math.max(1, len / this.vizRes))

    for (let i = 0; i < len; i++) {
      this.envSeek()

      for (let ch = 0; ch < _CHS_; ch++)
        this.envAdd(ch, (chans[ch] ?? chans[0])[i])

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
  // counter of its own (see waveBlock.js, WaveFeed).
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
    // waiting on audio that is not coming (see WaveFeed.finish)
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
  pin(inputs, ctx) {
    const win = this.win
    if (win.held) return this.pinned = true

    const len   = win.length
    const start = Math.max(0, Math.floor(inputs.start[0][0] * len))
    const end   = Math.min(len, Math.ceil(inputs.end[0][0] * len))

    if (start < end && win.fits(start, end)) {
      win.want(start, end, this.flushed)

      return this.pinned = win.resident(start) && win.resident(end - 1)
    }

    // Streaming: each sounding voice's own lookahead, and the span it may read
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]
      const speed = inputs.speed[vo][0]
      const lead  = LEAD * this.rate * Math.max(0.05, Math.abs(speed))
      const back  = speed < 0

      win.want(back ? voice.pos - lead : voice.pos,
        back ? voice.pos : voice.pos + lead, this.flushed)

      // A loop's turn is a jump, and the lookahead has to cover where it lands
      // or the first block after it is a read nothing asked for
      const left = back ? voice.pos - start : end - voice.pos

      if (left < lead) {
        const rest = lead - left

        if (back) win.want(end - rest, end, this.flushed)
        else win.want(start, start + rest, this.flushed)
      }

      const span = win.span(voice.pos)
      voice.from = span.from
      voice.to   = span.to
    }

    return this.pinned = false
  }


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

    const win = this.win
    const lo  = voice.from ? voice.from + 1 : 0
    const hi  = voice.to < win.length ? voice.to - 3 : win.length - 1

    if (hi < lo) return pos

    return pos < lo ? lo : hi < pos ? hi : pos
  }


  window(t, type) {
    if (type == 'tri') return 1 - Math.abs(2 * t - 1)
    return 0.5 * (1 - Math.cos(6.283 * t))
  }


  sampler(ch, offset) {return this.win.sample(ch, offset)}


  wrap(pos, start, len) {
    if (len <= 0) return start
    pos = ((pos - start) % len)
    if (pos < 0) pos += len
    return start + pos
  }


  silence(outs, s) {for (let ch = 0; ch < _CHS_; ch++) outs[ch][s] = 0}


  processGrains(voice, s, gran, out, speed, ratio, _grsize, density, start, len,
      shape, jitter, pitchjit, spread) {

    const grsize  = Math.abs(_grsize[s] * this.rate)
    const step    = grsize / this.maxGrains
    const grcount = Math.max(1, Math.floor(density[s] * this.maxGrains))

    // Count active grains for amplitude normalization
    let activeCount = 0

    for (let ch = 0; ch < _CHS_; ch++)
      out[ch][s] = 0

    for (let j = 0; j < this.maxGrains; j++) {
      const grain = voice.grain[j]
      const kill  = grcount <= j

      // Restart grains
      const newGrain = grsize <= grain.offset || !grain.active
      if (newGrain) {
        if (kill) {
          grain.active = false
          continue
        }

        grain.active = true
        grain.pos    = voice.pos + j * step
        grain.offset = newGrain ? 0 : grain.offset
        grain.speed  = ratio * (gran ? Math.abs(speed[s]) : 1)
        grain.dir    = speed[s] < 0 ? -1 : 1

        // Randomizations
        if (pitchjit[s]) grain.speed += (Math.random() * 2 - 1) * pitchjit[s]
        if (jitter[s]) grain.pos += (Math.random() * 2 - 1) * jitter[s] * len

        // ...and where in the field it lands, which the sampling loop below
        // applies.  The house pan law (see algo/MixPan): the near channel keeps
        // unity and the far one falls away as the SQUARE of the distance, so
        // `spread` 0 is identity rather than every grain 3dB down.
        const pan  = spread[s] ? (Math.random() * 2 - 1) * spread[s] : 0
        const drop = 1 - Math.abs(pan)
        const far  = drop * drop

        for (let ch = 0; ch < _CHS_; ch++)
          grain.gain[ch] = (pan < 0) == !!(ch & 1) ? far : 1

        grain.pos = this.ok(voice, this.wrap(grain.pos, start, len))
      }

      if (!grain.active) continue

      // Compute grain sample position with robust wrapping
      let gpos = grain.pos + grain.offset * grain.dir * grain.speed
      gpos = this.ok(voice, this.wrap(gpos, start, len))

      // Grain envelop window
      const w = this.window(grain.offset / grsize, shape)

      // Sample the grain, where `spread` put it
      for (let ch = 0; ch < _CHS_; ch++) {
        const sample = this.sampler(ch, gpos)
        out[ch][s]  += sample * w * grain.gain[ch]
      }

      activeCount++

      // Advance the grain
      grain.offset += gran ? 1 : Math.abs(speed[s])
    }

    // Normalize by active grain count to prevent amplitude blow-up
    // Use sqrt scaling: full density should be roughly unity gain
    if (1 < activeCount) {
      const gain = 1 / Math.sqrt(activeCount)
      for (let ch = 0; ch < _CHS_; ch++)
        out[ch][s] *= gain
    }
  }


  update(config, ctx) {
    // A paged sample is not scanned: its envelope is on disk beside its pages
    // and the UI draws from there (see ui/clipSource.js)
    if (this.dirty && !this.envOff) {
      this.dirty = false
      this.envSend(config, ctx)
    }

    // Reads the window could not answer.  A handful are the pages being fetched
    // for a note played the moment a long sample was loaded, and are not worth
    // mentioning; half a second's worth means nothing is filling the window at
    // all -- no worker, or a disk that has stopped answering -- and the
    // component is playing silence rather than the sample it was given.
    if (this.win && !this.warned && MISS_WARN < this.win.misses) {
      this.warned = true
      ctx.warn('Sampler: sample pages are not arriving; it is playing silence')
    }

    // Where each voice is playing.  Every note reads its own position -- its
    // own start, its own speed, its own place in a loop -- so the plot draws a
    // line for each rather than voice 0's and a guess (see VoiceValues).
    const len = this.win?.length ?? 0

    this.heads.update(config, ctx, 'position',
      vo => len ? this.voices[vo].pos / len : NaN)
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
    if (inputs.reset[0]) {
      for (let vo = 0; vo < ctx.voices.length; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch].fill(0)

      return this.reset()
    }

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

    const win = this.win

    if (!win?.length) {
      for (let vo = 0; vo < ctx.voices.length; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch].fill(0)

      return
    }

    const mode    = inputs.mode
    const play    = inputs.play
    const shape   = inputs.window
    const repitch = mode == 'repitch'
    const recLen  = win.length

    // A connected position input takes the play head over: freeze mode, which
    // overrides the gated play modes.
    const frozen   = inputs.position.connected
    const shift    = inputs.freq.connected
    const gateConn = inputs.gate.connected

    this.pin(inputs, ctx)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice    = this.voices[vo]

      // The voice's own gate stands in for an unwired one, so a voice going
      // idle is the falling edge
      if (!ctx.voices[vo].active) {
        if (!gateConn) voice.head.gate(0, play)
        continue
      }

      const head     = voice.head
      const outs     = outputs.audio[vo]
      const gate     = inputs.gate[vo]
      const freq     = inputs.freq[vo]
      const speed    = inputs.speed[vo]
      const pos      = inputs.position[vo]
      const grsize   = inputs.grsize[vo]
      const jitter   = inputs.jitter[vo]
      const pitchjit = inputs.pitchjit[vo]
      const spread   = inputs.spread[vo]
      const density  = inputs.density[vo]

      // Sample's root pitch, which `freq` shifts from
      const root = 440 * Math.pow(2, (inputs.root[vo] - 69) / 12)

      for (let s = 0; s < _BLOCK_; s++) {
        // Playback
        const start = inputs.start[vo][s] * recLen
        const end   = Math.max(inputs.end[vo][s] * recLen, start)
        const len   = Math.max(0, end - start)

        if (!len) {
          this.silence(outs, s)
          continue
        }

        // Pitch ratio from the root note; the grains carry it in the granular
        // modes, which scan at `speed` alone
        const ratio = shift ? freq[s] / root : 1

        // Advance the play head.  Freeze takes it over; otherwise the play mode
        // says where a gated run starts, turns around and ends.  Its clock is
        // the frame counter, so the rate is buffer samples per output sample.
        if (frozen)
          voice.pos =
            this.ok(voice, this.wrap(start + pos[s] * len, start, len))

        else {
          const now  = ctx.frame + s
          const rate = speed[s] * (repitch ? ratio : 1)

          head.gate(gateConn ? gate[s] : 1, play, now, rate)
          head.at(now, rate, len, play)

          if (!head.playing) {
            this.silence(outs, s)
            continue
          }

          // The last frame is end - 1; the head pins to the edge itself
          voice.pos = this.ok(voice,
            start + (head.pos < len ? head.pos : len - 1))
        }

        if (repitch)
          for (let ch = 0; ch < _CHS_; ch++)
            outs[ch][s] = this.sampler(ch, voice.pos)

        else
          this.processGrains(voice, s, mode == 'granular', outs, speed, ratio,
            grsize, density, start, len, shape, jitter, pitchjit, spread)
      }
    }
  }
}
