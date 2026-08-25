// One side of the operation, for one channel: an audio buffer holds a channel
// pair, and anything narrower is read into every channel.
const chan = (buf, ch) => Array.isArray(buf) ? buf[ch] : buf


export default class MathComp {
  static get config() {
    return {
      name:   'Math',
      width:  1,
      height: 1,

      inputs: {
        // Both operands carry whatever they are wired to, and the output is the
        // wider of the two (see portType).  As a signal node this was a VCA
        // that silently collapsed its audio to mono.
        x:  {type: 'auto', bypass: 'signal'},
        y:  {type: 'auto'},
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
      outputs: {signal: {type: 'auto', from: ['x', 'y']}},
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
    case 'atan2': return Math.atan2(x, y)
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
  //
  // The shape is read off the buffers, since the ports take it from whatever
  // they were wired to (see AutoBuffer).  A stereo side against a mono one runs
  // the same mono value against each channel, which is what makes this a VCA.
  process(inputs, outputs, ctx) {
    const op  = inputs.op
    const dst = outputs.signal
    const chs = Array.isArray(dst[0]) ? _CHS_ : 1
    const one = typeof dst[0] == 'number'   // both sides scalar

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      if (one) {
        const v = this.op(op, inputs.x[vo], inputs.y[vo])
        if (isFinite(v)) dst[vo] = v
        continue
      }

      for (let ch = 0; ch < chs; ch++) {
        const out = chan(dst[vo], ch)
        const x   = chan(inputs.x[vo], ch)
        const y   = chan(inputs.y[vo], ch)
        const xk  = typeof x == 'number'   // a scalar side is one value
        const yk  = typeof y == 'number'

        for (let s = 0; s < _BLOCK_; s++) {
          const v = this.op(op, xk ? x : x[s], yk ? y : y[s])
          if (isFinite(v)) out[s] = v
        }
      }
    }
  }
}
