import NumberFormat from './NumberFormat.js'


export default class UIntFormat extends NumberFormat {
  static uintRe = /\d+/

  format(value) {return super.format(value)}
  parse(s) {return super.parse(s)}
  valid(s) {return UIntFormat.intRe.test(String(s).strip())}
}