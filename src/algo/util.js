export const isPowerOfTwo = n => 0 < n && (n & (n - 1)) === 0
export const nextPowerOf2 = n => (2 ** Math.ceil(Math.log2(n))) | 0

import LUT from './LUT.js'
const dbLUT = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 60)
export const dbToLevel = db => dbLUT.get(db)


const levelLUT = new LUT(x => x <= 0.001 ? -60 : 20 * Math.log10(x), 0, 1)
export const levelToDB = level => levelLUT.get(level)


const rate = globalThis.sampleRate ?? 48000
const rConst = Math.exp(-1 / (0.01 * rate)) // 10ms smoothing time
export const smooth = (value, target, r = rConst, min = 0.01) => {
  if (Math.abs(target - value) < min) return target
  return value * r + target * (1 - r)
}


export const sinLUT = new LUT(Math.sin, 0, 2 * Math.PI)
export const cosLUT = new LUT(Math.cos, 0, 2 * Math.PI)


const invTwoPi = 1 / (2 * Math.PI)
export const mappedSinLUT = new LUT(x => Math.sin(x * 2 * Math.PI), 0, 1)
export const mappedCosLUT = new LUT(x => Math.cos(x * 2 * Math.PI), 0, 1)


export const fastSin = x => {
  x *= invTwoPi
  x -= Math.floor(x)
  return mappedSinLUT.get(x)
}

export const fastCos = x => {
  x *= invTwoPi
  x -= Math.floor(x)
  return mappedCosLUT.get(x)
}


export const makeVector = (...args) => {
  if (args.length == 1) return new Float32Array(args[0])
  return Array.from({length: args[0]}, () => makeVector(...args.slice(1)))
}


const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)

export const fastSqrt = x => {
  f32[0] = x
  u32[0] = (u32[0] >> 1) + 0x1fbb4000  // approximate
  return f32[0]  // one Newton iteration to refine
}
