// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Minimal FLAC decoder: metadata blocks, then frames of constant, verbatim,
// fixed and LPC subframes, into per-channel Float32Arrays.  Read only -- the
// app writes wav and hands the compressed formats to the browser.
//
// Hand rolled rather than given to WebCodecs for the reason the wav reader is:
// a FLAC frame carries no length, so FINDING one is already most of decoding
// it, and having the decoder here means a frame's byte offset is an exact
// resume point (see engine/audioSource.js) and that the import pipeline can be
// tested in Node, where there are no codecs at all (see test/flac.js).
//
// Samples are carried as Numbers, not int32.  An LPC sum is the sample depth
// plus the coefficient precision plus the order -- 44 bits for a 24-bit file --
// which only a double holds.

// Block sizes by their code; 0 is "in the header", 6 and 7 are read from it
const BLOCK = [0, 192, 576, 1152, 2304, 4608, 0, 0,
  256, 512, 1024, 2048, 4096, 8192, 16384, 32768]

// ...and sample rates, where 0 means STREAMINFO's and 12-14 are in the header
const RATE = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000,
  32000, 44100, 48000, 96000]

const DEPTH = [0, 8, 12, 0, 16, 20, 24, 32]

// The fixed predictors: the coefficients of the nth difference
const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]]

// Which channel of a stereo pair holds the difference, by channel assignment.
// It is the one carrying an extra bit, and the one the other is rebuilt from.
const SIDE = {8: 1, 9: 0, 10: 1}

const tag = (b, at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])


// Both CRCs run MSB first from zero, over whole bytes
const crcTable = (poly, bits) => {
  const top  = 1 << (bits - 1)
  const mask = (1 << bits) - 1
  const out  = new Uint16Array(256)

  for (let i = 0; i < 256; i++) {
    let v = bits == 8 ? i : i << 8

    for (let k = 0; k < 8; k++) v = ((v << 1) ^ (v & top ? poly : 0)) & mask

    out[i] = v
  }

  return out
}

const CRC8  = crcTable(0x07, 8)       // x^8 + x^2 + x + 1
const CRC16 = crcTable(0x8005, 16)    // x^16 + x^15 + x^2 + 1


const crc8 = (b, from, to) => {
  let v = 0
  for (let i = from; i < to; i++) v = CRC8[v ^ b[i]]
  return v
}


const crc16 = (b, from, to) => {
  let v = 0

  for (let i = from; i < to; i++)
    v = ((v << 8) ^ CRC16[((v >> 8) ^ b[i]) & 0xff]) & 0xffff

  return v
}


// Bits out of a byte array, most significant first.  The window is an int32,
// so reads are up to 24 bits at a time and wider ones are made of two.
class Bits {
  constructor(b, at = 0) {
    this.b   = b
    this.at  = at       // next byte to load
    this.acc = 0
    this.n   = 0        // bits of it held
  }


  // Running out is not corruption: a streaming reader sees it when a frame
  // straddles the end of its window, and comes back with more (see openFLAC)
  fill(n) {
    while (this.n < n) {
      if (this.b.length <= this.at) throw new RangeError('Truncated FLAC frame')

      this.acc = ((this.acc << 8) | this.b[this.at++]) >>> 0
      this.n  += 8
    }
  }


  read(n) {
    if (24 < n) return this.read(n - 24) * 0x1000000 + this.read(24)

    this.fill(n)
    this.n -= n

    return (this.acc >>> this.n) & ((1 << n) - 1)
  }


  signed(n) {
    const v = this.read(n)
    return 2 ** (n - 1) <= v ? v - 2 ** n : v
  }


  // Zeros up to the next one bit, which is how a Rice quotient is written
  unary() {
    let q = 0

    for (;;) {
      if (!this.n) this.fill(8)

      const held = (this.acc << (32 - this.n)) >>> 0

      if (held) {
        const z = Math.clz32(held)

        this.n -= z + 1
        return q + z
      }

      q     += this.n
      this.n = 0
    }
  }


  // A number written the way UTF-8 writes one: the frame or sample number.
  // Up to seven bytes, since a sample number is 36 bits.
  utf8() {
    const b0 = this.read(8)
    if (b0 < 0x80) return b0

    let mask = 0x40
    let more = 0

    while (b0 & mask) {mask >>= 1; more++}

    let v = b0 & (mask - 1)
    for (let i = 0; i < more; i++) v = v * 64 + (this.read(8) & 0x3f)

    return v
  }


