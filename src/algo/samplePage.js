// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One page of a clip, as it sits on disk.
//
// Float32 is what the audio IS, and what a Sampler is handed (see
// MediaResolve): twelve hours of it in stereo is 16GB, which is not a cache,
// it is a disk.  What is cached here is what the EDITOR needs -- a waveform to
// draw and something to monitor -- so it is int16, at half the size and half
// the reading.
//
// Not plain int16 though.  A decoder is free to hand back samples past 1.0 and
// a float wav certainly does, so a fixed full scale would clip them: the
// waveform would draw a flat top where there is a real peak, and monitoring it
// would clip audibly.  Each page carries its own scale instead -- its peak, per
// channel -- which is block floating point, exact for anything that fits and
// better than plain int16 for a quiet passage.
//
// Nothing that leaves the editor comes from here.  A region exported or saved
// is decoded again from the source at full resolution (see SampleCache.decode),
// because that is what a Sampler will play.
//
// A RECORDING is the exception, and takes `bits` of 32.  The argument above
// rests on there being a source to decode again, and a take has none -- these
// pages are the master, so they are float32 and the scales are unity.  Twice
// the disk for the one case where the alternative is losing the only copy.

const FULL = 32767


// `chans` may be longer than `len`: a page is written out of a running buffer
export function encodePage(chans, len, from = 0, bits = 16) {
  const ch  = chans.length

  if (bits == 32) {
    const buf = new ArrayBuffer(4 * ch + 4 * ch * len)
    const out = new Float32Array(buf, 4 * ch, ch * len)

    new Float32Array(buf, 0, ch).fill(1)

    for (let c = 0; c < ch; c++)
      out.set((chans[c] ?? chans[0]).subarray(from, from + len), c * len)

    return buf
  }

  const buf = new ArrayBuffer(4 * ch + 2 * ch * len)
  const sc  = new Float32Array(buf, 0, ch)
  const out = new Int16Array(buf, 4 * ch, ch * len)

  for (let c = 0; c < ch; c++) {
    const data = chans[c]
    let peak = 0

    for (let i = 0; i < len; i++) {
      const v = data[from + i]
      if (peak < Math.abs(v)) peak = Math.abs(v)
    }

    // Held as the multiplier the reader uses, so reading is one multiply and
    // no division.  Silence scales by nothing and stores nothing.
    const scale = peak / FULL
    const inv   = scale ? 1 / scale : 0
    const at    = c * len

    sc[c] = scale

    for (let i = 0; i < len; i++) {
      const v = Math.round(data[from + i] * inv)
      out[at + i] = v < -FULL ? -FULL : FULL < v ? FULL : v
    }
  }

  return buf
}


export const pageLength = (buf, channels, bits = 16) =>
  (buf.byteLength - 4 * channels) / ((bits >> 3) * channels)


// Into arrays the caller owns.  `into` is reused where the reader keeps its
// own, which a cache walking thousands of pages wants.
export function decodePage(buf, channels, into = null, bits = 16) {
  const len = pageLength(buf, channels, bits)
  const sc  = new Float32Array(buf, 0, channels)
  const src = bits == 32
    ? new Float32Array(buf, 4 * channels, channels * len)
    : new Int16Array(buf, 4 * channels, channels * len)
  const out = into ?? Array.from({length: channels},
    () => new Float32Array(len))

  for (let c = 0; c < channels; c++) {
    const data  = out[c]
    const scale = sc[c]
    const at    = c * len

    for (let i = 0; i < len; i++) data[i] = src[at + i] * scale
  }

  return out
}
