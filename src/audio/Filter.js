import BiquadFilter from '../algo/BiquadFilter.js'


export default class Filter {
  constructor(ctx) {
    this.filter = new Array(ctx.voices)

    for (let vo = 0; vo < ctx.voices; vo++)
      this.filter[vo] = new BiquadFilter(_CHS_)
  }


  static get config() {
    return {
      width:   3,
      height:  2,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type:    'signal',
          min:     20,
          max:     20000,
          scale:   'log',
          default: 1000,
        },
        res:  {
          type:    'signal',
          scale:   'log',
          min:     0.1,
          max:     10.0,
          default: 1.0,
        },
        drive:  {
          type:    'signal',
          scale:   'log',
          min:     0.1,
          max:     50.0,
          default: 1.0,
        },
        gain:  {
          type:    'signal',
          min:     -24,
          max:     24,
          default: 0,
        },
        type: {
          type:    'enum',
          choices: [
            'lp6', 'lp12', 'lp18', 'lp24', 'ls',
            'hp6', 'hp12', 'hp18', 'hp24', 'hs',
            'bp6', 'bp12', 'bp18', 'bp24',
            'notch', 'bell'],
          default: 'lp12',
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'freq',
          ui:     'knob',
          large:  true,
          format: 'freq',
          x:      0.2,
          y:      0.8,
        },
        {
          input:  'res',
          ui:     'knob',
          x:      1.2,
          y:      0.5,
        },
        {
          input:  'drive',
          ui:     'knob',
          x:      2.1,
          y:      0,
        },
        {
          input:  'gain',
          ui:     'knob',
          format: 'freq',
          x:      2.1,
          y:      1,
        },
        {
          input:  'type',
          ui:     'select',
          x:      0,
          y:      0,
          h:      0.5,
          w:      2,
          labels: {
            lp6:   'Low-pass 6dB',
            lp12:  'Low-pass 12dB',
            lp18:  'Low-pass 18dB',
            lp24:  'Low-pass 24dB',
            ls:    'Low-shelf',
            hp6:   'High-pass 6dB',
            hp12:  'High-pass 12dB',
            hp18:  'High-pass 18dB',
            hp24:  'High-pass 24dB',
            hs:    'High-shelf',
            bp6:   'Band-pass 6dB',
            bp12:  'Band-pass 12dB',
            bp18:  'Band-pass 18dB',
            bp24:  'Band-pass 24dB',
            notch: 'Notch',
            bell:  'Bell',
          }
        },
      ]
    }
  }


  parseType(type) {
    switch (type) {
      case 'lp6':    return ['lp',     1]
      case 'lp12':   return ['lp',     2]
      case 'lp18':   return ['lp',     3]
      case 'lp24':   return ['lp',     4]
      case 'hp6':    return ['hp',     1]
      case 'hp12':   return ['hp',     2]
      case 'hp18':   return ['hp',     3]
      case 'hp24':   return ['hp',     4]
      case 'bp6':    return ['bp',     1]
      case 'bp12':   return ['bp',     2]
      case 'bp18':   return ['bp',     3]
      case 'bp24':   return ['bp',     4]
      case 'notch':  return ['notch',  2]
      case 'ls':     return ['ls',     2]
      case 'hs':     return ['hs',     2]
      case 'bell':   return ['bell',   2]
      default: throw TypeError(`Invalid filter type ${type}`)
    }
  }


  process(inputs, outputs, ctx) {
    const [mode, poles] = this.parseType(inputs.type)

    for (let vo = 0; vo < ctx.voices; vo++)
      this.filter[vo].process(inputs.audio[vo], outputs.audio[vo], mode, poles,
        inputs.freq[vo], inputs.res[vo], inputs.drive[vo], inputs.gain[vo],
        ctx.rate)
  }
}
