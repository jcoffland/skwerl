import BiquadFilter from '../BiquadFilter.js'


export default class Filter {
  constructor() {
    this.filter = new BiquadFilter
    this.cfg    = {}
  }


  get config() {
    return {
      width:   3,
      height:  3,
      inputs:  {
        audio: {kind: 'audio'},
        freq:  {
          kind:    'control',
          min:     20,
          max:     20000,
          type:    'log',
          default: 1000
        },
        res:  {
          kind:    'control',
          type:    'log',
          min:     0.1,
          max:     10.0,
          default: 1.0,
        },
        drive:  {
          kind:    'control',
          type:    'log',
          min:     0.1,
          max:     50.0,
          default: 1.0,
        },
        type: {
          kind:    'enum',
          choices: ['lp6', 'lp12', 'lp18', 'lp24', 'hp6', 'hp12', 'hp18',
            'hp24', 'bp6', 'bp12', 'bp18', 'bp24', 'notch', 'peak'],
          default: 'lp12',
        }
      },
      outputs: {audio: {kind: 'audio'}},
    }
  }


  update(config, ctx) {
    let update = false
    for (const key of ['type', 'freq', 'res', 'drive']) {
      const value = config.inputs[key].value

      if (this.cfg[key] != value) {
        update = true
        this.cfg[key] = value
      }
    }

    if (this.cfg.rate != ctx.rate) {
      this.cfg.rate = ctx.rate
      update = true
    }

    if (update) this.filter.configure(this.cfg)
  }


  process(inputs, outputs, ctx) {
    this.filter.process(inputs.audio, outputs.audio)
  }
}
