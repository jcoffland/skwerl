import BiquadFilter from '../algo/BiquadFilter.js'


export default class Filter {
  constructor() {
    this.filter = new BiquadFilter
    this.cfg    = {}
  }


  get config() {
    return {
      width:   3,
      height:  2,
      inputs:  {
        audio: {kind: 'audio'},
        freq:  {
          kind:    'control',
          min:     20,
          max:     20000,
          type:    'log',
          default: 1000,
          large:   true,
          format:  'freq',
          label:   'Freq',
        },
        res:  {
          kind:    'control',
          type:    'log',
          min:     0.1,
          max:     10.0,
          default: 1.0,
          label:   'Res',
        },
        drive:  {
          kind:    'control',
          type:    'log',
          min:     0.1,
          max:     50.0,
          default: 1.0,
          label:   'Drive',
        },
        gain:  {
          kind:    'control',
          min:     -24,
          max:     24,
          default: 0,
          label:   'Gain',
        },
        type: {
          kind:    'enum',
          choices: [
            'lp6', 'lp12', 'lp18', 'lp24', 'ls',
            'hp6', 'hp12', 'hp18', 'hp24', 'hs',
            'bp6', 'bp12', 'bp18', 'bp24',
            'notch', 'bell', 'bypass'],
          default: 'lp12',
        }
      },
      outputs: {audio: {kind: 'audio'}},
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
      case 'bypass': return ['bypass', 0]
      default: throw TypeError(`Invalid filter type ${type}`)
    }
  }


  process(inputs, outputs, ctx) {
    const [mode, poles] = this.parseType(inputs.type)

    this.filter.process(inputs.audio, outputs.audio, mode, poles, inputs.freq,
      inputs.res, inputs.drive, inputs.gain, ctx.rate)
  }
}