  // Drop a partial byte, and say where the next whole one is
  align() {
    this.n -= this.n & 7
    return this.at - (this.n >> 3)
  }
}


// The prediction error, Rice coded in partitions.  A partition's parameter can
// escape to a raw bit depth, which is how a stretch that does not compress is
// written -- and zero of those bits means the stretch is silence.
function residual(r, len, order, out) {
  const method = r.read(2)
  if (1 < method) throw new Error(`Reserved FLAC residual method ${method}`)

  const bits  = method ? 5 : 4
  const esc   = method ? 31 : 15
  const parts = 1 << r.read(4)
  const size  = len / parts
  let at      = order      // the first partition is short by the warm-up

  for (let p = 0; p < parts; p++) {
    const end   = size * (p + 1)
    const param = r.read(bits)

    if (param == esc) {
      const raw = r.read(5)

      for (; at < end; at++) out[at] = raw ? r.signed(raw) : 0

    } else {
      const div = 2 ** param

      for (; at < end; at++) {
        const v = r.unary() * div + r.read(param)

        // Folded: even is positive, odd is the negative below it
        out[at] = v % 2 ? -(v + 1) / 2 : v / 2
      }
    }
  }
}


function fixed(r, len, bps, order, out) {
  for (let i = 0; i < order; i++) out[i] = r.signed(bps)

  residual(r, len, order, out)

  const c = FIXED[order]

  for (let i = order; i < len; i++) {
    let p = 0
    for (let j = 0; j < order; j++) p += c[j] * out[i - 1 - j]
    out[i] += p
  }
}


function lpc(r, len, bps, order, out) {
  for (let i = 0; i < order; i++) out[i] = r.signed(bps)

  const prec  = r.read(4) + 1
  if (prec == 16) throw new Error('Invalid FLAC LPC precision')

  const shift = r.signed(5)
  const c     = new Float64Array(order)

  for (let i = 0; i < order; i++) c[i] = r.signed(prec)

  residual(r, len, order, out)

  // Floored and not truncated: the spec's shift is arithmetic, and a negative
  // prediction truncated towards zero is off by one
  const div = 2 ** shift

  for (let i = order; i < len; i++) {
    let p = 0
    for (let j = 0; j < order; j++) p += c[j] * out[i - 1 - j]
    out[i] += Math.floor(p / div)
  }
}


// One channel of a frame.  `bps` is the frame's depth, already carrying the
// extra bit where this channel holds a difference.
function subframe(r, len, bps, out) {
  r.read(1)                                     // padding, always zero
  const type = r.read(6)

  // Low bits that are zero in every sample are not written; they go back on
  // at the end
  const wasted = r.read(1) ? r.unary() + 1 : 0

  bps -= wasted

  if (!type) out.fill(r.signed(bps), 0, len)
  else if (type == 1) for (let i = 0; i < len; i++) out[i] = r.signed(bps)
  else if (8 <= type && type < 13) fixed(r, len, bps, type - 8, out)
  else if (32 <= type) lpc(r, len, bps, (type & 31) + 1, out)
  else throw new Error(`Reserved FLAC subframe type ${type}`)

  if (wasted) {
    const mul = 2 ** wasted
    for (let i = 0; i < len; i++) out[i] *= mul
  }
}


// A frame's header.  Everything in it may disagree with STREAMINFO and the
// frame's own word is the one that counts, which is what makes a frame
// decodable on its own.
function frameHead(r, info, from) {
  if (r.read(14) != 0x3ffe) throw new Error('Lost FLAC frame sync')

  // Reserved, then the blocking strategy -- which only says whether the number
  // below counts frames or samples, and nothing here reads it either way
  r.read(2)

  // Codes: the two that can be "in the header" are read after the number below
  const block = r.read(4)
  const rate  = r.read(4)
  const chans = r.read(4)
  const depth = r.read(3)

  r.read(1)                                     // reserved
  r.utf8()                                      // frame or sample number

  const len = block == 6 ? r.read(8) + 1 : block == 7 ? r.read(16) + 1
    : BLOCK[block]

  const hz = rate == 12 ? r.read(8) * 1000 : rate == 13 ? r.read(16)
    : rate == 14 ? r.read(16) * 10 : RATE[rate] || info.rate

  // The header's own CRC, which is what tells a frame from a byte offset that
  // only looks like one -- a resume token out of an index, say
  const at = r.align()

  if (r.read(8) != crc8(r.b, from, at))
    throw new Error('Bad FLAC frame header CRC')

  if (!len) throw new Error('Reserved FLAC block size')
  if (10 < chans) throw new Error(`Reserved FLAC channels ${chans}`)

  return {len, rate: hz, bits: DEPTH[depth] || info.bits, chans}
}


