import Convolver from '../algo/Convolver.js'
import FracDelay from '../algo/FracDelay.js'

// Reverb by convolution: the audio is run through a recorded impulse response,
// so the space is whatever was recorded rather than whatever a network of
// delays can be tuned to imitate.  The partitioning is in algo/Convolver.js;
// what is here is the impulse itself -- where it comes from, how it is shaped,
// and how a change to it reaches a tail that is already sounding.
//
// The shaping controls carry no port.  Every one of them rebuilds the impulse
// and transforms it again -- a few milliseconds of work -- so a wire that moved
// one per sample could not be honoured and is better not offered.  They are
// still LIVE: a change is built into the convolver's idle slot and crossfaded
// in, which is what lets one be moved while the tail is ringing.
//
// There is no damping or tone control here on purpose.  An FDN needs one
// because its decay is made of feedback; this decay is a recording, and a
// filter after the component is the same thing without a second implementation.

const MAX_PRE  = 0.5       // Seconds of pre-delay
const MAX_SECS = 10        // Longest impulse taken from a file
const SLEW     = 1e-3      // Pre-delay one-pole, as FDNReverb
const VIZ      = 1024      // Columns in the plot
const LN1000   = 6.907755  // ln(1000): the exponent that reaches -60dB


export default class ConvolutionReverb {
  constructor(ctx) {
    this.samples = null      // The file, at the engine's rate
    this.ir      = null      // ...shaped, one array per channel
    this.set     = new Float64Array(5).fill(NaN)   // ...by these settings
    this.dirty   = false
    this.warned  = false

    this.viz  = new Float32Array(VIZ * _CHS_)
    this.vout = new Uint8Array(this.viz.buffer)
    this.wet  = Array.from({length: _CHS_}, () => new Float32Array(_BLOCK_))
    this.send = Array.from({length: _CHS_}, () => new Float32Array(_BLOCK_))

    // One convolver per channel per voice: each carries its own history of the
    // input, which is what a tail IS.  The impulse spectra are the same in all
    // of them, so a wide instance pays for them more than once -- see the help.
    //
    // Each gets a seat of its own so their deep partitions fall on different
    // blocks: left and right doing theirs together doubles the worst block for
    // no reason, and a poly instance would multiply it by the voice count.
    this.voices = Array.from({length: ctx.voices.length}, (_, vo) => ({
      conv: Array.from({length: _CHS_},
        (_, ch) => new Convolver(_BLOCK_, vo * _CHS_ + ch)),
      pre:  Array.from({length: _CHS_},
        () => new FracDelay(MAX_PRE * ctx.rate + 2)),
    }))

    // Blocks since the impulse was built, and how many one takes to change
    // over: the rebuild interval where there is nothing sounding to read it
    // off (see _reshape)
    this.since = 0
    this.span  = this.voices[0]?.conv[0].span ?? 32
  }


