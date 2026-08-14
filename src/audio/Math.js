export default class MathComp {
  static get config() {
    return {
      name:   'Math',
      width:  1,
      height: 1,

      inputs: {
        x:  {bypass: 'signal'},
        y:  {},
        op: {
          type:    'enum',
          choices: [
            '+',     '-',     'x',    '÷',
            'neg',   'abs',   'sign',
            'min',   'max',
            'pow',   'sqrt',  'cbrt',
            'log',   'ln',    'log2', 'log10',
            'exp',   'expm1',
            'tan',   'sin',   'cos',
            'tanh',  'sinh',  'cosh',
            'atan',  'atan2', 'acos', 'asin',
            'atanh', 'acosh', 'asinh'],

          default: '+',
        }
      },
      outputs: {signal: {}},
      ui: [{input: 'op', ui: 'select'}],
    }
  }


  op(op, x, y) {
    switch (op) {
    case '+':     return x + y
    case '-':     return x - y
    case 'x':     return x * y
    case '÷':     return x / y

    case 'neg':   return -x
    case 'abs':   return Math.abs(x)
    case 'sign':  return Math.sign(x)

    case 'min':   return Math.min(x, y)
    case 'max':   return Math.max(x, y)

    case 'pow':   return x ** y
    case 'sqrt':  return Math.sqrt(x)
    case 'cbrt':  return Math.cbrt(x)

    case 'log':   return Math.log(x) / Math.log(y)
    case 'ln':    return Math.log(x)
    case 'log2':  return Math.log2(x)
    case 'log10': return Math.log10(x)

    case 'exp':   return Math.exp(x)
    case 'expm1': return Math.expm1(x)

    case 'tan':   return Math.tan(x)
    case 'sin':   return Math.sin(x)
    case 'cos':   return Math.cos(x)

    case 'tanh':  return Math.tanh(x)
    case 'sinh':  return Math.sinh(x)
    case 'cosh':  return Math.cosh(x)

    case 'atan':  return Math.atan(x)
    case 'atan2': return Math.atan2(x)
    case 'acos':  return Math.acos(x)
    case 'asin':  return Math.asin(x)

    case 'atanh': return Math.atanh(x)
    case 'acosh': return Math.acosh(x)
    case 'asinh': return Math.asinh(x)
    }
  }


  // A sample the operation cannot answer for -- x/0, log of a negative -- holds
  // the previous one rather than passing what came out.  isFinite, not isNaN:
  // x/0 is Infinity, which reads as a number all the way downstream until an
  // accumulator turns it into a NaN and latches (see PhaseGen).
  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        const v = this.op(inputs.op, inputs.x[vo][s], inputs.y[vo][s])
        if (isFinite(v)) outputs.signal[vo][s] = v
      }
    }
  }
}
