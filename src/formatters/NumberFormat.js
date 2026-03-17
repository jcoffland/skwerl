import Formatter from './Formatter.js'


export default class NumberFormat extends Formatter {
  constructor(signed) {
    super()
    this.signed   = signed
    const signPat = signed ? '[+-]?' : ''
    const numPat  = Formatter.numberRe.source
    this.regex    = new RegExp(`${signPat}(${numPat})\\s*[kMGT]?`, 'i')
  }


  _format(value) {
    if (value < 10)   return value.toFixed(1) + ' '
    if (value < 1e3)  return value.toFixed(0) + ' '
    if (value < 1e5)  return (value / 1e3).toFixed(1) + ' k'
    if (value < 1e6)  return (value / 1e3).toFixed(0) + ' k'
    if (value < 1e8)  return (value / 1e6).toFixed(1) + ' M'
    if (value < 1e9)  return (value / 1e6).toFixed(0) + ' M'
    if (value < 1e11) return (value / 1e9).toFixed(1) + ' G'
    if (value < 1e12) return (value / 1e9).toFixed(0) + ' G'
    return (value / 1e12).toFixed(2) + ' T'
  }


  format(value) {
    const sign = Math.sign(value)
    const s = this._format(sign < 0 ? -value : value)
    return `${sign < 0 ? '-' : ''}${s}`
  }


  parse(s) {
    s = s.trim()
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