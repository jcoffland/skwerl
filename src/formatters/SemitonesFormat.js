import NumberFormat from './NumberFormat.js'


export default class SemitonesFormat extends NumberFormat {
  constructor() {super(false, true, 'st')}


  format(hz) {
    hz = parseFloat(hz)
    if (hz <= 0 || isNaN(hz)) return 'N/A'
    const st = 12 * Math.log2(hz / 440)
    return `${st.toFixed(2)} st`
  }


  parse(st) {return 440 * Math.pow(2, parseFloat(st) / 12)}
}