import FastResample from '../algo/FastResample.js'


export default class Sampler {
  constructor(ctx, length = 1 << 22) {
    this.len       = length                        // buffer length
    this.nVoices   = ctx.voices.length
    this.maxGrains = 8
    this.rate      = ctx.rate                      // sample rate
    this.vizRes    = 1024                          // viz resolution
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

    // voice state objects
    this.voices = Array.from({length: this.nVoices}, () => ({
      pos:   0,
      last:  undefined,
      trig:  1,
      grain: Array.from({length: this.maxGrains}, () => ({
        pos:    0,
        offset: 0,
        speed:  1,
        pan:    0.5,
        active: false,
        kill:   false
      }))
    }))
  }


  reset() {
    this._buf.fill(0)
    this.viz.fill(0)
    this.init()
  }


  static get config() {
    return {
      cat:     'fx',
      sink:   true,
      width:  5,
      height: 4,
      resize: {minX: 5, maxX: 20, minY: 4, maxY: 12},

      inputs: {
        audio:    {type: 'audio', bypass: 'audio'},
        mode:     {type: 'enum', choices: ['repitch', 'granular', 'stretch']},
        window:   {type: 'enum', choices: ['hann', 'tri']},
        speed:    {type: 'signal', min: -4,   max: 4, default: 1},
        position: {type: 'signal', min: 0,    max: 1, default: 0},
        grsize:   {type: 'signal', min: 0.01, max: 1, default: 0.1},
        density:  {type: 'signal', min: 0,    max: 1, default: 1},
        start:    {type: 'signal', min: 0,    max: 1, default: 0},
        end:      {type: 'signal', min: 0,    max: 1, default: 1},
        jitter:   {type: 'signal', min: 0,    max: 1, default: 0},
        pitchjit: {type: 'signal', min: 0,    max: 1, default: 0},
        spread:   {type: 'signal', min: 0,    max: 1, default: 0},
        trigger:  {type: 'signal'},
        rec:      {type: 'signal'},
        dub:      {type: 'signal'},
        freeze:   {type: 'signal'},
        reset:    {type: 'scalar'},
      },

      outputs: {audio: {type: 'audio'}},

      state:   {
        waveform: {channels: 2},
        position: {},
      },

      ui: [
        // Main display
        {
          ui:    'waveform',
          state: 'waveform',
          markers: [
            {input: 'start',    vertical: true, color: '#0f0'},
            {input: 'end',      vertical: true, color: '#f00'},
            {state: 'position', vertical: true, color: '#fff'},
          ],
          x: 0.75, y: 0, w: -1.5, h: -0.5
        },

        // Left column
        {ui: 'knob',     input: 'speed',    x: 0, y: 0.00, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'position', x: 0, y: 0.75, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'start',    x: 0, y: 1.50, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'end',      x: 0, y: 2.25, w: 0.75, h: 0.75},

        // Right column
        {ui: 'knob',     input: 'grsize',   x: -1, y: 0.00, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'density',  x: -1, y: 0.75, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'jitter',   x: -1, y: 1.50, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'pitchjit', x: -1, y: 2.25, w: 0.75, h: 0.75},
        {ui: 'knob',     input: 'spread',   x: -1, y: 3.00, w: 0.75, h: 0.75},

        // Bottom row
        {ui: 'select',   input: 'mode',     x: 0, y: -1, h: 0.5},
        {
          ui:    'button',
          input: 'rec',
          icon:  'record',
          label: 'REC',
          x: 1.15, y: -1, h: 0.5
        },
        {
          ui:    'button',
          input: 'dub',
          icon:  'dub',
          label: 'DUB',
          x: 2.15, y: -1, h: 0.5
        },
        {
          ui:    'button',
          input: 'freeze',
          icon:  'snowflake',
          x: 3.25, y: -1, w: 0.5, h: 0.5
        },
        {
          ui:    'button',
          input: 'reset',
          icon:  'RotateCcw',
          momentary: true,
          x: 3.75, y: -1, w: 0.5, h: 0.5
        },
      ],
    }
  }


  window(t, type) {
    if (type == 'tri') return 1 - Math.abs(2 * t - 1)
    return 0.5 * (1 - Math.cos(6.283 * t))
  }


