import Formatter from './Formatter.js'


export default class PercentFormat extends Formatter {
  format(value) {return `${(100 * value).toFixed(0)}%`}


  parse(s) {
    const value = parseFloat(s.trim())
    if (s.endsWith('%')) return value * 0.01
    return value
  }


  valid(s) {return Formatter.signedRe.test(this.strip(s, '%'))}
}