// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// MPEG audio (layers I, II and III) as packets a decoder can be handed.
//
// There is no index in an mp3 and nothing says how long one is: the file is a
// run of frames, each with a header saying how long IT is.  So the frames are
// walked, and where each one starts is what the seek index is built out of
// (see SampleCache) -- which is exact, unlike scaling a byte offset by a bitrate
// that a VBR file does not have.
//
// A decoder cannot start cleanly on any frame either.  Layer III carries part
// of a frame's data in the frames before it (the bit reservoir) and its
// synthesis window spans frames, so a seek decodes some frames early and
// throws them away; PREROLL is how many.

const RATES  = [44100, 48000, 32000]
const V_BITS = [
  [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
  [0, 32, 48, 56,  64,  80,  96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
  [0, 32, 40, 48,  56,  64,  80,  96, 112, 128, 160, 192, 224, 256, 320, 0],
]
const V2_BITS = [
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
  [0,  8, 16, 24, 32, 40, 48,  56,  64,  80,  96, 112, 128, 144, 160, 0],
  [0,  8, 16, 24, 32, 40, 48,  56,  64,  80,  96, 112, 128, 144, 160, 0],
]

// Frames a decoder is given before the one that is wanted, so what comes out
// of the wanted one is right.  Ten is what the reservoir can reach back over.
export const PREROLL = 10


// A frame header, or null where those four bytes are not one
export function frameOf(b, at) {
  if (b[at] != 0xff || (b[at + 1] & 0xe0) != 0xe0) return null

  const ver   = (b[at + 1] >> 3) & 3     // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layer = (b[at + 1] >> 1) & 3     // 3 = I, 2 = II, 1 = III
  const bits  = (b[at + 2] >> 4) & 15
  const rate  = (b[at + 2] >> 2) & 3
  const pad   = (b[at + 2] >> 1) & 1

  if (ver == 1 || !layer || bits == 15 || !bits || rate == 3) return null

  const mpeg1 = ver == 3
  const table = (mpeg1 ? V_BITS : V2_BITS)[3 - layer]
  const kbps  = table[bits]
  const hz    = RATES[rate] / (mpeg1 ? 1 : ver == 2 ? 2 : 4)
  if (!kbps) return null

  // Layer I counts in slots of four bytes and holds 384 samples; the others
  // count in bytes.  Layer III at MPEG2 or 2.5 is half a frame long.
  const samples = layer == 3 ? 384 : layer == 2 ? 1152 : mpeg1 ? 1152 : 576
  const size = layer == 3
    ? (12000 * kbps / hz + pad) * 4 | 0
    : (samples / 8 * 1000 * kbps / hz + pad) | 0

  const channels = ((b[at + 3] >> 6) & 3) == 3 ? 1 : 2
  const crc      = b[at + 1] & 1 ? 0 : 2
  const side     = mpeg1 ? (channels == 1 ? 17 : 32)
    : (channels == 1 ? 9 : 17)

  // Where the side info ends, from the start of the frame: what a Xing header
  // sits behind
  return {size, samples, rate: hz, channels, xing: 4 + crc + side}
}


// Four bytes that look like a header AND are followed by another one where
// this one says it ends.  A stray 0xff inside the audio is common; two in a
// row that agree is not.
async function sync(reader, from) {
  for (let at = from; at < reader.size;) {
    const b = await reader.bytes(at, 1 << 16)
    if (b.length < 4) return -1

    for (let i = 0; i + 4 <= b.length; i++) {
      const head = frameOf(b, i)
      if (!head) continue

      const next = await reader.bytes(at + i + head.size, 4)
      if (next.length < 4 || frameOf(next, 0)) return at + i
    }

    at += Math.max(1, b.length - 4)
  }

  return -1
}


// ID3v2 at the front, whose size is stored seven bits to the byte
async function skipTag(reader) {
  const b = await reader.bytes(0, 10)
  if (b.length < 10 || b[0] != 0x49 || b[1] != 0x44 || b[2] != 0x33) return 0

  const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]

  return 10 + size + (b[5] & 0x10 ? 10 : 0)
}


export default async function demuxMP3(reader) {
  const start = await sync(reader, await skipTag(reader))
  if (start < 0) throw new Error('No MPEG audio found')

  const head = frameOf(await reader.bytes(start, 4), 0)

  // Xing or Info: the first frame carries the count instead of audio, which is
  // the only place a VBR file says how long it is
  const first = await reader.bytes(start, head.size)
  const tag   = String.fromCharCode(...first.subarray(head.xing, head.xing + 4))
  let frames  = 0
  let skip    = 0

  if (tag == 'Xing' || tag == 'Info') {
    const view = new DataView(first.buffer, first.byteOffset, first.byteLength)

    if (first[head.xing + 7] & 1) frames = view.getUint32(head.xing + 8)
    skip = head.size
  }

  // Where there is no Xing header this is what a file this long WOULD hold at
  // the first frame's bitrate.  Only the progress bar reads it; what gets
  // written is what the decoder actually hands back.
  const total = frames ? frames * head.samples
    : Math.round((reader.size - start) / head.size * head.samples)

  return {
    config: {codec: 'mp3', sampleRate: head.rate,
      numberOfChannels: head.channels},
    rate:     head.rate,
    channels: head.channels,
    preroll:  PREROLL,
    length:   total,
    first:    start + skip,

    // Every frame from `from`, which is a byte offset a frame starts at.
    // Timestamps run from zero there rather than from the start of the file:
    // what a decoder needs is that they go up evenly, and what the caller
    // wants is where in the CLIP it asked to be, which it already knows.
    async *packets(from = start + skip) {
      let at = from
      let ts = 0

      while (at < reader.size) {
        const b = await reader.bytes(at, 4)
        const f = b.length == 4 && frameOf(b, 0)

        // A tag glued on the end, or a hole: find the next real frame
        if (!f) {
          const next = await sync(reader, at + 1)
          if (next < 0) return

          at = next
          continue
        }

        const data = await reader.bytes(at, f.size)
        if (data.length < f.size) return

        yield {data: data.slice(), offset: at, samples: f.samples,
          timestamp: ts, duration: f.samples / f.rate * 1e6}

        ts += f.samples / f.rate * 1e6
        at += f.size
      }
    },
  }
}
