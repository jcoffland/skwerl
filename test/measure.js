// What the DSP tests measure a buffer with.  Kept apart from the tests so two
// of them cannot disagree about what an RT60 or a pitch is.
const BLOCK = 128
const RATE  = 48000

export const peak = buf => {
  let m = 0
  for (const x of buf) m = Math.max(m, Math.abs(x))
  return m
}


export const rms = (buf, from, to) => {
  let sum = 0
  for (let i = from; i < to; i++) sum += buf[i] * buf[i]
  return Math.sqrt(sum / (to - from))
}


export const finite = bufs => bufs.every(b => b.every(Number.isFinite))


// Where the envelope has fallen `db` below its peak, in seconds.  Measured on
// block-sized RMS windows, from the peak forward -- a reverb's impulse response
// starts quiet, so scanning from sample 0 would stop before it began.
export function decayTime(buf, db = 60) {
  const win  = BLOCK
  const wins = (buf.length / win) | 0
  let ref = 0, top = 0

  for (let w = 0; w < wins; w++) {
    const r = rms(buf, w * win, (w + 1) * win)
    if (ref < r) {ref = r; top = w}
  }

  const floor = ref * Math.pow(10, -db / 20)

  for (let w = top; w < wins; w++)
    if (rms(buf, w * win, (w + 1) * win) < floor) return (w - top) * win / RATE

  return Infinity
}


// One DFT bin at an arbitrary frequency.  The phasor is stepped rather than
// re-evaluated, so a scan over a few hundred candidates costs no trig at all.
export function dftMag(buf, from, len, f, rate = RATE) {
  const w  = 2 * Math.PI * f / rate
  const cw = Math.cos(w)
  const sw = Math.sin(w)
  let cr = 1, ci = 0, re = 0, im = 0

  for (let i = 0; i < len; i++) {
    const x  = buf[from + i]
    re += x * cr
    im -= x * ci
    const nr = cr * cw - ci * sw
    ci = cr * sw + ci * cw
    cr = nr
  }

  return Math.sqrt(re * re + im * im)
}


// The frequency of the strongest component within `span` (a ratio) of `f`.  Two
// passes rather than a phase difference, which would be more precise but wraps
// silently once the error passes half a bin -- and being wrong about how wrong
// the tuning is would be worse than a tenth of a cent of resolution.
export function findFreq(buf, from, len, f, span = 0.06, steps = 240) {
  let best = f

  for (const width of [span, span / steps * 3]) {
    const lo = best * (1 - width)
    const hi = best * (1 + width)
    let top  = 0

    for (let i = 0; i <= steps; i++) {
      const at  = lo + (hi - lo) * i / steps
      const mag = dftMag(buf, from, len, at)
      if (top < mag) {top = mag; best = at}
    }
  }

  return best
}


export const cents = (got, want) => 1200 * Math.log2(got / want)


// One partial's T60, in seconds, from the slope of its magnitude over
// successive windows.  A block-RMS envelope says nothing about a plucked
// string: the response is a pulse train, so a short window either holds a pulse
// or it does not -- and a string's decay time is a claim about a FREQUENCY
// anyway, since every partial has one of its own.
export function partialT60(buf, f, from = 0, win = 4096, rate = RATE) {
  const all = []

  for (let at = from; at + win <= buf.length; at += win) {
    const m = dftMag(buf, at, win, f, rate)
    if (1e-12 < m) all.push([(at + win / 2) / rate, 20 * Math.log10(m)])
  }

  // Everything from the loudest window on, while it is still above the noise:
  // past that the fit would be measuring the floor rather than the decay
  const top = all.reduce((a, p, i) => p[1] > all[a][1] ? i : a, 0)
  const pts = []
  for (let i = top; i < all.length; i++) {
    if (all[i][1] < all[top][1] - 45) break
    pts.push(all[i])
  }

  if (pts.length < 3) return NaN

  const n   = pts.length
  const sx  = pts.reduce((a, p) => a + p[0], 0)
  const sy  = pts.reduce((a, p) => a + p[1], 0)
  const sxy = pts.reduce((a, p) => a + p[0] * p[1], 0)
  const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0)

  return -60 / ((n * sxy - sx * sy) / (n * sxx - sx * sx))
}
