// Waveshaper: the signal-generation half of an oscillator.  Reads a stereo
// phase bus (0..1 per voice/channel) and shapes it into audio.  The polyBLEP
// increment is derived from the phase signal itself, so no freq input is
// needed.  Pair with a phase producer (PhaseGen, SyncPhase).
//
// Unison stacks up to MAX detuned copies, off exactly the layout the Wavetable
// stacks its lanes from (algo/unison.js): same detune fan, same pan law, same
// start phases, same drift, same walk onto a lane count that moves.  What
// differs is only how a lane is READ -- an analytic waveform here, a pyramid
// of frames there -- so nothing about the stack itself is decided twice.
//
// A lane carries its own phase accumulator, and those have to be told when the
// phase producer restarts: the signal cannot say, a reset from 0.9 to 0.0
// being indistinguishable from a normal 0.1 increment.  So `gate` (wire it
// alongside PhaseGen's) resyncs the stack on its rising edge, and a backwards
// jump of more than half a cycle is caught as well.

import VoicePlot from '../engine/VoicePlot.js'
import UnisonStack, {MAX, lanesFor, unisonPorts} from '../algo/unison.js'


const TAU = Math.PI * 2

// Modes as numbers, as the filter cascade does it: the stack reads one per
// lane per sample, and a string compare there costs more than the whole of the
// arithmetic around it
const SINE = 0, TRIANGLE = 1, SAW = 2, SQUARE = 3
const MODE = {sine: SINE, triangle: TRIANGLE, saw: SAW, square: SQUARE}

// The drawn cycle, which only has to survive a plot a couple of grid cells
// wide -- one per voice now, so it pays for itself sixteen times over
const SIGNAL_SIZE = 256

const pWrap = p => p - Math.floor(p)

export default class Waveshaper {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.lastPhase = new Float64Array(nv * _CHS_) // prev phase

    // The drawn cycle, per voice: pw and the two switches can be modulated, so
    // voices need not agree on the shape (see VoicePlot)
    this.plot = new VoicePlot(nv, SIGNAL_SIZE, 3)
    this.pars = new Float32Array(3)

    this.uni    = new UnisonStack(nv, ctx.rate)
    this.uphase = new Float64Array(nv * _CHS_ * MAX)  // one per lane
    this.lastDt = new Float64Array(nv * _CHS_)        // prev increment
    this.lastGate = new Float32Array(nv)

