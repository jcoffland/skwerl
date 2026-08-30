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


// A pulse train through a 2-pole resonator: a synthetic vowel, whose pitch
// and whose formant are separate knowns.  What a shifter moves one of can
// then be measured against the other holding still.
export function vowel(n, f0 = 200, f1 = 800, q = 0.985, rate = RATE) {
  const out = new Float32Array(n)
  const w   = 2 * Math.PI * f1 / rate
  const a1  = 2 * q * Math.cos(w)
  const a2  = -q * q
  const per = rate / f0

  let y1 = 0, y2 = 0, next = per

  for (let i = 0; i < n; i++) {
    let x = 0
    if (next <= i) {x = 1; next += per}

    const y = x + a1 * y1 + a2 * y2
    y2 = y1
    y1 = y
    out[i] = y * 0.05
  }

  return out
}


// The vertex of the parabola through three points, x spacing arbitrary
const vertex = (x1, y1, x2, y2, x3, y3) => {
  const d1 = (y2 - y1) / (x2 - x1)
  const a  = ((y3 - y2) / (x3 - x2) - d1) / (x3 - x1)
  return -(d1 - a * (x1 + x2)) / (2 * a)
}


// Where the spectral envelope sits, from the harmonics that sample it: the
// loudest one, refined by a parabola through its neighbours in (log f, dB).
//
// A centroid cannot do this job.  It is taken over a bounded band, so it is
// dragged toward the middle of that band and reads every shift as smaller
// than it was -- 0.75x for a 0.667x truth.  Log frequency because the shift
// is multiplicative, and dB because a resonance is a parabola there.
//
// `f0` is the OUTPUT's pulse rate, which a pitch shift moves: probing a
// shifted signal on the input's harmonic grid measures the gaps between its
// harmonics and not the harmonics.
export function formantPeak(buf, from, len, f0, rate = RATE) {
  const mags = [0]
  const top  = Math.floor(6000 / f0)

  let best = 1
  for (let k = 1; k <= top; k++) {
    mags[k] = 20 * Math.log10(dftMag(buf, from, len, k * f0, rate) + 1e-30)
    if (mags[best] < mags[k]) best = k
  }

  if (best <= 1 || top <= best) return best * f0

  return Math.exp(vertex(
    Math.log((best - 1) * f0), mags[best - 1],
    Math.log(best * f0),       mags[best],
    Math.log((best + 1) * f0), mags[best + 1]))
}
