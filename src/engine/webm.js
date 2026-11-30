// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Minimal WebM (Matroska) muxer for a single Opus track.  WebCodecs will encode
// Opus on any build -- unlike AAC, which needs proprietary codecs -- but hands
// back bare packets, so this wraps them in the container the recordings already
// use.
//
// Every size here is known before writing, so nothing uses the unknown-size
// form: players get a seekable file.  Block timestamps are relative to their
// cluster and only 16 bits wide, hence a new cluster every CLUSTER ms.

const CLUSTER   = 1000        // ms of audio per cluster
const SCALE     = 1000000     // timecode scale, ns per tick: 1ms
const PRE_ROLL  = 80000000    // ns, what Opus asks decoders to discard on seek

const ID = {
  ebml:        [0x1a, 0x45, 0xdf, 0xa3],
  version:     [0x42, 0x86],
  readVersion: [0x42, 0xf7],
  maxID:       [0x42, 0xf2],
  maxSize:     [0x42, 0xf3],
  docType:     [0x42, 0x82],
  docVersion:  [0x42, 0x87],
  docRead:     [0x42, 0x85],
  segment:     [0x18, 0x53, 0x80, 0x67],
  info:        [0x15, 0x49, 0xa9, 0x66],
  scale:       [0x2a, 0xd7, 0xb1],
  muxApp:      [0x4d, 0x80],
  writeApp:    [0x57, 0x41],
  duration:    [0x44, 0x89],
  tracks:      [0x16, 0x54, 0xae, 0x6b],
  entry:       [0xae],
  number:      [0xd7],
  uid:         [0x73, 0xc5],
  type:        [0x83],
  codec:       [0x86],
  private:     [0x63, 0xa2],
  delay:       [0x56, 0xaa],
  preRoll:     [0x56, 0xbb],
  audio:       [0xe1],
  rate:        [0xb5],
  channels:    [0x9f],
  cluster:     [0x1f, 0x43, 0xb6, 0x75],
  timecode:    [0xe7],
  block:       [0xa3],
}

const str = s => [...s].map(c => c.charCodeAt(0))
const i16 = n => [n >> 8 & 255, n & 255]


// Matroska variable-length integer: the leading marker bit says how many bytes
const vint = n => {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = []

      for (let i = len - 1; 0 <= i; i--)
        out.push(Math.floor(n / 2 ** (i * 8)) & 255)

      out[0] |= 1 << (8 - len)

      return out
    }
  }

  throw new Error('Element too large for WebM')
}


// Unsigned integer payloads carry only the bytes they need
const uint = n => {
  const out = []

  do {
    out.unshift(n & 255)
    n = Math.floor(n / 256)
  } while (n)

  return out
}


const f64 = v => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setFloat64(0, v)

  return [...b]
}


// Deep flatten: a cluster is handed a list of blocks, each already a byte list
const el = (id, ...parts) => {
  const body = parts.flat(Infinity)
  return [...id, ...vint(body.length), ...body]
}


// OpusHead, for an encoder that reports no description of its own
const opusHead = (rate, channels) => [...str('OpusHead'), 1, channels,
  0x38, 0x01,                                        // 312 sample pre-skip
  rate & 255, rate >> 8 & 255, rate >> 16 & 255, rate >>> 24 & 255,
  0, 0, 0]


