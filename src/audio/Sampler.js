import FastResample from '../algo/FastResample.js'
import VoiceValues  from '../engine/VoiceValues.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'


// `gate` starts playback and `play` says what follows (see PlayHead).  An
// unwired gate falls back to the voice's own, so a sample plays on its note
// without anything patched.  Position is in samples within [start, end).
export default class Sampler {
  constructor(ctx, length = 1 << 22) {
    this.len       = length
    this.nVoices   = ctx.voices.length
    this.maxGrains = 8
    this.rate      = ctx.rate
    this.vizRes    = 1024
    this.resamp    = new FastResample(length)

    // allocate buffers
    this.viz  = new Float32Array(this.vizRes * _CHS_)
    this.vout = new Uint8Array(this.viz.buffer)
    this._buf = new Float32Array(_CHS_ * length)
    this.buf  = new Array(_CHS_)

    for (let ch = 0; ch < _CHS_; ch++)
      this.buf[ch] = this._buf.subarray(ch * length, (ch + 1) * length)

    this.init()
  }


  init() {
    this.recHead = 0 // record head
    this.recLen  = 0 // total recorded length
    this.dirty   = true
    this.voices  = this._makeVoices()
    this.heads   = new VoiceValues(this.nVoices)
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
      grain: Array.from({length: this.maxGrains}, () => ({
        pos:    0,
        offset: 0,
        speed:  1,
        pan:    0.5,
        active: false,
      }))
    }))
  }


  // Reset clears what was recorded, but a sample loaded from the library is
  // what the component is set to -- it comes back rather than leaving silence.
  reset() {
    this._buf.fill(0)
    this.viz.fill(0)
    this.init()
    this.fill()
  }


  // A library sample arrives as channel data already at the engine's rate (see
  // MediaResolve): decoding here would stall the audio thread.  Mono fills both
  // channels; anything longer than the buffer is truncated to it.
  onEdit(config) {
    const samples = config.data?._samples ?? null
    if (samples === this.samples) return

    this.samples = samples
    this.reset()
  }


  fill() {
    const samples = this.samples
    if (!samples?.length) return

    const len = Math.min(this.len, samples[0].length)

    for (let ch = 0; ch < _CHS_; ch++)
      this.buf[ch].set((samples[ch] ?? samples[0]).subarray(0, len))

    this.recLen  = len
    this.recHead = len % this.len
    this.dirty   = true
  }


  // What the component is holding, for saving it to the library (see
  // AudioEngine.dump).  Copied, since these are the live playback buffers, and
  // linear over [0, recLen) -- which is exactly what playback reads, so a
  // wrapped record head saves as what you hear rather than in arrival order.
  dump() {
    if (!this.recLen) return null

    return {rate: this.rate, channels: this.buf.map(ch =>
      new Float32Array(ch.subarray(0, this.recLen)))}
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
          expand: true,          // click to open the enlarged view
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


  window(t, type) {
    if (type == 'tri') return 1 - Math.abs(2 * t - 1)
    return 0.5 * (1 - Math.cos(6.283 * t))
  }


  sampler(ch, offset) {return this.resamp.lagrange4(this.buf[ch], offset)}


  wrap(pos, start, len) {
    if (len <= 0) return start
    pos = ((pos - start) % len)
    if (pos < 0) pos += len
    return start + pos
  }


  silence(outs, s) {for (let ch = 0; ch < _CHS_; ch++) outs[ch][s] = 0}


  processGrains(voice, s, gran, out, speed, ratio, _grsize, density, start, len,
      win, jitter, pitchjit, spread) {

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
        grain.pan    = 0.5

        // Randomizations
        if (pitchjit[s]) grain.speed += (Math.random() * 2 - 1) * pitchjit[s]
        if (spread[s]) grain.pan += (Math.random() * 2 - 1) * spread[s] * 0.5
        if (jitter[s]) grain.pos += (Math.random() * 2 - 1) * jitter[s] * len

        grain.pos = this.wrap(grain.pos, start, len)
      }

      if (!grain.active) continue

      // Compute grain sample position with robust wrapping
      let gpos = grain.pos + grain.offset * grain.dir * grain.speed
      gpos = this.wrap(gpos, start, len)

      // Grain envelop window
      const w = this.window(grain.offset / grsize, win)

      // Sample the grain
      for (let ch = 0; ch < _CHS_; ch++) {
        const sample = this.sampler(ch, gpos)
        out[ch][s]  += sample * w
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
    if (this.dirty) {
      this.dirty = false

      // Fractional, and the bucket bounds taken from it: a floored step covers
      // vizRes * step samples, and the plot draws what it is sent across its
      // whole width -- so the waveform came out stretched against the markers,
      // which address [0, recLen).  At 4800 samples that is 17% out.
      const step = this.recLen / this.vizRes

      for (let i = 0; i < this.vizRes; i++) {
        const a = Math.floor(i * step)
        const b = Math.max(a + 1, Math.floor((i + 1) * step))

        for (let ch = 0; ch < _CHS_; ch++)
          this.viz[ch * this.vizRes + i] =
            this.resamp.extreme(this.buf[ch], a, b - a)
      }

      ctx.update(config.state.waveform._index, this.vout)
    }

    // Where each voice is playing.  Every note reads its own position -- its
    // own start, its own speed, its own place in a loop -- so the plot draws a
    // line for each rather than voice 0's and a guess (see VoiceValues).
    this.heads.update(config, ctx, 'position',
      vo => this.recLen ? this.voices[vo].pos / this.recLen : NaN)
  }


  process(inputs, outputs, ctx) {
    if (inputs.reset[0]) {
      for (let vo = 0; vo < ctx.voices.length; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch].fill(0)

      return this.reset()
    }

    const mode    = inputs.mode
    const play    = inputs.play
    const win     = inputs.window
    const repitch = mode == 'repitch'

    // A connected position input takes the play head over: freeze mode, which
    // overrides the gated play modes.
    const frozen   = inputs.position.connected
    const shift    = inputs.freq.connected
    const gateConn = inputs.gate.connected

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
      const ins      = inputs.audio[vo]
      const gate     = inputs.gate[vo]
      const freq     = inputs.freq[vo]
      const rec      = inputs.rec[vo]
      const dub      = inputs.dub[vo]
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
        // Record
        if (0 < rec[s]) {
          this.dirty = true

          const rh = this.recHead
          for (let ch = 0; ch < _CHS_; ch++) {
            const bc = this.buf[ch]
            bc[rh]   = ins[ch][s] + (0 < dub[s] ? bc[rh] : 0)
          }

          this.recHead++
          if (this.len <= this.recHead) this.recHead = 0

          // Track total recorded length (capped at buffer size)
          if (this.recLen < this.len) this.recLen++
        }

        // Playback
        const start = inputs.start[vo][s] * this.recLen
        const end   = Math.max(inputs.end[vo][s] * this.recLen, start)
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
        if (frozen) voice.pos = this.wrap(start + pos[s] * len, start, len)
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
          voice.pos = start + (head.pos < len ? head.pos : len - 1)
        }

        if (repitch)
          for (let ch = 0; ch < _CHS_; ch++)
            outs[ch][s] = this.sampler(ch, voice.pos)

        else
          this.processGrains(voice, s, mode == 'granular', outs, speed, ratio,
            grsize, density, start, len, win, jitter, pitchjit, spread)
      }
    }
  }
}
