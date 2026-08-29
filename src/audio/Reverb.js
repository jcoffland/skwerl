import MultiDelay    from '../algo/MultiDelay.js'
import AllpassFilter from '../algo/AllpassFilter.js'
import {makeVector}  from '../algo/util.js'

const apFreqs = [400, 600, 800, 1000, 1200, 1400]


export default class Reverb {
  constructor(ctx) {
    const maxTaps = 4
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = {
        md:     new MultiDelay(2.5, maxTaps, ctx.rate),
        in:     makeVector(_CHS_, _BLOCK_),
        out:    makeVector(maxTaps, _CHS_, _BLOCK_),
        delay:  makeVector(maxTaps, _CHS_, _BLOCK_),
        feedbk: makeVector(maxTaps, _CHS_, _BLOCK_),
        pong:   makeVector(maxTaps, _BLOCK_),
        // Spring dispersion filters
        allpass: Array.from({length: _CHS_},
          () => new AllpassFilter(6, false, ctx.rate)),
        lfo:    0,
        // `reverse` only: the window phase, and the two heads' crossfade.
        // Written and read in that mode alone, so what another mode leaves in
        // it does not matter.
        rev:    0,
        rgain:  makeVector(2, _BLOCK_),
      }
    }
  }


  static get config() {
    return {
      cat:    'delay',
      width:  2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        mode:  {
          type:    'enum',
          choices: ['ambient', 'hall', 'spring', 'plate', 'reverse'],
        },
        size:  {type: 'signal', min: 0.1, max: 1.0,   default: 0.5},
        decay: {type: 'signal', min: 0,   max: 0.99,  default: 0.8},
        pre:   {type: 'signal', min: 0,   max: 0.2,   default: 0.02,
          format: 'duration'},
        damp:  {type: 'signal', min: 20,  max: 20000, default: 5000,
          format: 'freq'},
        diff:  {type: 'signal', min: 0,   max: 1,     default: 0.7},
        mod:   {type: 'signal', min: 0,   max: 1,     default: 0.2},
        mix:   {type: 'signal', min: 0,   max: 1,     default: 0.3}
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'mode',  ui: 'select', l: 1, t: 0, w: 1, h: 0.5},
        {input: 'size',  ui: 'knob', l: 0, t: 0, w: 1, h: 1},
        {input: 'decay', ui: 'knob', l: 0.75, t: 0.75, h: 0.66},
        {input: 'mix',   ui: 'knob', l: 1.25, t: 0.75, h: 0.66},
        {
          input:  'pre',
          ui:     'knob',
          l: 0, t: 1.4, w: 0.5, h: 0.66
        },
        {input: 'mod',   ui: 'knob', l: 0.5, t: 1.4, w: 0.5, h: 0.66},
        {
          input:  'damp',
          ui:     'knob',
          l: 1, t: 1.4, w: 0.5, h: 0.66
        },
        {input: 'diff',  ui: 'knob', l: 1.5, t: 1.4, w: 0.5, h: 0.66}
      ]
    }
  }


  computeTaps(mode, inputs, vo, ch, s, lfo) {
    const voice = this.voices[vo]
    const size  = inputs.size[vo][s]
    const decay = inputs.decay[vo][s]
    const diff  = inputs.diff[vo][s]

    // The tail modulation, per tap: neighbouring taps and the two channels all
    // move opposite ways, so what it does is widen and break up the ringing
    // rather than detune the whole tail together.  Floored at zero because a
    // negative delay reads AHEAD of the write head, which is a whole buffer
    // back -- and `plate`'s first tap sits at zero (see #19).
    // Odd taps take it positive, which is the sign `ambient` has always used
    const side = (ch & 1) ? -1 : 1
    const mv   = (t, base) =>
      Math.max(0, base + lfo * side * ((t & 1) ? 1 : -1))

    switch (mode) {
    case 'ambient':
      // Early reflections
      voice.delay[0][ch][s]  = (0.029 * size)
      voice.feedbk[0][ch][s] = 0

      // Late tail A
      voice.delay[1][ch][s]  = mv(1, 0.113 * size)
      voice.feedbk[1][ch][s] = decay
      voice.pong[1][s]       = diff

      // Late tail B
      voice.delay[2][ch][s]  = mv(2, 0.149 * size)
      voice.feedbk[2][ch][s] = decay
      voice.pong[2][s]       = diff
      return 3

    case 'hall':
      voice.delay[0][ch][s]  = mv(0, (ch & 1 ? 0.131 : 0.127) * size)
      voice.delay[1][ch][s]  = mv(1, (ch & 1 ? 0.163 : 0.157) * size)
      voice.feedbk[0][ch][s] = decay
      voice.pong[0][s] = voice.pong[1][s] = 0.5
      return 2

    case 'spring':
      // Short delays + high dispersion using allpass delay
      voice.delay[0][ch][s]  = mv(0, 0.033 * size)
      voice.delay[1][ch][s]  = mv(1, 0.047 * size)
      voice.feedbk[0][ch][s] = decay * 0.8
      voice.feedbk[1][ch][s] = decay * 0.8      // Springs decay faster
      voice.pong[0][s] = voice.pong[1][s] = 0.1 // Springs are mostly mono

      voice.in[ch][s] =
        voice.allpass[ch].next(voice.in[ch][s], apFreqs)
      return 2

    case 'plate':
      // High initial density: Many short prime taps
      for (let tap = 0; tap < 4; tap++) {
        voice.delay[tap][ch][s]  = mv(tap, 0.011 * tap * size)
        voice.feedbk[tap][ch][s] = decay
        voice.pong[tap][s]       = 0.8 // Plates diffuse instantly
      }
      return 4

    // Two heads half a window apart, each walking BACKWARDS through the buffer
    // -- see the saw in process(), which is where the phase and the crossfade
    // are.  No feedback: a reversed tail that fed itself would smear forwards
    // again, which is the one thing this mode is not.
    case 'reverse': {
      const p0 = voice.rev
      const p1 = p0 < 0.5 ? p0 + 0.5 : p0 - 0.5

      voice.delay[0][ch][s]  = 2 * size * p0
      voice.delay[1][ch][s]  = 2 * size * p1
      voice.feedbk[0][ch][s] = voice.feedbk[1][ch][s] = 0
      return 2
    }
    }
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode
    const rev  = mode == 'reverse'

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]
      let nTaps

      for (let s = 0; s < _BLOCK_; s++) {
        const pre = inputs.pre[vo][s]
        const mod = inputs.mod[vo][s]

        // Subtle tail modulation LFO (~1.1Hz)
        voice.lfo += 7.6 * ctx.invRate
        const lfo  = Math.sin(voice.lfo) * 0.0015 * mod

        // A read head walking backwards through the buffer moves away from the
        // write head at TWO samples a sample, so the delay ramps 0 to 2*size
        // over a window and saws back.  The material comes out reversed at its
        // own pitch, which is what the mode is for.
        //
        // Two heads, half a window apart, equal-power crossfaded: sin and cos
        // are zero at each other's wrap, so the jump back to zero happens where
        // that head is silent.  The heads run `exact` on top of that -- a
        // slewed head glides the jump instead of taking it, and measured with a
        // decaying burst that smeared material across the seam (0.08 rms where
        // there should be silence) and left a step 2.4x the size.
        if (rev) {
          voice.rev += ctx.invRate / inputs.size[vo][s]
          if (1 <= voice.rev) voice.rev -= 1

          voice.rgain[0][s] = Math.sin(Math.PI * voice.rev)
          voice.rgain[1][s] = Math.abs(Math.cos(Math.PI * voice.rev))
        }

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.in[ch][s] = inputs.audio[vo][ch][s]

          nTaps = this.computeTaps(mode, inputs, vo, ch, s, lfo)

          for (let tap = 0; tap < nTaps; tap++)
            voice.delay[tap][ch][s] += pre
        }
      }

      // Use 'allpass' mode for spectral density in the loop
      voice.md.process(voice.in, voice.out, voice.delay, voice.feedbk,
        voice.pong, 'cubic', rev ? 'exact' : 0.2, inputs.damp[vo][0],
        true, 'tanh')

      for (let s = 0; s < _BLOCK_; s++) {
        const mix = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry = inputs.audio[vo][ch][s]

          // Sum taps
          let wet = 0
          for (let tap = 0; tap < nTaps; tap++)
            wet += voice.out[tap][ch][s] * 0.4 *
              (rev ? voice.rgain[tap][s] : 1)

          outputs.audio[vo][ch][s] = dry + (wet - dry) * mix
        }
      }
    }
  }
}
