export default class Sampler {
  constructor(ctx, length = 1 << 22) {
    this.len     = length                        // buffer length
    this.mask    = length - 1
    this.chs     = ctx.channels
    this.overlap = 8                             // max grain overlap
    this.rate    = ctx.rate                      // sample rate
    this.vizRes  = 1024                          // viz resolution
    this.xfade   = Math.floor(this.rate * 0.005) // crossfade ms
    this.recHead = 0                             // record head
    this.recLen  = 0                             // max record length

    // allocate buffers
    this.buf  = Array.from({length: this.chs}, () => new Float32Array(this.len))
    this.viz  = new Float32Array(this.vizRes * this.chs)
    this.vout = new Uint8Array(this.viz.buffer)

    // voice state objects
    this.voices = Array.from({length: ctx.voices}, () => ({
      pos:   0,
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


  static get config() {
    return {
      sink:   true,
      width:  6,
      height: 3,
      resize: {minX: 4, maxX: 20, minY: 2, maxY: 12},

      inputs: {
        audio:    {type: 'audio'},
        mode:     {type: 'enum', choices: ['repitch', 'granular', 'stretch']},
        window:   {type: 'enum', choices: ['hann', 'tri']},
        speed:    {type: 'signal', ui: 'knob', min: -4,   max: 4, default: 1},
        position: {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 0},
        grsize:   {type: 'signal', ui: 'knob', min: 0.01, max: 1, default: 0.1},
        density:  {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 1},
        start:    {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 0},
        end:      {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 1},
        jitter:   {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 0},
        pitchjit: {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 0},
        spread:   {type: 'signal', ui: 'knob', min: 0,    max: 1, default: 0},
        trigger:  {type: 'signal'},
        rec:      {type: 'signal'}, // audio-rate record gate
        dub:      {type: 'signal'}, // audio-rate dub gate
        freeze:   {type: 'signal'}, // enabled position input instead of speed
      },

      outputs: {audio: {type: 'audio'}},


      state:   {
        waveform: {ui: 'waveform', channels: 2}
      },
    }
  }


  window(t, type) {
    if (type == 'tri') return 1 - Math.abs(2 * t - 1)
    return 0.5 * (1 - Math.cos(6.283 * t))
  }


  record(inputs) {
    const rec = inputs.rec[0]
    const dub = inputs.dub[0]

    for (let s = 0; s < 128; s++) {
      if (rec[s] <= 0) continue

      const rh = this.recHead++
      for (let ch = 0; ch < this.chs; ch++) {
        const ic = inputs.audio[0][ch]
        const bc = this.buf[ch]
        bc[rh]   = 0 < dub[s] ? bc[rh] + ic[s] : ic[s]
      }

      if (this.len <= this.recHead) this.recHead = 0
      this.recLen = Math.max(this.recLen, this.recHead)
      if (this.len <= this.recLen) this.recLen = this.len
    }
  }


  /*lagrange6(buf, offset) {
    const i   = Math.floor(offset)
    const f   = offset - i + 1e-18
    const i0  = (i - 2 + this.len) % this.len
    const i1  = (i - 1 + this.len) % this.len
    const i2  = i % this.len, i3 = (i + 1) % this.len
    const i4  = (i + 2) % this.len
    const i5  = (i + 3) % this.len
    const y0  = buf[i0]
    const y1  = buf[i1]
    const y2  = buf[i2]
    const y3  = buf[i3]
    const y4  = buf[i4]
    const y5  = buf[i5]
    const f1  = f - 1
    const f2  = f - 2
    const f3  = f - 3
    const f4  = f - 4
    const f_1 = f + 1
    const p   = f * f1 * f2 * f3 * f4
    const c0  = -p / (120 * f)
    const c1  =  (f_1 * f1 * f2 * f3 * f4) * 0.041666666
    const c2  = -(f_1 * f  * f2 * f3 * f4) * 0.083333333
    const c3  =  (f_1 * f  * f1 * f3 * f4) * 0.083333333
    const c4  = -(f_1 * f  * f1 * f2 * f4) * 0.041666666
    const c5  =  (f_1 * f  * f1 * f2 * f3) * 0.008333333

    return y0 * c0 + y1 * c1 + y2 * c2 + y3 * c3 + y4 * c4 + y5 * c5
  }*/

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
    const i2   = (i1 + 1) & mask
    const i0   = (i1 - 1) & mask
    const i3   = (i2 + 1) & mask

    const s1   = buf[i1]
    const s2   = buf[i2]
    const s0   = buf[i0]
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


  lagrange(buf, offset) {return this.lagrange4(buf, offset)}


  repitch(voice, out, speed, pos, _start, _end, trigger, freeze) {
    for (let s = 0; s < 128; s++) {
      const start = Math.min(_start[s] * this.len, this.recLen)
      const end   = Math.min(_end[s]   * this.len, this.recLen)
      const len   = Math.max(1, end - start)

      // Advance the play head
      if (freeze[s]) voice.pos = start + pos[s] * len
      else {
        // trigger jump on falling edge
        if (voice.trig && trigger[s] <= 0) {
          voice.xfade.pos = voice.pos
          voice.xfade.val = 1
          voice.xfade.act = true
          voice.pos       = start + pos[s] * len
        }

        voice.trig = trigger[s]
        voice.tgt += (pos[s] - voice.tgt) * 0.05

        if (0.001 < Math.abs(voice.tgt - voice.lp))
          voice.pos = start + voice.tgt * len
        else voice.pos += speed[s]
        if (end <= voice.pos)  voice.pos -= len
        if (voice.pos < start) voice.pos += len

        voice.lp = voice.tgt
      }

      for (let ch = 0; ch < this.chs; ch++) {
        let sample = this.lagrange(this.buf[ch], voice.pos)
        const dist = end - voice.pos

        if (dist < this.xfade && 0 < dist) { // blend loop wrap
          const w = dist / this.xfade
          sample  = sample * w +
            this.lagrange(this.buf[ch], start + (this.xfade - dist)) * (1 - w)
        }

        if (voice.xfade.act) { // smoothing jump
          sample = sample * (1 - voice.xfade.val) +
            this.lagrange(this.buf[ch], voice.xfade.pos) * voice.xfade.val

          if (ch === this.chs - 1) voice.xfade.val -= 0.0078125
          if (voice.xfade.val <= 0)  voice.xfade.act = false
        }

        out[ch][s] = sample
      }
    }
  }


  granular(voice, gran, out, speed, pos, _grsize, density, _start, _end,
      win, jitter, pitchjit, spread, trigger, freeze) {

    for (let ch = 0; ch < this.chs; ch++)
      out[ch].fill(0)

    for (let s = 0; s < 128; s++) {
      const start = _start[s] * this.recLen
      const end   = Math.max(_end[s] * this.recLen, start)
      const len   = Math.max(0, end - start)

      if (!len) continue

      // Advance voice play head
      if (freeze[s]) voice.pos = start + pos[s] * len
      else {
        voice.pos += speed[s]
        if (end <= voice.pos)  voice.pos -= len
        if (voice.pos < start) voice.pos += len
      }

      // Voice trigger
      const trig = 0 < voice.trig && trigger[s] <= 0
      voice.trig = trigger[s]

      // Process grains
      const grsize  = Math.abs(_grsize[s] * this.rate)
      const step    = grsize / this.overlap
      const grcount = Math.max(1, Math.floor(density[s] * this.overlap))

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

          if (end <= grain.pos)  grain.pos -= len
          if (grain.pos < start) grain.pos += len
        }

        // Compute grain sample position
        let gpos = grain.pos + grain.off * grain.dir * grain.speed
        if (end <= gpos)  gpos -= len
        if (gpos < start) gpos += len

        // Sample the grain
        const w = this.window(grain.off / grsize, win)

        for (let ch = 0; ch < this.chs; ch++) {
          const sample = this.lagrange(this.buf[ch], gpos)
          out[ch][s]  += sample * w * (ch & 1 ? grain.pan : 1 - grain.pan)
        }

        // Advance the grain
        grain.off += gran ? 1 : Math.abs(speed[s])
      }
    }
  }


  update(config, ctx) {
    const step = Math.max(1, Math.floor(this.recLen / this.vizRes))

    for (let ch = 0; ch < this.chs; ch++)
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


  process(inputs, outputs, ctx) {
    const mode   = inputs.mode
    const win    = inputs.window

    this.record(inputs)

    for (let vo = 0; vo < ctx.voices; vo++) {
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
