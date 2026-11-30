// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// MP4 / M4A as packets a decoder can be handed.
//
// The opposite problem to an mp3: everything is written down, in a sample
// table that has to be assembled before a single packet can be read.  Four
// tables between them say how long each sample is, how big it is, which chunk
// it is in and where that chunk sits -- so this walks the chunks once and
// flattens them into one offset and one size per sample.
//
// That table IS the seek index, and an exact one: nothing has to be guessed
// from a bitrate and there is no scanning.  Twelve hours of AAC is under two
// million samples, which is a few tens of megabytes of typed arrays -- worth
// it once at import, and again for the region an export decodes.
//
// mp4.js writes these boxes; this reads them.

const tag = (b, at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])


// Every box at one level: {type, at, body, end}
async function boxes(reader, from, to) {
  const out = []

  for (let at = from; at + 8 <= to;) {
    const head = await reader.view(at, 16)
    if (head.byteLength < 8) break

    let size = head.getUint32(0)
    let body = at + 8

    if (size == 1) {           // 64-bit, for a mdat past four gigabytes
      size = Number(head.getBigUint64(8))
      body = at + 16
    } else if (!size) size = to - at

    if (size < 8) break

    out.push({type: tag(new Uint8Array(head.buffer, head.byteOffset, 8), 4),
      at, body, end: at + size})

    at += size
  }

  return out
}


const find = (list, type) => list.find(b => b.type == type)


// The whole of a box, which the tables and the codec setup are small enough
// for.  A sample table for twelve hours is a few tens of megabytes.
const load = async (reader, box) =>
  reader.view(box.body, box.end - box.body)


// A tag-length-value descriptor chain, which is how esds carries the AAC
// setup.  Lengths are seven bits to the byte, high bit meaning "another".
function descriptor(b, at, end, want) {
  while (at + 2 <= end) {
    const tag = b[at++]
    let len   = 0

    for (let i = 0; i < 4 && at < end; i++) {
      len = (len << 7) | (b[at] & 0x7f)
      if (!(b[at++] & 0x80)) break
    }

    if (tag == want) return b.subarray(at, at + len)

    // ES and DecoderConfig hold the one that is wanted inside them, past a
    // fixed header each -- the ES one's length depending on three flags in it
    if (tag == 3) {
      const flags = b[at + 2]
      let skip    = 3

      if (flags & 0x80) skip += 2
      if (flags & 0x40) skip += 1 + b[at + skip]
      if (flags & 0x20) skip += 2

      at += skip

    } else if (tag == 4) at += 13
    else at += len
  }

  return null
}


// What a decoder is set up with for Opus is the OpusHead, as Ogg and WebM
// carry it.  An mp4 does not: dOps is the same fields big endian and without
// the magic, so they have to be moved back across (see mp4.js, which writes
// them the other way).
function opusHead(d) {
  const out  = new Uint8Array(19)
  const head = 'OpusHead'

  for (let i = 0; i < 8; i++) out[i] = head.charCodeAt(i)

  const view = new DataView(out.buffer)

  out[8] = 1                                  // version, as Ogg numbers it
  out[9] = d.getUint8(1)                      // channels
  view.setUint16(10, d.getUint16(2), true)    // pre-skip
  view.setUint32(12, d.getUint32(4), true)    // input rate
  view.setUint16(16, d.getUint16(8), true)    // output gain
  out[18] = d.getUint8(10)                    // channel mapping family

  return out
}


