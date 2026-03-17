import NumberFormat from './NumberFormat.js'


export default class DbFormat extends NumberFormat {
  format(value) {
    const plus = 0 < value ? '+' : ''
    return value <= -60 ? 'off' : `${plus}${value.toFixed(1)} dB`
  }


  parse(s) {return super.parse(this.strip(s, 'dB'))}
  valid(s) {return super.valid(this.strip(s, 'dB'))}
}