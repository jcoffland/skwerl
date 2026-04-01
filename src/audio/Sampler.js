export default class Sampler {
  constructor(ctx, length = 1 << 22) {
    this.len     = length                        // buffer length
    this.mask    = length - 1
    this.nVoices = ctx.voices.length
    this.overlap = 8                             // max grain overlap
    this.rate    = ctx.rate                      // sample rate
    this.vizRes  = 1024                          // viz resolution
    this.xfade   = Math.floor(this.rate * 0.005) // crossfade ms

    // allocate buffers
    this.buf  = Array.from({length: _CHS_}, () => new Float32Array(this.len))
    this.viz  = new Float32Array(this.vizRes * _CHS_)
    this.vout = new Uint8Array(this.viz.buffer)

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
      tgt:   0,      // target
      lp:    0,      // low-pass, filters play head changes
      trig:  1,
      xfade: {       // jump crossfade
        pos: 0,
        val: 0,
        act: false   // active
      },
      grain: Array.from({length: this.overlap}, () => ({
        pos:   0,
        off:   0,
        speed: 1,
        pan:   0.5,
        act:   false, // active
        kill:  false
      }))
    }))
  }


  reset() {
    for (let ch = 0; ch < _CHS_; ch++)
      this.buf[ch].fill(0)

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
        sampler:  {type: 'enum',
          choices: ['cubic', 'lagrange', 'linear', 'raw']},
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


  record(inputs) {
    const rec = inputs.rec[0]
    const dub = inputs.dub[0]

    for (let s = 0; s < _BLOCK_; s++) {
      if (rec[s] <= 0) continue
      this.dirty = true

      const rh = this.recHead
      for (let ch = 0; ch < _CHS_; ch++) {
        const ic = inputs.audio[0][ch]
        const bc = this.buf[ch]
        bc[rh]   = 0 < dub[s] ? bc[rh] + ic[s] : ic[s]
      }

      this.recHead++
      if (this.len <= this.recHead) this.recHead = 0

      // Track total recorded length (capped at buffer size)
      if (this.recLen < this.len) this.recLen++
    }
  }


  lagrange6(buf, offset) {
    const i    = Math.floor(offset)
    const f    = offset - i
    const mask = this.mask // Assuming power-of-two mask for speed

    // 6-point window centered around the fractional gap
    const s0 = buf[(i - 2) & mask]
    const s1 = buf[(i - 1) & mask]
    const s2 = buf[(i + 0) & mask]
    const s3 = buf[(i + 1) & mask]
    const s4 = buf[(i + 2) & mask]
    const s5 = buf[(i + 3) & mask]

    // Pre-calculate offsets
    const f1 = f - 1
    const f2 = f - 2
    const f3 = f - 3
    const f_1 = f + 1
    const f_2 = f + 2

    // Lagrange Basis Functions (Optimized)
    // The denominators are: 5!, 4!*1!, 3!*2!, 2!*3!, 1!*4!, 5!
    const c0 = -(f_1 * f   * f1 * f2 * f3) / 120
    const c1 =  (f_2 * f   * f1 * f2 * f3) / 24
    const c2 = -(f_2 * f_1 * f1 * f2 * f3) / 12
    const c3 =  (f_2 * f_1 * f  * f2 * f3) / 12
    const c4 = -(f_2 * f_1 * f  * f1 * f3) / 24
    const c5 =  (f_2 * f_1 * f  * f1 * f2) / 120

    return s0 * c0 + s1 * c1 + s2 * c2 + s3 * c3 + s4 * c4 + s5 * c5
  }


  lagrange4(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1   = Math.floor(offset) & mask
    const i0   = (i1 - 1) & mask
    const i2   = (i1 + 1) & mask
    const i3   = (i2 + 1) & mask

    const s0   = buf[i0]
    const s1   = buf[i1]
    const s2   = buf[i2]
    const s3   = buf[i3]

    const f1   = frac - 1
    const f2   = frac - 2
    const f3   = frac + 1

    const l0   = frac * f1    * f2 / -6
    const l1   = f3   * f1    * f2 /  2
    const l2   = f3   * frac  * f2 / -2
    const l3   = f3   * frac  * f1 /  6

    return s0 * l0 + s1 * l1 + s2 * l2 + s3 * l3
  }


  cubic(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1 = Math.floor(offset) & mask
    const i0 = (i1 - 1) & mask
    const i2 = (i1 + 1) & mask
    const i3 = (i2 + 1) & mask

    const s0 = buf[i0]
    const s1 = buf[i1]
    const s2 = buf[i2]
    const s3 = buf[i3]

    const v1 = 0.5 * (s2 - s0)
    const v2 = s0 - 2.5 * s1 + 2 * s2 - 0.5 * s3
    const v3 = 0.5 * (s3 - s0) + 1.5 * (s1 - s2)

    return ((v3 * frac + v2) * frac + v1) * frac + s1
  }


  linear(buf, offset) {
    const mask = this.mask
    const frac = offset - Math.floor(offset)

    const i1 = Math.floor(offset) & mask
    const i2 = (i1 + 1) & mask

    const s1 = buf[i1]
    const s2 = buf[i2]

    return s1 + frac * (s2 - s1)
  }


  raw(buf, offset) {return buf[Math.floor(offset) & this.mask]}


  sampler(buf, offset) {return this.lagrange4(buf, offset)}


  _get_sampler(mode) {
    switch (mode) {
    case 'lagrange': return this.lagrange4
    case 'cubic':    return this.cubic
    case 'linear':   return this.linear
    case 'raw':      return this.raw
    default: throw TypeError(`Unknown sampler mode ${mode}`)
    }
  }


  _set_sampler(mode) {this.sampler = this._get_sampler(mode)}



  // Wrap position into [start, start+len) range robustly
  wrapPos(pos, start, len) {
    if (len <= 0) return start
    pos = ((pos - start) % len)
    if (pos < 0) pos += len
    return start + pos
  }


  repitch(voice, out, speed, pos, _start, _end, trigger, freeze) {
    for (let s = 0; s < _BLOCK_; s++) {
      const start = _start[s] * this.recLen
      const end   = Math.max(_end[s] * this.recLen, start)
      const len   = Math.max(0, end - start)

      if (!len) continue

      // Advance the play head
      if (freeze[s]) voice.pos = start + pos[s] * len
      else {
        // trigger jump on falling edge
        if (voice.trig && trigger[s] <= 0) {
          voice.xfade.pos = voice.pos
          voice.xfade.val = 1
          voice.xfade.act = true
          voice.pos       = start
        }

        voice.trig = trigger[s]
        voice.pos += speed[s]
        voice.pos = this.wrapPos(voice.pos, start, len)
      }

      for (let ch = 0; ch < _CHS_; ch++) {
        let sample = this.sampler(this.buf[ch], voice.pos)

        const dist = end - voice.pos

        if (dist < this.xfade && 0 < dist) { // blend loop wrap
          const w = dist / this.xfade
          sample  = sample * w +
            this.sampler(this.buf[ch], start + (this.xfade - dist)) * (1 - w)
        }

        if (voice.xfade.act) { // smoothing jump
          sample = sample * (1 - voice.xfade.val) +
            this.sampler(this.buf[ch], voice.xfade.pos) * voice.xfade.val

          if (ch === _CHS_ - 1) voice.xfade.val -= 0.0078125
          if (voice.xfade.val <= 0)  voice.xfade.act = false
        }

        out[ch][s] = sample
      }
    }
  }


  granular(voice, gran, out, speed, pos, _grsize, density, _start, _end,
      win, jitter, pitchjit, spread, trigger, freeze) {

    for (let ch = 0; ch < _CHS_; ch++)
      out[ch].fill(0)

    for (let s = 0; s < _BLOCK_; s++) {
      const start = _start[s] * this.recLen
      const end   = Math.max(_end[s] * this.recLen, start)
      const len   = Math.max(0, end - start)

      if (!len) continue

      // Advance voice play head
      if (freeze[s]) voice.pos = start + pos[s] * len
      else {
        voice.pos += speed[s]
        voice.pos = this.wrapPos(voice.pos, start, len)
      }

      // Voice trigger
      const trig = 0 < voice.trig && trigger[s] <= 0
      voice.trig = trigger[s]

      // Process grains
      const grsize  = Math.abs(_grsize[s] * this.rate)
      const step    = grsize / this.overlap
      const grcount = Math.max(1, Math.floor(density[s] * this.overlap))

      // Count active grains for amplitude normalization
      let activeCount = 0

      for (let j = 0; j < this.overlap; j++) {
        const grain = voice.grain[j]
        grain.kill  = grcount <= j

        // Restart grains
        const newGrain = grsize <= grain.off || !grain.act
        if (newGrain || trig) {
          if (grain.kill) {
            grain.act = false
            continue
          }

          grain.act   = true
          grain.kill  = false
          grain.pos   = voice.pos + j * step
          grain.off   = newGrain ? 0 : grain.off
          grain.speed = gran ? Math.abs(speed[s]) : 1
          grain.dir   = speed[s] < 0 ? -1 : 1
          grain.pan   = 0.5

          // Randomizations
          if (pitchjit[s]) grain.speed += (Math.random() * 2 - 1) * pitchjit[s]
          if (spread[s]) grain.pan += (Math.random() * 2 - 1) * spread[s] * 0.5
          if (jitter[s]) grain.pos += (Math.random() * 2 - 1) * jitter[s] * len

          grain.pos = this.wrapPos(grain.pos, start, len)
        }

        if (!grain.act) continue

        // Compute grain sample position with robust wrapping
        let gpos = grain.pos + grain.off * grain.dir * grain.speed
        gpos = this.wrapPos(gpos, start, len)

        // Grain envelop window
        const w = this.window(grain.off / grsize, win)

        // Sample the grain
        for (let ch = 0; ch < _CHS_; ch++) {
          const sample = this.sampler(this.buf[ch], gpos)
          out[ch][s]  += sample * w
        }

        activeCount++

        // Advance the grain
        grain.off += gran ? 1 : Math.abs(speed[s])
      }

      // Normalize by active grain count to prevent amplitude blow-up
      // Use sqrt scaling: full density should be roughly unity gain
      if (1 < activeCount) {
        const gain = 1 / Math.sqrt(activeCount)
        for (let ch = 0; ch < _CHS_; ch++)
          out[ch][s] *= gain
      }
    }
  }


  update(config, ctx) {
    if (this.dirty) {
      this.dirty = false
      const step = Math.max(1, Math.floor(this.recLen / this.vizRes))

      for (let ch = 0; ch < _CHS_; ch++)
        for (let i = 0; i < this.vizRes; i++) {
          const start = i * step
          const end   = start + step
          let extreme = 0

          for (let j = start; j < end; j++) {
            const val = this.buf[ch][j]
            if (Math.abs(extreme) < Math.abs(val)) extreme = val
          }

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

    this._set_sampler(inputs.sampler)

    this.record(inputs)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (0 < vo) continue // TODO Only voice 0

      const voice    = this.voices[vo]
      const outs     = outputs.audio[vo]
      const speed    = inputs.speed[vo]
      const pos      = inputs.position[vo]
      const grsize   = inputs.grsize[vo]
      const start    = inputs.start[vo]
      const end      = inputs.end[vo]
      const jitter   = inputs.jitter[vo]
      const pitchjit = inputs.pitchjit[vo]
      const spread   = inputs.spread[vo]
      const trigger  = inputs.trigger[vo]
      const density  = inputs.density[vo]
      const freeze   = inputs.freeze[vo]

      if (mode == 'repitch')
        this.repitch(voice, outs, speed, pos, start, end, trigger, freeze)

      else this.granular(voice, mode == 'granular', outs, speed, pos, grsize,
        density, start, end, win, jitter, pitchjit, spread, trigger, freeze)
    }
  }
}
