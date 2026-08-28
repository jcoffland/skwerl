import SVF from '../algo/SVF.js'


// State-variable (TPT) filter — transparent by default, Butterworth lp/hp
// slopes, opt-in oversampled drive.  Sibling of Filter for comparison.
export default class FilterSVF {
  constructor(ctx) {
    this.svf = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) this.svf[vo] = new SVF
    // Refilled each block rather than rebuilt: allocating here runs on the
    // audio thread, and this is the only thing process() would allocate
    this.constIn = {freq: false, res: false, drive: false, gain: false}
  }


  static get config() {
    return {
      name:    'Filter SVF',
      cat:     'fx',
      width:   3,
      height:  3,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type: 'signal', min: 20, max: 20000, scale: 'log', default: 1000,
          format: 'freq',
        },
        res:  {
          type: 'signal', scale: 'log', min: 0.1, max: 10, default: 1,
        },
        drive:  {
          type: 'signal', scale: 'log', min: 1, max: 50, default: 1,
        },
        gain:  {type: 'signal', min: -24, max: 24, default: 0, format: 'db'},
        type: {
          type:    'enum',
          choices: ['lp6', 'lp12', 'lp18', 'lp24', 'hp6', 'hp12', 'hp18',
            'hp24', 'bp', 'notch', 'ls', 'hs', 'bell'],
          default: 'lp12',
        },
      },

      outputs: {audio: {type: 'audio'}},

      // The curve is a view of the ports around it and holds nothing itself; it
      // is named all the same, as every element is
      state: {response: {}},

      ui: [
        {state: 'response', ui: 'filterview', l: 0, t: 0, w: 3, h: 1.5},
        {input: 'freq',  ui: 'knob', l: 0,   t: 1.6, w: 1.2, h: 1.35},
        {input: 'res',   ui: 'knob', l: 1.3, t: 1.5, w: 0.6, h: 0.95},
        {input: 'drive', ui: 'knob', l: 1.9, t: 1.5, w: 0.6, h: 0.95},
        {input: 'gain',  ui: 'knob', l: 2.5, t: 1.5, w: 0.6, h: 0.95},
        {
          input:  'type',
          ui:     'select',
          l: 1.2, r: 0, b: 0, h: 0.35,
          labels: {
            lp6:   'Low-pass 6dB',
            lp12:  'Low-pass 12dB',
            lp18:  'Low-pass 18dB',
            lp24:  'Low-pass 24dB',
            hp6:   'High-pass 6dB',
            hp12:  'High-pass 12dB',
            hp18:  'High-pass 18dB',
            hp24:  'High-pass 24dB',
            bp:    'Band-pass',
            notch: 'Notch',
            ls:    'Low-shelf',
            hs:    'High-shelf',
            bell:  'Bell',
          },
        },
      ],
    }
  }


  parseType(type) {
    switch (type) {
      case 'lp6':   return ['lp',    1]
      case 'lp12':  return ['lp',    2]
      case 'lp18':  return ['lp',    3]
      case 'lp24':  return ['lp',    4]
      case 'hp6':   return ['hp',    1]
      case 'hp12':  return ['hp',    2]
      case 'hp18':  return ['hp',    3]
      case 'hp24':  return ['hp',    4]
      case 'bp':    return ['bp',    2]
      case 'notch': return ['notch', 2]
      case 'ls':    return ['ls',    2]
      case 'hs':    return ['hs',    2]
      case 'bell':  return ['bell',  2]
      default: throw TypeError(`Invalid filter type ${type}`)
    }
  }


  process(inputs, outputs, ctx) {
    const [base, order] = this.parseType(inputs.type)

    // Which coefficient terms hold for the whole block.  Reported per port
    // rather than as one flag, because each term follows its own parameter --
    // see SVF.process
    const constIn = this.constIn
    constIn.freq  = inputs.freq.constant
    constIn.res   = inputs.res.constant
    constIn.drive = inputs.drive.constant
    constIn.gain  = inputs.gain.constant

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        this.svf[vo].process(inputs.audio[vo], outputs.audio[vo], base, order,
          inputs.freq[vo], inputs.res[vo], inputs.drive[vo], inputs.gain[vo],
          ctx.rate, constIn)
  }
}
