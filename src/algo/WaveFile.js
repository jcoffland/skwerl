// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Minimal RIFF/WAVE codec.  Reads PCM (8/16/24/32-bit) and IEEE float
// (32/64-bit) into per-channel Float32Arrays; writes 32-bit float.  Unknown
// chunks are returned verbatim so metadata (e.g. Serum's `clm ` wavetable
// descriptor) survives a round trip.

const tag = (b, off) =>
  String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3])


const putTag = (b, off, s) => {
  for (let i = 0; i < 4; i++) b[off + i] = s.charCodeAt(i)
}


export default class WaveFile {
  // Returns {rate, format, bits, channels: [Float32Array], chunks: {id: bytes}}
  static parse(buffer) {
    const b    = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)

    if (tag(b, 0) != 'RIFF' || tag(b, 8) != 'WAVE')
      throw new Error('Not a RIFF/WAVE file')

    const chunks = {}
    let fmt, data

    // Chunk bodies are word aligned, so an odd size carries a pad byte
    for (let off = 12; off + 8 <= b.length;) {
      const id   = tag(b, off)
      const size = view.getUint32(off + 4, true)
      const body = off + 8

      if (id == 'fmt ') fmt = body
      else if (id == 'data') data = {off: body, size}
      else chunks[id] = b.subarray(body, body + size)

      off = body + size + (size & 1)
    }

    if (fmt == undefined) throw new Error('Missing fmt chunk')
    if (!data) throw new Error('Missing data chunk')

    let format         = view.getUint16(fmt, true)
    const nch          = view.getUint16(fmt + 2, true)
    const rate         = view.getUint32(fmt + 4, true)
    const bits         = view.getUint16(fmt + 14, true)

    // WAVE_FORMAT_EXTENSIBLE: the real format tag is in the extension GUID
    if (format == 0xfffe) format = view.getUint16(fmt + 24, true)

    if (!nch || !bits) throw new Error('Invalid fmt chunk')

    const stride = bits >> 3
    const frames = Math.floor(data.size / (stride * nch))
    const read   = WaveFile.reader(format, bits, view)
    const chans  = []

    for (let ch = 0; ch < nch; ch++) {
      const out = new Float32Array(frames)
      let off   = data.off + ch * stride

      for (let i = 0; i < frames; i++, off += stride * nch) out[i] = read(off)
      chans.push(out)
    }

    return {rate, format, bits, channels: chans, chunks}
  }


  // Sample decoder for one (format, bits) pair, normalized to [-1, 1]
  static reader(format, bits, v) {
    if (format == 3) {
      if (bits == 32) return off => v.getFloat32(off, true)
      if (bits == 64) return off => v.getFloat64(off, true)
    }

    if (format == 1) {
      if (bits ==  8) return off => (v.getUint8(off) - 128) / 128
      if (bits == 16) return off => v.getInt16(off, true) / 32768
      if (bits == 32) return off => v.getInt32(off, true) / 2147483648

      // 24-bit: sign-extend the low three bytes
      if (bits == 24) return off => {
        const u = v.getUint8(off) | (v.getUint8(off + 1) << 8) |
          (v.getUint8(off + 2) << 16)
        return ((u << 8) >> 8) / 8388608
      }
    }

    throw new Error(`Unsupported WAVE format ${format}/${bits}-bit`)
  }


  // 32-bit float WAVE.  `chunks` are written ahead of the data chunk.
  static write(channels, rate = 44100, chunks = {}) {
    const nch    = channels.length
    const frames = channels[0].length
    const extra  = Object.entries(chunks)
    let extraLen = 0
    for (const [, bytes] of extra) extraLen += 8 + bytes.length +
      (bytes.length & 1)

    const dataLen = frames * nch * 4
    const out     = new Uint8Array(44 + extraLen + dataLen)
    const view    = new DataView(out.buffer)

    putTag(out, 0, 'RIFF')
    view.setUint32(4, out.length - 8, true)
    putTag(out, 8, 'WAVE')

    putTag(out, 12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 3, true)              // IEEE float
    view.setUint16(22, nch, true)
    view.setUint32(24, rate, true)
    view.setUint32(28, rate * nch * 4, true) // byte rate
    view.setUint16(32, nch * 4, true)        // block align
    view.setUint16(34, 32, true)

    let off = 36
    for (const [id, bytes] of extra) {
      putTag(out, off, id)
      view.setUint32(off + 4, bytes.length, true)
      out.set(bytes, off + 8)
      off += 8 + bytes.length + (bytes.length & 1)
    }

    putTag(out, off, 'data')
    view.setUint32(off + 4, dataLen, true)
    off += 8

    for (let i = 0; i < frames; i++)
      for (let ch = 0; ch < nch; ch++, off += 4)
        view.setFloat32(off, channels[ch][i], true)

    return out
  }
}
