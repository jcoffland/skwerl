import Formatter from './Formatter.js'


export default class BPMFormat extends Formatter {
  format(value) {return `${value.toFixed(2)} BPM`}
  parse(s) {return parseFloat(this.strip(s, 'BPM'))}
  valid(s) {return Formatter.numberRe.test(this.strip(s, 'BPM'))}
}