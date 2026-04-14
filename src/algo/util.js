import LUT, {isPowerOfTwo} from './LUT.js'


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


export const sinLUT  = new LUT(x => Math.sin(x), 0, 2 * Math.PI)
export const cosLUT  = new LUT(x => Math.cos(x), 0, 2 * Math.PI)


export const makeVector = (...args) => {
  if (args.length == 1) return new Float32Array(args[0])
  return Array.from({length: args[0]}, () => makeVector(...args.slice(1)))
}


export {isPowerOfTwo}
