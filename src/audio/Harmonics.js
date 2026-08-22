import {tableOf} from '../algo/Harmonics.js'

// Harmonics: an additive oscillator, and the signal-generation half of one --
// like Waveshaper, it reads a stereo phase bus (0..1 per voice/channel) from
// PhaseGen or SyncPhase and derives its increment from that signal, so it needs
// no freq input of its own.
//
// The waveform is authored rather than chosen: an amplitude and a phase per
// harmonic, in config.data, band limited into a one-frame wavetable whenever an
// edit arrives (see algo/Harmonics.js).  That is the difference from Wavetable,
// whose frames come from a file the main thread has to decode and pyramid; bins
// are small enough to build here, so they are ordinary undoable data.
//
// What it is FOR is the harmonic content of a sub bass.  A sine's fundamental
// disappears on a small speaker, and odd harmonics over it are what a phone
// reproduces and a listener's ear fills the missing fundamental back in from.
// The same harmonics are also what bridges the gap between a sub and everything
// above it.  A saturator downstream (Shaper) makes a similar series and gives
// no say in it; this gives the say.

const pWrap = p => p - Math.floor(p)

export default class Harmonics {
  constructor(ctx) {
    this.lastPhase = new Float64Array(ctx.voices.length * _CHS_)
    this.table     = tableOf(null)
  }


  static get config() {
    return {
      name:   'Harmonics',
      cat:    'oscillator',
      width:  3,
      height: 2,
      resize: {minX: 2, maxX: 12, minY: 2, maxY: 8},

      inputs: {
        phase: {type: 'audio'},
        pm:    {type: 'signal'},
        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
      },

      outputs: {signal: {type: 'audio'}},

      // Named `harm`, not `amps`: a compound face resolves an element's name
      // against inputs before state, and the editor reads the whole bag
      state: {harm: {}},

      // The bins.  A plain sine, so a fresh one sounds like the oscillator it
      // is before anything has been drawn.
      data: {
        amps:   [1],
        phases: [],
      },

      ui: [
        {ui: 'harmonics', state: 'harm', l: 0, t: 0, r: 0.55, b: 0},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar',
          r: 0, t: 0, w: 0.5, h: 0.4},
      ]
    }
  }


  reset() {this.lastPhase.fill(0)}


  // Bins changed.  Building the pyramid is a few hundred microseconds of
  // integer table walks, so it happens here rather than being pushed in from
  // the main thread the way a wavetable file is.
  onEdit(config) {this.table = tableOf(config.data)}


  process(inputs, outputs, ctx) {
    const wt = this.table

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bipolar = 0 < inputs.bipolar[vo]
      const phase   = inputs.phase[vo]
      const pm      = inputs.pm[vo]

      for (let ch = 0; ch < _CHS_; ch++) {
        const pch = phase[ch]
        const out = outputs.signal[vo][ch]
        const pi  = vo * _CHS_ + ch
        let lp    = this.lastPhase[pi]

        for (let s = 0; s < _BLOCK_; s++) {
          const p = pWrap(pch[s] + pm[s])

          // The increment picks the band-limited level.  A restart reads as a
          // small forward step rather than the backwards jump it is, which
          // would pick level 0 for one sample -- harmless here, where there is
          // no unison stack to resync, so it is left to wrap.
          let dt = p - lp
          if (dt < 0) dt += 1
          lp = p

          const v = wt.read(0, p, wt.level(dt))
          out[s]  = bipolar ? v : v * 0.5 + 0.5
        }

        this.lastPhase[pi] = lp
      }
    }
  }
}
