// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A tiny arithmetic expression compiler: text in, a closure out.
//
// For the places a shape is more naturally typed than drawn -- a distortion
// curve is the one so far (see audio/Distortion.js).  `tanh(3*x)` is the classic
// soft clip and `1.5*x - 0.5*x^3` the classic polynomial clipper, and neither is
// something anyone would rather author with a mouse.
//
// Hand written rather than `new Function`: this evaluates text a project file
// can carry, so it must not be able to reach anything but the maths below -- and
// a Content-Security-Policy that allows eval would be the wrong price for a
// convenience.  It is also why every failure here is an ordinary thrown Error
// with a position in it, which is what a dialog can show.

const CONSTS = {pi: Math.PI, e: Math.E, tau: Math.PI * 2}

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  exp: Math.exp, log: Math.log, log2: Math.log2, log10: Math.log10,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, sign: Math.sign,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc,
  min: Math.min, max: Math.max, pow: Math.pow, hypot: Math.hypot,
  clamp: (x, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, x)),
  // Not in Math, and the two shapes a curve is most often built from
  sinc: x => x ? Math.sin(x) / x : 1,
  step: x => 0 < x ? 1 : (x < 0 ? -1 : 0),
}

const NUM   = /^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/
const IDENT = /^[A-Za-z_]\w*/


function tokens(src) {
  const out = []
  let at = 0

  while (at < src.length) {
    const rest = src.slice(at)
    const c    = rest[0]

    if (/\s/.test(c)) {at++; continue}

    let m = NUM.exec(rest)
    if (m) {
      out.push({t: 'num', v: +m[0], at})
      at += m[0].length
      continue
    }

    m = IDENT.exec(rest)
    if (m) {
      out.push({t: 'id', v: m[0], at})
      at += m[0].length
      continue
    }

    if ('+-*/%^(),'.includes(c)) {
      out.push({t: c, at})
      at++
      continue
    }

    throw new Error(`Unexpected "${c}" at ${at + 1}`)
  }

  out.push({t: 'end', at})

  return out
}


// Recursive descent, lowest precedence first.  `vars` collects every name that
// was not a constant or a function, which is what tells a caller whether the
// expression depends on something it has to sweep.
function parser(src) {
  const ts   = tokens(src)
  const vars = new Set()
  let i = 0

  const peek = () => ts[i]
  const take = t => ts[i].t == t ? (i++, true) : false

  const want = t => {
    if (!take(t)) throw new Error(
      `Expected "${t}" at ${ts[i].at + 1}`)
  }

  // expr := term (('+' | '-') term)*
  const expr = () => {
    let a = term()

    for (;;) {
      if (take('+')) {const b = term(), l = a; a = (x, m, i) => l(x, m, i) + b(x, m, i)}
      else if (take('-')) {const b = term(), l = a; a = (x, m, i) => l(x, m, i) - b(x, m, i)}
      else return a
    }
  }

  // term := unary (('*' | '/' | '%') unary)*
  const term = () => {
    let a = unary()

    for (;;) {
      if (take('*')) {const b = unary(), l = a; a = (x, m, i) => l(x, m, i) * b(x, m, i)}
      else if (take('/')) {const b = unary(), l = a; a = (x, m, i) => l(x, m, i) / b(x, m, i)}
      else if (take('%')) {const b = unary(), l = a; a = (x, m, i) => l(x, m, i) % b(x, m, i)}
      else return a
    }
  }

  const unary = () => {
    if (take('-')) {const a = unary(); return (x, m, i) => -a(x, m, i)}
    if (take('+')) return unary()
    return power()
  }

  // Right associative, as every maths notation has it: 2^3^2 is 2^9
  const power = () => {
    const a = atom()
    if (!take('^')) return a
    const b = unary()
    return (x, m, i) => Math.pow(a(x, m, i), b(x, m, i))
  }

  const args = () => {
    const out = []
    want('(')
    if (take(')')) return out

    do out.push(expr())
    while (take(','))

    want(')')

    return out
  }

  const atom = () => {
    const tok = peek()

    if (take('num')) return () => tok.v

    if (take('(')) {
      const a = expr()
      want(')')
      return a
    }

    if (take('id')) {
      const name = tok.v

      if (peek().t == '(') {
        const fn = FUNCS[name]
        if (!fn) throw new Error(`No function "${name}"`)
        const as = args()
        return (x, m, i) => fn(...as.map(a => a(x, m, i)))
      }

      if (name in CONSTS) {
        const v = CONSTS[name]
        return () => v
      }

      vars.add(name)
      if (name == 'x') return x => x
      if (name == 'm') return (x, m) => m
      if (name == 'i') return (x, m, i) => i

      throw new Error(`No variable "${name}"`)
    }

    throw new Error(`Unexpected end at ${tok.at + 1}`)
  }

  const fn = expr()
  if (peek().t != 'end') throw new Error(`Unexpected "${src[peek().at]}" at ${
    peek().at + 1}`)

  return {fn, vars}
}


// `compile('tanh(3*x)')` -> a function of (x, m, i).  `vars` on it says which of
// them the expression actually used.  Throws on anything it cannot parse.
//
// `x` is the axis the shape is drawn on; `m` and `i` are WHERE the shape is in
// whatever holds it, normalized 0..1 and as an integer.  `m` is what makes one
// line a morph sweep across any number of frames; `i` is what a line that has to
// count them needs -- every third frame, or a harmonic per frame -- and no
// arithmetic on `m` can recover it without knowing how many there are.
export function compile(src) {
  const {fn, vars} = parser(String(src ?? ''))

  const out = (x, m = 0, i = 0) => {
    const y = fn(x, m, i)
    return Number.isFinite(y) ? y : 0
  }

  out.vars = vars

  return out
}


// What a caller can offer as help, so the list is not written out twice
export const FUNC_NAMES = Object.keys(FUNCS)
