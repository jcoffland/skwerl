import NumberFormat from './NumberFormat.js'


export default class PercentFormat extends NumberFormat {
  constructor() {super(true, true, '%')}
  format(value) {return `${(100 * value).toFixed(0)}%`}
  parse(s) {return (s.endsWith('%') ? 0.01 : 1) * super.parse(s)}
}