import NumberFormat from './NumberFormat.js'


export default class IntFormat extends NumberFormat {
  static intRe = /[+-]?\d+/

  constructor() {super(false)}
  format(value) {return super.format(value)}
  parse(s) {return super.parse(s)}
  valid(s) {return IntFormat.intRe.test(String(s).strip())}
}