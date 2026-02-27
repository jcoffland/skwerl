export default class Math {
  static get config() {
    return {
      width:  1,
      height: 1,
      inputs: {
        x: {},
        y: {},
        op: {
          type:    'enum',
          choices: ['+', '-', 'x', '÷', 'log', 'pow'],
          default: '+',
        }
      },
      outputs: {signal: {}}
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++)
      for (let i = 0; i < 128; i++) {
        let r = 0
        const x = inputs.x[vo][i]
        const y = inputs.y[vo][i]

        switch (inputs.op) {
        case '+':   r = x + y; break
        case '-':   r = x - y; break
        case 'x':   r = x * y; break
        case '÷':   r = x / y; break
        case 'log': r = Math.log(x) / Math.log(y); break
        case 'pow': r = Math.pow(x, y);            break
        }

        outputs.signal[vo][i] = r
      }
  }
}
