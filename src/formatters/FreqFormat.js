import NumberFormat from './NumberFormat.js'


export default class FreqFormat extends NumberFormat {
  format(value) {return super.format(value) + ' Hz'}
  parse(s) {return super.parse(this.strip(s, 'Hz'))}
  valid(s) {return super.valid(this.strip(s, 'Hz'))}
}