export default class FreqSelect {
  static get config() {
    return {
      width:  2,
      height: 1,
      inputs: {
        mode: {
          type:    'enum',
          choices: [
            'Hz',    'kHz',   'bar',
            '1/2',   '1/4',   '1/8',
            '1/16',  '1/32',
          ],
          default: '1/4',
        },
        rate: {
          type: 'signal',
          min: 0,
          max: 32,
          default: 1,
        },
      },
      outputs: {freq: {}},
      ui: [
        {input: 'mode', ui: 'select', l: 0, t: 0},
        {input: 'rate', ui: 'knob',   l: 1, t: 0},
      ],
    }
  }


  getHz(mode, bpm, sigTop) {
    switch (mode) {
    case 'Hz':    return 1
    case 'kHz':   return 1000
    case 'bar':   return bpm / (sigTop * 60)

    case '1/2':   return bpm / 120
    case '1/4':   return bpm / 60
    case '1/8':   return bpm / 30
    case '1/16':  return bpm / 15
    case '1/32':  return bpm / 7.5

    case '1/2D':  return bpm / 180
    case '1/4D':  return bpm / 90
    case '1/8D':  return bpm / 45
    case '1/16D': return bpm / 22.5
    case '1/32D': return bpm / 11.25

    case '1/2T':  return bpm / 80
    case '1/4T':  return bpm / 40
    case '1/8T':  return bpm / 20
    case '1/16T': return bpm / 10
    case '1/32T': return bpm / 5
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        for (let i = 0; i < _BLOCK_; i++) {
          const hz = this.getHz(inputs.mode, ctx.bpm[i], ctx.sigTop)
          outputs.freq[vo][i] = hz * inputs.rate[vo][i]
        }
  }
}
