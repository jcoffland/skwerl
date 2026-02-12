export default {
  duration(value) {
    if (value < 0)    return 'NA'
    if (value == 0)   return '0'
    if (value < 0.01) return (value * 1000).toFixed(2) + 'ms'
    if (value < 0.1)  return (value * 1000).toFixed(1) + 'ms'
    if (value < 1)    return (value * 1000).toFixed(0) + 'ms'
    if (value < 10)   return value.toFixed(2) + 's'
    return value.toFixed(0) + 's'
  },


  percent(value) {return `${(100 * value).toFixed(0)}%`},
  string(value)  {return value.toFixed(2)},
  int(value)     {return value.toFixed(0)},
}