// A webm written as the packets arrive.
//
// The easiest of the three to stream, and for a reason worth knowing: a
// Matroska Segment may declare an unknown length -- all ones -- and a Cluster
// carries the timecode its blocks are relative to, so nothing at the front has
// to know anything about what follows.  That is how a live stream is written,
// and it means no index to keep and nothing to seek back and patch.
//
// The Duration goes out as zero for the same reason.  A player works the
// length out from the clusters; what it costs is a seek bar that only settles
// once the file has been read.
export function webmStream(sink, rate, channels, head = null) {
  head ??= opusHead(rate, channels)

  let open = null       // the cluster being filled
  let at   = 0          // samples written

  const flush = async () => {
    if (!open) return

    await sink.write(new Uint8Array(
      el(ID.cluster, el(ID.timecode, uint(open.ms)), open.blocks)))

    open = null
  }

  return {
    async start() {
      await sink.write(new Uint8Array([
        ...el(ID.ebml,
          el(ID.version, uint(1)),
          el(ID.readVersion, uint(1)),
          el(ID.maxID, uint(4)),
          el(ID.maxSize, uint(8)),
          el(ID.docType, str('webm')),
          el(ID.docVersion, uint(4)),
          el(ID.docRead, uint(2))),

        // The Segment, with a length of all ones: unknown, so everything after
        // this belongs to it, to the end of the file
        ...ID.segment, 0xff,
      ]))

      await sink.write(new Uint8Array([
        ...el(ID.info,
          el(ID.scale, uint(SCALE)),
          el(ID.muxApp, str('skwerl')),
          el(ID.writeApp, str('skwerl')),
          el(ID.duration, f64(0))),

        ...el(ID.tracks,
          el(ID.entry,
            el(ID.number, uint(1)),
            el(ID.uid, uint(1)),
            el(ID.type, uint(2)),
            el(ID.codec, str('A_OPUS')),
            el(ID.private, [...head]),
            el(ID.delay,
              uint(Math.round((head[10] | head[11] << 8) * 1e9 / rate))),
            el(ID.preRoll, uint(PRE_ROLL)),
            el(ID.audio,
              el(ID.rate, f64(rate)),
              el(ID.channels, uint(channels))))),
      ]))
    },


    async packet(p) {
      const ms = Math.round(at * 1000 / rate)

      if (!open || CLUSTER <= ms - open.ms) {
        await flush()
        open = {ms, blocks: []}
      }

      open.blocks.push(el(ID.block, [0x81], i16(ms - open.ms), [0x80],
        [...p.data]))
      at += p.duration
    },


    finish: flush,
  }
}


// packets: [{data: Uint8Array, duration: samples}], head: OpusHead bytes
export function muxWebM(packets, head, rate, channels) {
  head ??= opusHead(rate, channels)

  const total    = packets.reduce((n, p) => n + p.duration, 0)
  const preSkip  = head[10] | head[11] << 8
  const clusters = []
  let at         = 0                                 // samples so far
  let cur        = null

  for (const pkt of packets) {
    const ms = Math.round(at * 1000 / rate)

    if (!cur || CLUSTER <= ms - cur.ms) {
      cur = {ms, blocks: []}
      clusters.push(cur)
    }

    // Track 1, time relative to the cluster, flagged as a keyframe
    cur.blocks.push(el(ID.block, [0x81], i16(ms - cur.ms), [0x80],
      [...pkt.data]))
    at += pkt.duration
  }

  const bytes = [
    ...el(ID.ebml,
      el(ID.version, uint(1)),
      el(ID.readVersion, uint(1)),
      el(ID.maxID, uint(4)),
      el(ID.maxSize, uint(8)),
      el(ID.docType, str('webm')),
      el(ID.docVersion, uint(4)),
      el(ID.docRead, uint(2))),

    ...el(ID.segment,
      el(ID.info,
        el(ID.scale, uint(SCALE)),
        el(ID.muxApp, str('skwerl')),
        el(ID.writeApp, str('skwerl')),
        el(ID.duration, f64(total * 1000 / rate))),

      el(ID.tracks,
        el(ID.entry,
          el(ID.number, uint(1)),
          el(ID.uid, uint(1)),
          el(ID.type, uint(2)),                      // audio
          el(ID.codec, str('A_OPUS')),
          el(ID.private, [...head]),
          el(ID.delay, uint(Math.round(preSkip * 1e9 / rate))),
          el(ID.preRoll, uint(PRE_ROLL)),
          el(ID.audio,
            el(ID.rate, f64(rate)),
            el(ID.channels, uint(channels))))),

      clusters.map(c => el(ID.cluster,
        el(ID.timecode, uint(c.ms)),
        c.blocks)).flat()),
  ]

  return new Blob([new Uint8Array(bytes)], {type: 'audio/webm'})
}
