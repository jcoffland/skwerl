import NumberFormat from './NumberFormat.js'


export default class DbFormat extends NumberFormat {
  constructor() {super(false, true, 'db')}

  format(value) {
    const plus = 0 < value ? '+' : ''
    return value <= -60 ? 'off' : `${plus}${value.toFixed(1)} dB`
  }


  parse(s) {
    if (s.trim().toLowerCase() == 'off') return 0
    return super.parse(s)
  }
}