  static get config() {
    return {
      cat:    'delay',
      width:  3,
      height: 2,
      resize: {minX: 3, minY: 2, maxX: 20, maxY: 12},

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        mix:   {type: 'signal', min: 0, max: 1, default: 0.3},
        pre:   {
          type:    'signal',
          min:     0,
          max:     MAX_PRE,
          default: 0,
          format:  'duration',
        },
        width: {type: 'signal', min: 0, max: 1, default: 1},

        // Where the impulse is taken from, as a fraction of the file.  These
        // two have no knob: the region dragged across the plot in the panel IS
        // them, which is the only place there is room to place an edge.
        start:   {type: 'scalar', min: 0, max: 1, default: 0},
        end:     {type: 'scalar', min: 0, max: 1, default: 1},

        // No port on either of these: each one rebuilds the impulse, so a wire
        // that moved one per sample could not be honoured
        stretch: {
          type:    'scalar',
          port:    false,
          scale:   'log',
          min:     0.25,
          max:     4,
          default: 1,
        },
        decay:   {
          type:    'scalar',
          port:    false,
          scale:   'log',
          min:     0.05,
          max:     1,
          default: 1,
        },
        reverse: {type: 'scalar', port: false, min: 0, max: 1, default: 0},
      },

      outputs: {audio: {type: 'audio'}},

      // `src` names a library sample; the samples themselves are fetched by
      // MediaResolve and never travel through the command system
      data: {src: null, name: null},

      state: {waveform: {channels: _CHS_}},

      // The impulse across the top, what plays it underneath: the three that
      // can be modulated first, then the three that rebuild it.
      //
      // No `range` here.  It would make the plot take the press for itself, and
      // a readout that swallows the click has nothing to give back -- the
      // region belongs where there is room to place its edges, so the panel
      // adds one and the face stays a display that opens it (see
      // ui/panels/ConvolutionReverb.vue).
      ui: [
        {
          ui:     'waveform',
          state:  'waveform',
          media:  ['sample', 'recording'],
          browse: 'sample',
          l: 0, t: 0, r: 0, b: 0.8
        },

        {ui: 'knob', input: 'mix',     l: 0.0, b: 0, w: 0.6, h: 0.75},
        {ui: 'knob', input: 'pre',     l: 0.6, b: 0, w: 0.6, h: 0.75},
        {ui: 'knob', input: 'width',   l: 1.2, b: 0, w: 0.6, h: 0.75},

        {ui: 'knob', input: 'stretch', l: 1.8, b: 0, w: 0.6, h: 0.75},
        {ui: 'knob', input: 'decay',   l: 2.4, b: 0, w: 0.6, h: 0.75},
        {
          ui:    'button',
          input: 'reverse',
          icon:  'FlipHorizontal',
          l: 3.95, b: 0.2, w: 0.6, h: 0.45
        },
      ],
    }
  }


  // A library sample arrives as channel data already at the engine's rate (see
  // MediaResolve): decoding here would stall the audio thread.  An impulse is
  // small enough to hold whole, so there is no paged form -- one longer than
  // MAX_SECS is cut when it is shaped rather than streamed.
  onEdit(config) {
    const data = config.data ?? {}

    if (data._samples === this.samples) return

    this.samples = data._samples ?? null
    this.set.fill(NaN)       // Forces a rebuild on the next block
    this.since   = this.span  // ...and not one interval after it
  }


  // Trim, stretch, decay, then reverse -- in that order, which is what makes
  // `reverse` the classic swell: the envelope is applied to the impulse as
  // recorded and the result turned around, so the tail grows into the hit
  // instead of decaying away from it.
  _build(inputs, ctx) {
    const src   = this.samples
    const len   = src[0].length
    const lo    = Math.min(inputs.start[0], inputs.end[0])
    const hi    = Math.max(inputs.start[0], inputs.end[0])
    const from  = Math.floor(lo * len)
    const cut   = Math.max(1, Math.ceil(hi * len) - from)
    const step  = 1 / inputs.stretch[0]
    const cap   = Math.floor(MAX_SECS * ctx.rate)
    const n     = Math.min(cap, Math.max(1, Math.round(cut / step)))
    const k     = LN1000 / (inputs.decay[0] * n)
    const out   = []

    if (cap < Math.round(cut / step) && !this.warned) {
      this.warned = true
      ctx.warn(`Convolution Reverb: impulse cut to ${MAX_SECS}s`)
    }

    let energy = 0

    for (let ch = 0; ch < src.length; ch++) {
      const s = src[ch]
      const d = new Float32Array(n)

      for (let i = 0; i < n; i++) {
        // Linear interpolation.  An impulse is noise-like and what is heard of
        // it is its envelope, so nothing here earns a longer kernel -- unlike
        // a delay line's moving read, where the kernel IS the sound.
        const at = from + i * step
        const j  = Math.floor(at)
        const a  = j < len ? s[j] : 0
        const b  = j + 1 < len ? s[j + 1] : 0

        d[i] = (a + (b - a) * (at - j)) * Math.exp(-k * i)
      }

      if (0.5 < inputs.reverse[0]) d.reverse()

      for (let i = 0; i < n; i++) energy += d[i] * d[i]
      out.push(d)
    }

    // Unit energy per channel, so changing impulse -- or shortening one --
    // does not change how loud the send is.  For a noise-like input the
    // output's RMS is the input's times the root of this sum, so holding it at
    // 1 holds the level: the one thing a crossfade cannot smooth over is the
    // two sides sitting at different levels to begin with.
    const g = energy ? 1 / Math.sqrt(energy / src.length) : 0
    for (const d of out) for (let i = 0; i < n; i++) d[i] *= g

    return out
  }


  // Rebuild when a setting has moved, and never while the last change is still
  // working its way out through the stages: each holds one impulse and one
  // replacement, and a third would have nowhere to go.  So a knob swept across
  // its range is heard as a run of changeovers, one per longest partition,
  // rather than as a rebuild per block -- which would cost more than the audio
  // does and still sound worse.
  _reshape(inputs, ctx) {
    const set = this.set

    this.since++
    if (!this.samples) return

    if (set[0] == inputs.start[0]   && set[1] == inputs.end[0] &&
      set[2] == inputs.stretch[0]   && set[3] == inputs.decay[0] &&
      set[4] == inputs.reverse[0]) return

    // Only a convolver that is RUNNING can enforce that: one with no voice on
    // it, or one that has gone idle, runs no stages and so never reports busy.
    // Where none of them is running the same interval is counted out instead --
    // the panel still redraws as a region is dragged over a stopped transport,
    // and it costs one rebuild per changeover rather than one per block.
    let running = false

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (const c of this.voices[vo].conv) {
        if (c.busy) return
        if (!c.idle) running = true
      }
    }

    if (!running && this.ir && this.since < this.span) return

    this.since = 0
    set[0] = inputs.start[0]
    set[1] = inputs.end[0]
    set[2] = inputs.stretch[0]
    set[3] = inputs.decay[0]
    set[4] = inputs.reverse[0]

    this.ir    = this._build(inputs, ctx)
    this.dirty = true

    // A mono impulse is used for both channels.  How the changeover is made is
    // the convolver's business: each of its stages ramps across a seam of its
    // own, so the early reflections change at once and the late tail follows a
    // few tens of milliseconds behind (see Convolver._runStage).
    for (const v of this.voices)
      for (let ch = 0; ch < _CHS_; ch++)
        v.conv[ch].setIR(this.ir[ch] ?? this.ir[0])
  }


  update(config, ctx) {
    if (!this.dirty) return
    this.dirty = false

    const n = this.ir?.[0]?.length ?? 0
    this.viz.fill(0)

    if (n) {
      const bucket = n / VIZ
      let peak = 0

      for (let ch = 0; ch < _CHS_; ch++) {
        const d = this.ir[ch] ?? this.ir[0]

        for (let x = 0; x < VIZ; x++) {
          // A column ends where the impulse's own scale says it does, and
          // covers at least one sample: an impulse shorter than the plot is
          // wide would otherwise draw as a comb of gaps
          const at = Math.floor(x * bucket)
          const to = Math.min(n, Math.max(at + 1, Math.floor((x + 1) * bucket)))
          let v = 0

          for (let i = at; i < to; i++)
            if (Math.abs(v) < Math.abs(d[i])) v = d[i]

          this.viz[ch * VIZ + x] = v
          peak = Math.max(peak, Math.abs(v))
        }
      }

      // Drawn against its own peak: the impulse is normalized for level, not
      // for height, and one that decays to nothing is a flat line otherwise
      if (peak) for (let i = 0; i < this.viz.length; i++) this.viz[i] /= peak
    }

    ctx.update(config.state.waveform._index, this.vout)
  }


  process(inputs, outputs, ctx) {
    this._reshape(inputs, ctx)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = this.voices[vo]

      // A tail cannot outlive its voice: an inactive voice's output is not read
      // downstream, so keeping one running would only leak into the next note
      if (!ctx.voices[vo].active) {
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.conv[ch].reset()
          voice.pre[ch].reset()
        }

        continue
      }

      // A delay line cannot read closer than 3 samples to its write head (see
      // FracDelay.MIN), so routing through one at a pre-delay of nothing would
      // put the wet path 3 samples behind the dry and comb it -- a notch at
      // 8kHz on the default setting.  Zero is therefore the line's bypass and
      // not its bottom.  It is still written and still slewing while bypassed,
      // so coming back off zero reads audio rather than what was left there.
      const delayed = 0 < inputs.pre[vo][0]

      // The pre-delay is read per sample so it can be modulated; the convolver
      // takes a block at a time, so what it is given is built first
      for (let ch = 0; ch < _CHS_; ch++) {
        const pre  = voice.pre[ch]
        const src  = inputs.audio[vo][ch]
        const send = this.send[ch]

        for (let s = 0; s < _BLOCK_; s++) {
          const held = pre.read(inputs.pre[vo][s] * ctx.rate, SLEW)
          pre.write(src[s])
          send[s] = delayed ? held : src[s]
        }

        voice.conv[ch].process(send, this.wet[ch])
      }

      for (let s = 0; s < _BLOCK_; s++) {
        const mix   = inputs.mix[vo][s]
        const width = inputs.width[vo][s]
        const same  = width * 0.5 + 0.5
        const cross = (1 - width) * 0.5

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry = inputs.audio[vo][ch][s]
          const wet = this.wet[ch][s] * same + this.wet[ch ^ 1][s] * cross

          outputs.audio[vo][ch][s] = dry + (wet - dry) * mix
        }
      }
    }
  }
}
