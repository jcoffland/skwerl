// A port's value <-> a 0..1 position, honouring the port's scale.  Shared by
// the controls that display a port (BaseCtrl) and by anything that drives one
// from a normalized position (MidiMap), so both land on the same value.

const step = cfg => cfg.step || 0.000001
const lo   = cfg => cfg.min  || 0
const hi   = cfg => cfg.max  || 1


export const round = (cfg, value) =>
  cfg.step == undefined ? value : Math.round(value / step(cfg)) * step(cfg)


export const clamp = (cfg, value) =>
  round(cfg, Math.max(lo(cfg), Math.min(hi(cfg), value ?? 0)))


export function toPercent(cfg, value) {
  const min = lo(cfg), max = hi(cfg)
  value = Math.max(min, Math.min(max, value))

  if (cfg.scale == 'log') {
    const sMin = min + 1
    return (Math.log2(value + 1) - Math.log2(sMin)) / Math.log2((max + 1) / sMin)
  }

  // True geometric scale: the geometric mean of [min,max] sits at 0.5
  // (e.g. 0.01..100 puts 1 straight up).  min must be > 0.
  if (cfg.scale == 'ratio') {
    const lMin = Math.log(min)
    return (Math.log(value) - lMin) / (Math.log(max) - lMin)
  }

  return (value - min) / (max - min)
}


export function fromPercent(cfg, percent) {
  const min = lo(cfg), max = hi(cfg)
  let value

  if (cfg.scale == 'log') {
    const sMin = min + 1
    value = sMin * Math.pow(2, percent * Math.log2((max + 1) / sMin)) - 1

  } else if (cfg.scale == 'ratio') {
    const lMin = Math.log(min)
    value = Math.exp(lMin + percent * (Math.log(max) - lMin))

  } else value = percent * (max - min) + min

  return clamp(cfg, value)
}
