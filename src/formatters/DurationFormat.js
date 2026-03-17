import NumberFormat from './NumberFormat.js'


export default class DurationFormat extends NumberFormat {
  format(value) {
    if (value <  0)   return 'NA'
    if (value == 0)   return '0'
    if (value <  1)   return (value * 1000).toFixed(0) + ' ms'
    if (value < 10)   return value.toFixed(1) + ' s'
    return value.toFixed(0) + ' s'
  }


  parse(s) {return super.parse(this.strip(s, 's'))}
  valid(s) {return super.valid(this.strip(s, 's'))}
}