  sampler(ch, offset) {return this.resamp.lagrange4(this.buf[ch], offset)}


  // Wrap position into [start, start+len) range robustly
  wrapPos(pos, start, len) {
    if (len <= 0) return start
    pos = ((pos - start) % len)
    if (pos < 0) pos += len
    return start + pos
  }


  processGrains(voice, gran, out, speed, _grsize, density, start, len,
      win, jitter, pitchjit, spread, trigger) {

    const grsize  = Math.abs(_grsize[s] * this.rate)
    const step    = grsize / this.maxGrains
    const grcount = Math.max(1, Math.floor(density[s] * this.maxGrains))

    // Count active grains for amplitude normalization
    let activeCount = 0

    for (let ch = 0; ch < _CHS_; ch++)
      out[ch][s] = 0

    for (let j = 0; j < this.maxGrains; j++) {
      const grain = voice.grain[j]
      grain.kill  = grcount <= j

      // Restart grains
      const newGrain = grsize <= grain.offset || !grain.active
      if (newGrain || trigger) {
        if (grain.kill) {
          grain.active = false
          continue
        }

        grain.active = true
        grain.kill   = false
        grain.pos    = voice.pos + j * step
        grain.offset = newGrain ? 0 : grain.offset
        grain.speed  = gran ? Math.abs(speed[s]) : 1
        grain.dir    = speed[s] < 0 ? -1 : 1
        grain.pan    = 0.5

        // Randomizations
        if (pitchjit[s]) grain.speed += (Math.random() * 2 - 1) * pitchjit[s]
        if (spread[s]) grain.pan += (Math.random() * 2 - 1) * spread[s] * 0.5
        if (jitter[s]) grain.pos += (Math.random() * 2 - 1) * jitter[s] * len

        grain.pos = this.wrapPos(grain.pos, start, len)
      }

      if (!grain.active) continue

      // Compute grain sample position with robust wrapping
      let gpos = grain.pos + grain.offset * grain.dir * grain.speed
      gpos = this.wrapPos(gpos, start, len)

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
      const step = Math.max(1, Math.floor(this.recLen / this.vizRes))

      for (let ch = 0; ch < _CHS_; ch++)
        for (let i = 0; i < this.vizRes; i++) {
          const extreme = this.resamp.extreme(this.buf[ch], i * step, step)
          this.viz[ch * this.vizRes + i] = extreme
        }

      ctx.update(config.state.waveform._index, this.vout)
    }

    const voice = this.voices[0]
    if (voice.pos != voice.last) {
      voice.last = voice.pos
      ctx.update(config.state.position._index, voice.pos / this.recLen)
    }
  }


  process(inputs, outputs, ctx) {
    if (inputs.reset[0]) {
      for (let vo = 0; vo < ctx.voices.length; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch].fill(0)

      return this.reset()
    }

    const mode = inputs.mode
    const win  = inputs.window

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (0 < vo) continue // TODO Only voice 0

      const voice    = this.voices[vo]
      const outs     = outputs.audio[vo]
      const ins      = inputs.audio[vo]
      const rec      = inputs.rec[vo]
      const dub      = inputs.dub[vo]
      const speed    = inputs.speed[vo]
      const pos      = inputs.position[vo]
      const grsize   = inputs.grsize[vo]
      const jitter   = inputs.jitter[vo]
      const pitchjit = inputs.pitchjit[vo]
      const spread   = inputs.spread[vo]
      const trigger  = inputs.trigger[vo]
      const density  = inputs.density[vo]
      const freeze   = inputs.freeze[vo]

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

        if (!len) continue

        // Trigger on rising edge
        const trig = voice.trig <= 0 && 0 < trigger[s]
        voice.trig = trigger[s]

        // Advance play head
        if (freeze[s]) voice.pos = start + pos[s] * len
        else if (trig) voice.pos = start
        else voice.pos += speed[s]
        voice.pos = this.wrapPos(voice.pos, start, len)

        if (mode == 'repitch')
          for (let ch = 0; ch < _CHS_; ch++)
            outs[ch][s] = this.sampler(ch, voice.pos)

        else
          this.processGrains(voice, mode == 'granular', outs, speed, grsize,
            density, start, len, win, jitter, pitchjit, spread, trig)
      }
    }
  }
}
