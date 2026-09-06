import {sampleCurve} from '../algo/CurveShape.js'
import VoiceValues   from '../engine/VoiceValues.js'
import {docPoints}   from '../engine/frameDoc.js'

// Map: a drawn transfer curve on a signal.  Where Curve reads its shape against
// a clock, this one reads it against the signal itself -- x is what came in, y
// is what goes out -- so it remaps a modulator rather than producing one.
//
// That is the piece a depth knob cannot give.  `mod`/`modMode` on a port scale a
// modulator along the port's own curve, which is one number; this is the whole
// shape.  Put one on the wire between an envelope and a gain and the tail can
// hang while the attack stays where it was, from the same envelope that is also
// driving something else unchanged.
//
// A signal node on purpose, not audio: an audio source into it takes the left
// channel (see BufferEngine), which is right for reading a level and wrong for
// shaping a waveform.  Use Shaper for that -- it oversamples, which a waveshaper
// has to and a modulation remap does not.

export default class MapCurve {
  constructor(ctx) {
    this.points = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
    this.shown  = new VoiceValues(ctx.voices.length)
    this.at     = new Float32Array(ctx.voices.length)
  }


  static get config() {
    return {
      name:   'Map',
      cat:    'fx',
      width:  2,
      height: 1,
      resize: {minX: 2, minY: 1, maxX: 16, maxY: 8},

      inputs: {
        signal: {type: 'signal', bypass: 'signal'},

        mix: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
          format:  'percent',
        },

        // The curve is drawn over 0..1 both ways, so a bipolar signal has to be
        // folded onto it and unfolded again -- which leaves the diagonal as
        // identity in either mode, and is what makes the default a no-op.
        bipolar: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {signal: {type: 'signal'}},

      // Where each voice's input sits on the x axis; the editor draws it as a
      // cursor, the way Curve draws its play head
      state: {cursor: {}},

      // The shape is a one-frame document, exactly as a Curve's is, and the
      // polyline read below is a render of it that is never stored (see
      // audio/Curve.js and engine/frameDoc.docPoints)
      data: {
        frames:  [{kind: 'spline', points: [{t: 0, v: 0}, {t: 1, v: 1}]}],
        logTime: false,
        snap:    true,
        gridDiv: 16,
      },

      ui: [
        {ui: 'curve', media: ['curve'], state: 'cursor', hue: 'gold',
          l: 0, t: 0, r: 0.55, b: 0},
        {input: 'mix', ui: 'knob', r: 0, t: 0, w: 0.5, h: 0.6},
        {input: 'bipolar', ui: 'button', label: '+/-',
          r: 0, t: 0.65, w: 0.5, h: 0.4},
      ],
    }
  }


  // Render the working shape whenever config.data changes (see Curve.onEdit)
  onEdit(config) {this.points = docPoints(config.data)}


  update(config, ctx) {
    this.shown.update(config, ctx, 'cursor', vo => this.at[vo])
  }


  process(inputs, outputs, ctx) {
    const pts = this.points

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bipolar = 0.5 < inputs.bipolar[vo]
      const sig = inputs.signal[vo]
      const out = outputs.signal[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const x = sig[s]
        const u = bipolar ? x * 0.5 + 0.5 : x
        let v   = sampleCurve(pts, u)
        if (bipolar) v = v * 2 - 1
        out[s] = x + (v - x) * inputs.mix[vo][s]
      }

      // Where the block left this voice, for the cursor
      this.at[vo] = bipolar ? sig[_BLOCK_ - 1] * 0.5 + 0.5 : sig[_BLOCK_ - 1]
    }
  }
}
