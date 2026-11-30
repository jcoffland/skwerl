// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// WAV (RIFF, 16-bit PCM) writing, for export.  Everything is known up front, so
// the header goes out ahead of the samples.

const HEADER = 44


// Interleaved 16-bit PCM from planar float channels
export function floatTo16(chans, start = 0, end = chans[0].length) {
  const chs = chans.length
  const out = new Int16Array((end - start) * chs)
  let i = 0

  for (let s = start; s < end; s++)
    for (let ch = 0; ch < chs; ch++) {
      const v = Math.max(-1, Math.min(1, chans[ch][s]))
      out[i++] = v < 0 ? v * 0x8000 : v * 0x7fff
    }

  return out
}


// A render knows its length before its first sample, so it writes this once and
// then streams PCM past it -- which is what keeps an eight minute render off
// the heap (see renderSong.js).
export function wavHeader(bytes, channels = 2, rate = 48000) {
  const buf = new ArrayBuffer(HEADER)
  const v   = new DataView(buf)
  const str = (s, off) => {
    for (let i = 0; i < s.length; i++)
      v.setUint8(off + i, s.charCodeAt(i))
  }

  str('RIFF', 0)
  v.setUint32(4, 36 + bytes, true)
  str('WAVE', 8)
  str('fmt ', 12)
  v.setUint32(16, 16, true)                    // fmt chunk size
  v.setUint16(20, 1, true)                     // PCM
  v.setUint16(22, channels, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * channels * 2, true)   // byte rate
  v.setUint16(32, channels * 2, true)          // block align
  v.setUint16(34, 16, true)                    // bits per sample
  str('data', 36)
  v.setUint32(40, bytes, true)

  return buf
}


// A wav written as the samples arrive.  The one container whose length is
// arithmetic rather than a discovery -- samples times channels times two -- so
// the header goes out first and complete, and nothing has to be seeked back to
// (see sink.js).  That is what lets a twelve hour export go straight into the
// user's library, which is written in chunks and cannot seek at all.
//
// A live recording cannot know its length, so `frames` is a guess there, and
// the header is put right at the end by a sink that can go back for it.
export function wavStream(sink, rate, channels, frames) {
  const header = n =>
    new Uint8Array(wavHeader(n * channels * 2, channels, rate))
  let written = 0

  return {
    start: () => sink.write(header(frames)),

    // planar floats: `from`..`from + len` of each channel
    write(chans, from, len) {
      written += len
      return sink.write(new Uint8Array(
        floatTo16(chans, from, from + len).buffer))
    },

    finish: () => written != frames && sink.patch?.(0, header(written)),
  }
}


export function encodeWAV(chans, rate, start = 0, end = chans[0].length) {
  const pcm = floatTo16(chans, start, end)

  return new Blob([wavHeader(pcm.byteLength, chans.length, rate), pcm],
    {type: 'audio/wav'})
}
