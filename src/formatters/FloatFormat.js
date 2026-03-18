import NumberFormat from './NumberFormat.js'


export default class FloatFormat extends NumberFormat {
  constructor() {super(true)}
  format(value) {return value.toFixed(2)}
}