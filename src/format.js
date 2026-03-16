export default {
  duration(value) {
    if (value < 0)    return 'NA'
    if (value == 0)   return '0'
    if (value < 1)    return (value * 1000).toFixed(0) + 'ms'
    if (value < 10)   return value.toFixed(1) + 's'
    return value.toFixed(0) + 's'
  },


  number(value) {
    if (value < 10)   return value.toFixed(1) + ' '
    if (value < 1e3)  return value.toFixed(0) + ' '
    if (value < 1e5)  return (value / 1e3).toFixed(1) + ' k'
    if (value < 1e6)  return (value / 1e3).toFixed(0) + ' k'
    if (value < 1e8)  return (value / 1e6).toFixed(1) + ' M'
    if (value < 1e9)  return (value / 1e6).toFixed(0) + ' M'
    if (value < 1e11) return (value / 1e9).toFixed(1) + ' G'
    if (value < 1e12) return (value / 1e9).toFixed(0) + ' G'
    return (value / 1e12).toFixed(2) + ' T'
  },


  db(value) {
    const plus = 0 < value ? '+' : ''
    return value <= -60 ? 'off' : `${plus}${value.toFixed(1)} dB`
  },


  percent(value) {return `${(100 * value).toFixed(0)}%`},
  string(value)  {return value.toFixed(2)},
  int(value)     {return value.toFixed(0)},
  freq(value)    {return this.number(value) + 'Hz'},
}