    // Per-block scratch: gate edges, master phase, increment, resync points,
    // and the accumulator the lanes are summed into.  f64 so summing 63 lanes
    // does not round on every add.
    this.gbuf = new Uint8Array(_BLOCK_)
    this.pbuf = new Float64Array(_BLOCK_)
    this.dbuf = new Float64Array(_BLOCK_)
    this.rst  = new Uint8Array(_BLOCK_)
    this.acc  = new Float64Array(_BLOCK_)
  }


  static get config() {
    return {
      name:   'Waveshaper',
      cat:    'oscillator',
      width:  4,
      height: 2,
      resize: {minX: 4, maxX: 12, minY: 2, maxY: 8},
      inputs: {
        phase: {type: 'audio'},
        pm:    {type: 'signal'},
        gate:  {type: 'signal'},

        pw: {
          type:    'scalar',
          scale:   'linear',
          min:     0.01,
          max:     0.99,
          default: 0.5,
        },

        ...unisonPorts(),

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},

        mode: {
          type:    'enum',
          choices: ['sine', 'triangle', 'saw', 'square'],
        },
      },

      outputs: {signal: {type: 'audio'}},
      state:   {wave: {}},

      // `pw` keeps the `width` label it always had, and the stack's own width
      // control sits with the rest of the stack: two knobs called width would
      // be one knob called the wrong thing
      ui: [
        {state: 'wave', ui: 'sigplot', l: 0, t: 0, w: 2, h: 1.3},

        {input: 'pw',       ui: 'knob', label: 'width',
          l: 2, t: 0, w: 0.66, h: 0.65},
        {input: 'unison',   ui: 'knob', l: 2.67, t: 0, w: 0.66, h: 0.65},
        {input: 'detune',   ui: 'knob', l: 3.34, t: 0, w: 0.66, h: 0.65},
        {input: 'drift',    ui: 'knob', l: 2, t: 0.68, w: 0.66, h: 0.65},
        {input: 'width',    ui: 'knob', label: 'spread',
          l: 2.67, t: 0.68, w: 0.66, h: 0.65},
        {input: 'phspread', ui: 'knob', label: 'phase',
          l: 3.34, t: 0.68, w: 0.66, h: 0.65},

        {input: 'mode',   ui: 'select', l: 0, t: 1.38, w: 0.95, h: 0.3},
        {input: 'spread', ui: 'select', l: 1.0, t: 1.38, w: 0.95, h: 0.3},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar',
          l: 2.05, t: 1.38, w: 0.6, h: 0.3},
        {input: 'smooth',  ui: 'button', icon: 'Smooth',
          l: 2.7, t: 1.38, w: 0.6, h: 0.3},
      ]
    }
  }


  update(config, ctx) {
    const ins = this.ins
    if (!ins) return

    // One enum for the whole component, so a change to it is a change to every
    // voice's curve
    if (this.lastMode != ins.mode) {
      this.lastMode = ins.mode
      this.plot.reset()
    }

    const mode = ins.mode
    const step = 1 / (SIGNAL_SIZE - 1)
    const pars = this.pars

    this.plot.update(config, ctx, 'wave',
      vo => {
        pars[0] = ins.bipolar[vo]
        pars[1] = ins.pw[vo]
        pars[2] = ins.smooth[vo]
        return pars
      },

      (curve, vo) => {
        const bp = 0 < ins.bipolar[vo]
        const pw = ins.pw[vo]
        const sm = 0 < ins.smooth[vo]

        for (let i = 0; i < SIGNAL_SIZE; i++)
          curve[i] = this.sample(mode, i * step, bp, pw, sm, step)
      })
  }


  // `mode` is a string on the way in and a NUMBER in the stack's inner loop
  // (see MODE): switching on a string is most of what a lane costs, exactly as
  // it is in the filter cascade.  Measured, numbering the modes took a 63-lane
  // stack from 4.5% of a core a voice to 2.6%.
  //
  // The Wavetable's SIMD kernel does its own 63 lanes in 1.1%, so a kernel for
  // this reader would still be worth about 1.5% a voice at full unison -- and
  // nothing below it, a 15-lane stack being 0.8% here already.
  _sample(mode, phase, width, smooth, dt) {
    switch (typeof mode == 'number' ? mode : MODE[mode]) {
    case SINE:     return Math.sin(phase * TAU)
    case TRIANGLE: return 1 - 4 * Math.abs(phase - 0.5)


    case SAW: {
      let out = 2 * phase - 1
      if (smooth) out -= polyBlep(phase, dt)
      return out
    }

    case SQUARE: {
      let out = phase < width ? -1 : 1

      if (smooth) {
        out -= polyBlep(phase, dt)
        out += polyBlep(pWrap(phase - width + 1), dt)
      }

      return out
    }
    }
  }


  sample(mode, phase, bipolar, width, smooth, dt) {
    const s = this._sample(mode, phase, width, smooth, dt)
    return bipolar ? s : (s * 0.5 + 0.5)
  }


  // Gate edges for a voice, once ahead of the per-channel passes
  edges(vo, gate) {
    let lg = this.lastGate[vo]

    for (let s = 0; s < _BLOCK_; s++) {
      this.gbuf[s] = 0 < gate[s] && lg <= 0 ? 1 : 0
      lg = gate[s]
    }

    this.lastGate[vo] = lg
  }


  // The master phase and its increment, per sample.  At a restart the
  // difference isn't a rate at all -- hold the last one and mark the sample,
  // which is where the stack resyncs.
  increments(pi, pch, pm) {
    let lp   = this.lastPhase[pi]
    let held = this.lastDt[pi]

    for (let s = 0; s < _BLOCK_; s++) {
      const p = pWrap(pch[s] + pm[s])
      let dt  = p - lp
      if (dt < 0) dt += 1
      lp = p

      if (this.gbuf[s] || 0.5 < dt) {
        dt = held
        this.rst[s] = 1

      } else {
        this.rst[s] = 0
        held = dt
      }

      this.pbuf[s] = p
      this.dbuf[s] = dt
    }

    this.lastPhase[pi] = lp
    this.lastDt[pi]    = held
  }


  // One channel's stack, summed into `acc`.
  //
  // BIPOLAR whatever the port says, with the unipolar shift applied once at
  // the end: shifting each lane to 0..1 first sums n DC offsets as well as n
  // waveforms, which is a stack whose output never leaves the top half of the
  // range (see emit, and the Wavetable, which does the same).
  //
  // Each lane's polyBLEP gets its OWN increment -- the master's times the
  // lane's ratio -- because that is the rate its edges are moving at.  Sizing
  // every lane's residual off the undetuned increment leaves the outer lanes
  // of a wide stack with a correction that does not match their own slope.
  stack(vo, ch, out, lay, mode, bipolar, pw, smooth) {
    const md  = MODE[mode] ?? SINE
    const pi  = vo * _CHS_ + ch
    const acc = this.acc
    acc.fill(0)

    for (let u = 0; u < lay.en; u++) {
      const ratio = lay.ratio[u]
      const off   = lay.off[u]
      const g     = (ch & 1) ? lay.er[u] : lay.eg[u]
      const ui    = pi * MAX + u
      let uph     = this.uphase[ui]

      for (let s = 0; s < _BLOCK_; s++) {
        const dt = this.dbuf[s] * ratio

        // A restart puts every lane back on the master's phase -- the stack is
        // one note, and lanes that kept their own offsets through a hard sync
        // would be a chord that survived it
        uph = this.rst[s] ? this.pbuf[s] : pWrap(uph + dt)

        acc[s] += this._sample(md, pWrap(uph + off), pw,
          smooth, dt < 0.5 ? dt : 0) * g
      }

      this.uphase[ui] = uph
    }

    if (bipolar) for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s]
    else for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s] * 0.5 + 0.5
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode

    // What update() draws from.  The buffers are this component's own, so
    // holding them costs nothing and they read current: the block's transfers
    // have already refilled them by the time an update runs.
    this.ins = inputs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bipolar = 0 < inputs.bipolar[vo]
      const pw      = inputs.pw[vo]
      const smooth  = 0 < inputs.smooth[vo]
      const phase   = inputs.phase[vo]

      const lay = this.uni.layout(vo, lanesFor(inputs.unison[vo]),
        inputs.detune[vo], inputs.spread, inputs.width[vo],
        inputs.phspread[vo])

      this.uni.drift(vo, lay, inputs.drift[vo], ctx.rate)

      if (0 <= lay.grew) {
        for (let ch = 0; ch < _CHS_; ch++)
          this.uni.seedGrown(lay, this.uphase, (vo * _CHS_ + ch) * MAX)

        lay.grew = -1
      }

      // A stack of one is the plain reader below, untouched: lane 0 is at
      // unity in both channels with no phase offset, so the two agree exactly
      // -- and this way an oscillator that never touches unison costs nothing
      // for having the option.
      if (1 < lay.en) {
        this.edges(vo, inputs.gate[vo])

        for (let ch = 0; ch < _CHS_; ch++) {
          this.increments(vo * _CHS_ + ch, phase[ch], inputs.pm[vo])
          this.stack(vo, ch, outputs.signal[vo][ch], lay, mode, bipolar, pw,
            smooth)
        }

        continue
      }

      for (let ch = 0; ch < _CHS_; ch++) {
        const pch = phase[ch]
        const out = outputs.signal[vo][ch]
        let lp    = this.lastPhase[vo * _CHS_ + ch]

        for (let s = 0; s < _BLOCK_; s++) {
          const p = pWrap(pch[s] + inputs.pm[vo][s])

          // The increment, for the polyBLEP.  More than half a cycle of it is
          // not a rate: it is a restart or a hard sync, and taking it as one
          // sizes the residual off a jump -- a saw reset from 0.2 reads 0
          // instead of -1, which is half of full scale in one sample.  Nothing
          // to correct at a jump that was not a band-limited edge anyway, so
          // that sample goes through raw (see Wavetable, which resyncs).
          const step = pWrap(p - lp)
          const dt   = step < 0.5 ? step : 0
          lp         = p
          out[s]     = this.sample(mode, p, bipolar, pw, smooth, dt)
        }

        this.lastPhase[vo * _CHS_ + ch] = lp
      }
    }
  }
}


// PolyBLEP residual for antialiased discontinuities
function polyBlep(t, dt) {
  if (dt <= 0) return 0

  if (t < dt) {
    const n = t / dt
    return n + n - n * n - 1
  }

  if (1 - dt < t) {
    const n = (t - 1) / dt
    return n * n + n + n + 1
  }

  return 0
}
