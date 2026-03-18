import Formatter from './Formatter.js'


export default class NumberFormat extends Formatter {
  constructor(signed = false, float = true, suffix = '') {
    super()
    this.signed   = signed
    this.float    = float
    this.suf      = suffix

    let pat = '((\\d+(\\.\\d+)?)|(\\.\\d+))'
    if (signed) pat = '[+-]?' + pat
    pat += '\\s*[mkMGT]?' + (suffix ? `(${suffix})?` : '')

    this.regex = new RegExp(pat, 'i')
  }


  _format(value) {
    if (value == 0) return [0, '']
    if (this.float && value < 1) return [(value * 1e3).toFixed(0), 'm']
    if (value < 1e1)  return [value.toFixed(this.float ? 1 : 0), '']
    if (value < 1e3)  return [value.toFixed(0), '']
    if (value < 1e5)  return [(value / 1e3).toFixed(1), 'k']
    if (value < 1e6)  return [(value / 1e3).toFixed(0), 'k']
    if (value < 1e8)  return [(value / 1e6).toFixed(1), 'M']
    if (value < 1e9)  return [(value / 1e6).toFixed(0), 'M']
    if (value < 1e11) return [(value / 1e9).toFixed(1), 'G']
    if (value < 1e12) return [(value / 1e9).toFixed(0), 'G']
    if (value < 1e14) return [(value / 1e12).toFixed(1), 'T']
    return [(value / 1e12).toFixed(0), 'T']
  }


  format(value) {
    const sign = Math.sign(value)
    let [str, suffix] = this._format(sign < 0 ? -value : value)
    if (sign < 0) str = '-' + str

    suffix += this.suf
    if (suffix) str += ' ' + suffix

    return str
  }


  parse(s) {
    s = String(s).trim()

    if (this.suffix && s.toLowerCase().endsWith(this.suffix.toLowerCase()))
      s = s.substr(0, s.length - this.suffix.length)

    const value = parseFloat(s)

    if (s.endsWith('m')) return value * 1e-3
    if (s.endsWith('k')) return value * 1e3
    if (s.endsWith('M')) return value * 1e6
    if (s.endsWith('G')) return value * 1e9
    if (s.endsWith('T')) return value * 1e12

    return value
  }


  valid(s) {return this.regex.test(s)}
}