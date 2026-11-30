// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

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


// ------------------------------------------------------------- loudness
//
// Peak and RMS both fail at the question "are these two the same level to
// listen to" when the two differ in crest factor -- and a drum kit differs by
// 14 dB of it, so matching an eleven-piece kit on peak leaves the short bright
// pieces inaudible while every one of them reads the same on a meter.
//
// ITU-R BS.1770 K-weighting: a head shelf, then a 38 Hz high-pass.  The
// published 48 kHz coefficients -- this is the filter a loudness meter uses,
// and substituting a different one would be inventing a loudness scale.
const K_SHELF = {b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
  a: [1, -1.69065929318241, 0.73248077421585]}
const K_HP = {b: [1, -2, 1], a: [1, -1.99004745483398, 0.99007225036621]}


function biquad(x, {b, a}) {
  const y = new Float64Array(x.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0

  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2
    x2 = x1; x1 = x[i]
    y2 = y1; y1 = v
    y[i] = v
  }

  return y
}


// Loudness of `win` seconds from `from`, in LUFS.  `out` is a channel array.
//
// A FIXED window, not the sound's own length: something that rings for two
// seconds is genuinely louder than something gone in forty milliseconds, and a
// per-sound window would normalize away the difference that is real.
//
// 200 ms rather than BS.1770's 400 ms momentary window, which is longer than
// most percussion -- measuring a 42 ms rimshot over 400 ms divides its energy
// by ten and calls the result quiet.  200 ms is near the ear's own integration
// time for a short event, so what survives is the part a listener hears.
export function loudness(out, from = 0, win = 0.2, rate = RATE) {
  const n = Math.min(Math.round(win * rate), out[0].length - from)
  let ms  = 0

  for (const ch of out) {
    const k = biquad(biquad(ch.subarray(from, from + n), K_SHELF), K_HP)
    let sum = 0
    for (const v of k) sum += v * v
    ms += sum / n
  }

  return -0.691 + 10 * Math.log10(Math.max(1e-12, ms))
}


// Where `out` is loudest, as a sample offset.  What a sound has to be judged
// at when it is one event in a longer render.
export function loudestAt(out, win = 0.2, hop = 0.02, rate = RATE) {
  const n   = Math.round(win * rate)
  const h   = Math.round(hop * rate)
  let best  = 0, at = 0

  for (let i = 0; i + n < out[0].length; i += h) {
    let sum = 0
    for (const ch of out)
      for (let j = i; j < i + n; j++) sum += ch[j] * ch[j]

    if (best < sum) {best = sum; at = i}
  }

  return at
}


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
