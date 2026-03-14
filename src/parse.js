const clean = (s, end = '') => {
  s = s.trim()

  if (s.toLowerCase().endsWith(end.toLowerCase()))
    return s.substr(0, s.length - end.length)

  return s
}


export default {
  number(s) {
    s = s.trim()
    const value = parseFloat(s)

    if (s.endsWith('m')) return value * 1e-3
    if (s.endsWith('k')) return value * 1e3
    if (s.endsWith('M')) return value * 1e6
    if (s.endsWith('G')) return value * 1e9
    if (s.endsWith('T')) return value * 1e12

    return value
  },


  string(s)   {return this.number(s)},
  int(s)      {return parseInt(this.number(s))},
  duration(s) {return this.number(clean(s, 's'))},
  db(s)       {return this.number(clean(s, 'dB'))},
  freq(s)     {return this.number(clean(s, 'Hz'))},


  percent(s) {
    const value = parseFloat(s.trim())
    if (s.endsWith('%')) return value * 0.01
    return value
  },
}