export default async function demuxMP4(reader) {
  const top  = await boxes(reader, 0, reader.size)
  const moov = find(top, 'moov')
  if (!moov) throw new Error('No moov box: not an MP4')

  // The audio track, which is the one whose handler says so
  let trak = null

  for (const t of (await boxes(reader, moov.body, moov.end))) {
    if (t.type != 'trak') continue

    const mdia = find(await boxes(reader, t.body, t.end), 'mdia')
    if (!mdia) continue

    const parts = await boxes(reader, mdia.body, mdia.end)
    const hdlr  = find(parts, 'hdlr')
    const h     = hdlr && await load(reader, hdlr)

    if (h && tag(new Uint8Array(h.buffer, h.byteOffset, 12), 8) == 'soun') {
      trak = {mdia, parts}
      break
    }
  }

  if (!trak) throw new Error('No audio track')

  const mdhd  = await load(reader, find(trak.parts, 'mdhd'))
  const full  = mdhd.getUint8(0) == 1
  const scale = full ? mdhd.getUint32(20) : mdhd.getUint32(12)
  const dur   = full ? Number(mdhd.getBigUint64(24)) : mdhd.getUint32(16)

  const minf = find(trak.parts, 'minf')
  const stbl = find(await boxes(reader, minf.body, minf.end), 'stbl')
  const tabs = await boxes(reader, stbl.body, stbl.end)

  // --- What the decoder is set up with ---------------------------------------
  const sd    = find(tabs, 'stsd')
  const stsd  = await load(reader, sd)
  const bytes = new Uint8Array(stsd.buffer, stsd.byteOffset, stsd.byteLength)
  const kind  = tag(bytes, 12)                 // 'mp4a', 'Opus', ...

  // An AudioSampleEntry: 8 for the box, 8 more to the data reference, then the
  // 20 that carry the channel count and the rate as 16.16
  const chans = stsd.getUint16(32) || 2
  const rate  = stsd.getUint16(40) || 48000
  const inner = await boxes(reader, sd.body + 8 + 36, sd.end)

  let config = {sampleRate: rate, numberOfChannels: chans}

  if (kind == 'mp4a') {
    const esds = find(inner, 'esds')
    const d    = esds && await load(reader, esds)
    const b    = d && new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
    const asc  = b && descriptor(b, 4, b.length, 5)

    // The object type is the top five bits of the setup, which is what the
    // codec string has to name
    config.codec = `mp4a.40.${asc ? asc[0] >> 3 : 2}`
    if (asc) config.description = asc.slice()

  } else if (kind == 'Opus') {
    const dops = find(inner, 'dOps')

    config.codec = 'opus'
    if (dops) config.description = opusHead(await load(reader, dops))

  } else config.codec = kind

  // --- The sample table ------------------------------------------------------
  const stts = await load(reader, find(tabs, 'stts'))
  const stsz = await load(reader, find(tabs, 'stsz'))
  const stsc = await load(reader, find(tabs, 'stsc'))
  const co64 = find(tabs, 'co64')
  const stco = await load(reader, co64 ?? find(tabs, 'stco'))

  const count  = stsz.getUint32(8)
  const fixed  = stsz.getUint32(4)
  const chunks = stco.getUint32(4)
  const runs   = stsc.getUint32(4)

  const offset = new Float64Array(count)
  const size   = new Uint32Array(count)
  const time   = new Float64Array(count)

  // Chunks say how many samples they hold in runs, so the run has to be
  // carried forward until the chunk the next one starts at
  let run  = 0
  let per  = 0
  let next = 0
  let s    = 0

  for (let c = 0; c < chunks && s < count; c++) {
    while (next <= c && run < runs) {
      per  = stsc.getUint32(8 + run * 12 + 4)
      run++
      next = run < runs ? stsc.getUint32(8 + run * 12) - 1 : Infinity
    }

    let at = co64 ? Number(stco.getBigUint64(8 + c * 8))
      : stco.getUint32(8 + c * 4)

    for (let i = 0; i < per && s < count; i++, s++) {
      offset[s] = at
      size[s]   = fixed || stsz.getUint32(12 + s * 4)
      at       += size[s]
    }
  }

  // ...and durations the same way, in runs of (count, delta)
  const spans = stts.getUint32(4)
  let ts = 0
  s = 0

  for (let r = 0; r < spans && s < count; r++) {
    const n  = stts.getUint32(8 + r * 8)
    const dt = stts.getUint32(8 + r * 8 + 4)

    for (let i = 0; i < n && s < count; i++, s++) {
      time[s] = ts
      ts += dt
    }
  }

  const perSample = count ? ts / count : 1024

  return {
    config,
    rate:     config.sampleRate,
    channels: config.numberOfChannels,
    // AAC carries the frame before the one wanted in its overlap, and Opus
    // asks for 80ms of pre-roll.  Two frames covers both.
    preroll:  2,
    length:   Math.round(dur / scale * config.sampleRate),
    samples:  count,
    first:    0,

    // Where the sample covering `at` seconds starts, as an offset to hand
    // back to packets()
    seek(at) {
      const want = at * scale
      let lo = 0
      let hi = count - 1

      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (time[mid] <= want) lo = mid
        else hi = mid - 1
      }

      return lo
    },

    timeOf: i => time[Math.min(i, count - 1)] / scale,

    // From a sample number, not a byte offset: an MP4 is addressed by its
    // table and nothing has to be scanned for
    async *packets(from = 0) {
      for (let i = Math.max(0, from); i < count; i++) {
        const data = await reader.bytes(offset[i], size[i])
        if (data.length < size[i]) return

        yield {data: data.slice(), offset: i,
          samples: Math.round(perSample / scale * config.sampleRate),
          timestamp: (time[i] - time[from]) / scale * 1e6,
          duration: perSample / scale * 1e6}
      }
    },
  }
}