export default class FlacFile {
  // What a reader has to know before the first frame
  static streamInfo(b) {
    const r = new Bits(b)

    return {
      minBlock: r.read(16),
      maxBlock: r.read(16),
      minFrame: r.read(24),
      maxFrame: r.read(24),
      rate:     r.read(20),
      channels: r.read(3) + 1,
      bits:     r.read(5) + 1,
      samples:  r.read(36),
    }
  }


  // The metadata, and where the frames start, as {info, at}.  Null where
  // `bytes` does not hold all of it: a block can carry cover art, so a
  // streaming reader has to be ready to come back with more.
  static head(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)

    if (tag(b, 0) != 'fLaC') throw new Error('Not a FLAC file')

    let info = null

    for (let at = 4; ;) {
      if (b.length < at + 4) return null

      const last = b[at] & 0x80
      const type = b[at] & 0x7f
      const size = (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]

      if (!type) {
        if (b.length < at + 4 + size) return null
        info = FlacFile.streamInfo(b.subarray(at + 4, at + 4 + size))
      }

      at += 4 + size

      if (last) {
        if (!info) throw new Error('FLAC stream has no STREAMINFO')
        return {info, at}
      }
    }
  }


  // The frame at `at`, as {chans, len, next}: per-channel Float32, and where
  // the frame after it begins.  Throws RangeError where the bytes run out.
  static frame(bytes, at, info) {
    const r = new Bits(bytes, at)
    const h = frameHead(r, info, at)
    const n = h.chans < 8 ? h.chans + 1 : 2
    const side = SIDE[h.chans]
    const raw  = []

    for (let c = 0; c < n; c++) {
      raw.push(new Float64Array(h.len))
      subframe(r, h.len, h.bits + (c == side ? 1 : 0), raw[c])
    }

    // The pair rebuilt from whichever of the three differences was written
    if (h.chans == 8) for (let i = 0; i < h.len; i++)
      raw[1][i] = raw[0][i] - raw[1][i]

    else if (h.chans == 9) for (let i = 0; i < h.len; i++)
      raw[0][i] += raw[1][i]

    else if (h.chans == 10) for (let i = 0; i < h.len; i++) {
      const d = raw[1][i]
      // The mid channel dropped the bit the side channel's parity carries
      const m = raw[0][i] * 2 + Math.abs(d % 2)

      raw[0][i] = (m + d) / 2
      raw[1][i] = (m - d) / 2
    }

    const end  = r.align()
    const next = end + 2

    if (bytes.length < next) throw new RangeError('Truncated FLAC frame')

    const want = (bytes[end] << 8) | bytes[end + 1]
    if (crc16(bytes, at, end) != want) throw new Error('Bad FLAC frame CRC')

    const scale = 1 / 2 ** (h.bits - 1)
    const chans = raw.map(ch => {
      const out = new Float32Array(h.len)
      for (let i = 0; i < h.len; i++) out[i] = ch[i] * scale
      return out
    })

    return {chans, len: h.len, next}
  }


  // A whole file: {rate, bits, channels: [Float32Array], info}
  static parse(buffer) {
    const b    = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
    const head = FlacFile.head(b)

    if (!head) throw new Error('Truncated FLAC metadata')

    const {info} = head
    const parts  = []
    let len      = 0

    // The declared length ends it where there is one, so a tag glued on the
    // end of the file is not read as a frame
    for (let at = head.at;
      at < b.length && (!info.samples || len < info.samples);) {
      const f = FlacFile.frame(b, at, info)

      parts.push(f.chans)
      len += f.len
      at   = f.next
    }

    const channels = Array.from({length: info.channels},
      () => new Float32Array(len))
    let at = 0

    for (const p of parts) {
      for (let c = 0; c < channels.length; c++) channels[c].set(p[c], at)
      at += p[0].length
    }

    return {rate: info.rate, bits: info.bits, channels, info}
  }
}
