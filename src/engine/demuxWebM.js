// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// WebM (Matroska) as packets a decoder can be handed.
//
// EBML all the way down: every element is an id, a length and a body, so the
// whole file is walked with one reader.  The audio is in SimpleBlocks inside
// Clusters, and a Cluster carries the timecode its blocks are relative to --
// which is what makes a cluster a place a seek can start, without needing the
// Cues at the end of the file that a stream being recorded never has.
//
// webm.js writes these; this reads them.

const ID = {
  SEGMENT: 0x18538067, INFO:    0x1549a966, SCALE:   0x2ad7b1,
  DURATION: 0x4489,    TRACKS:  0x1654ae6b, ENTRY:   0xae,
  TYPE:    0x83,       CODEC:   0x86,       PRIVATE: 0x63a2,
  AUDIO:   0xe1,       RATE:    0xb5,       CHANS:   0x9f,
  NUMBER:  0xd7,       CLUSTER: 0x1f43b675, TIME:    0xe7,
  SIMPLE:  0xa3,       GROUP:   0xa0,       BLOCK:   0xa1,
}

const CODECS = {A_OPUS: 'opus', A_VORBIS: 'vorbis', A_AAC: 'mp4a.40.2'}

// Elements that hold others.  Everything else is a value, and skipped whole.
const NEST = new Set([ID.SEGMENT, ID.INFO, ID.TRACKS, ID.ENTRY, ID.AUDIO,
  ID.CLUSTER, ID.GROUP])

// A length of all ones is "until the parent ends", which a file still being
// written uses for its Segment
const UNKNOWN = -1


// The id, with its marker bits kept: that is what the constants above are
function idAt(b, at) {
  const first = b[at]
  if (!first) return null

  let len = 1
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++
  if (4 < len) return null

  let v = 0
  for (let i = 0; i < len; i++) v = v * 256 + b[at + i]

  return {value: v, len}
}


// ...and a length, with them stripped
function sizeAt(b, at) {
  const first = b[at]
  if (!first) return null

  let len = 1
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++
  if (8 < len) return null

  let v    = first & (0xff >> len)
  let ones = v == (0xff >> len)

  for (let i = 1; i < len; i++) {
    v = v * 256 + b[at + i]
    if (b[at + i] != 0xff) ones = false
  }

  return {value: ones ? UNKNOWN : v, len}
}


const uint = (b, at, n) => {
  let v = 0
  for (let i = 0; i < n; i++) v = v * 256 + b[at + i]

  return v
}

const float = (b, at, n) => {
  const view = new DataView(b.buffer, b.byteOffset + at, n)

  return n == 4 ? view.getFloat32(0) : view.getFloat64(0)
}


// Every element at one level, as {id, body, end, size}
async function* walk(reader, from, to) {
  for (let at = from; at < to;) {
    const head = await reader.bytes(at, 12)
    if (head.length < 2) return

    const id = idAt(head, 0)
    if (!id) return

    const size = sizeAt(head, id.len)
    if (!size) return

    const body = at + id.len + size.len
    const end  = size.value == UNKNOWN ? to : Math.min(to, body + size.value)

    yield {id: id.value, at, body, end}

    // An unknown length is only ever a container, and the things after it are
    // its children rather than its siblings
    at = size.value == UNKNOWN ? body : end
  }
}


// One SimpleBlock or Block: the track it is on and where its frames start
function blockAt(b) {
  const track = sizeAt(b, 0)
  if (!track) return null

  const at = track.len
  const dt = (b[at] << 8 | b[at + 1]) << 16 >> 16      // signed, relative

  return {track: track.value, dt, flags: b[at + 2], at: at + 3}
}


export default async function demuxWebM(reader) {
  let seg   = null
  let first = 0

  for await (const el of walk(reader, 0, reader.size))
    if (el.id == ID.SEGMENT) {seg = el; break}

  if (!seg) throw new Error('No Segment: not a WebM')

  let scale    = 1e6                 // ns per tick
  let duration = 0
  let track    = null
  let codec    = ''
  let priv     = null
  let rate     = 48000
  let chans    = 2

  // Only as far as the first Cluster: everything that describes the file is
  // ahead of the audio, and walking every cluster of a twelve hour recording
  // to find out what codec it is would be a pass over the whole of it.  Where
  // a seek can land is what the import writes down as it goes (see SampleCache).
  for await (const el of walk(reader, seg.body, seg.end)) {
    if (el.id == ID.CLUSTER) {first = el.at; break}

    if (el.id == ID.INFO)
      for await (const it of walk(reader, el.body, el.end)) {
        const b = await reader.bytes(it.body, it.end - it.body)

        if (it.id == ID.SCALE)    scale    = uint(b, 0, b.length)
        if (it.id == ID.DURATION) duration = float(b, 0, b.length)
      }

    if (el.id != ID.TRACKS) continue

    for await (const entry of walk(reader, el.body, el.end)) {
      if (entry.id != ID.ENTRY) continue

      let isAudio = false
      let num     = 0
      let got     = {}

      for await (const it of walk(reader, entry.body, entry.end)) {
        const b = await reader.bytes(it.body, it.end - it.body)

        if (it.id == ID.TYPE)    isAudio = uint(b, 0, b.length) == 2
        if (it.id == ID.NUMBER)  num     = uint(b, 0, b.length)
        if (it.id == ID.CODEC)   got.codec = String.fromCharCode(...b)
        if (it.id == ID.PRIVATE) got.priv  = b.slice()

        if (it.id == ID.AUDIO)
          for await (const a of walk(reader, it.body, it.end)) {
            const v = await reader.bytes(a.body, a.end - a.body)

            if (a.id == ID.RATE)  got.rate  = float(v, 0, v.length)
            if (a.id == ID.CHANS) got.chans = uint(v, 0, v.length)
          }
      }

      if (!isAudio) continue

      track = num
      codec = got.codec ?? ''
      priv  = got.priv ?? null
      rate  = Math.round(got.rate ?? 48000)
      chans = got.chans ?? 2
    }
  }

  if (track == null) throw new Error('No audio track')

  const config = {codec: CODECS[codec] ?? codec.replace(/^A_/, '').toLowerCase(),
    sampleRate: rate, numberOfChannels: chans}

  if (priv) config.description = priv

  return {
    config,
    rate,
    channels: chans,
    length:   Math.round(duration * scale / 1e9 * rate),
    first,

    // A cluster is where a resume lands: its blocks are timed from its own
    // timecode, so it needs nothing before it to make sense of them
    async *packets(from = first) {
      let base = 0
      let zero = null

      for await (const el of walk(reader, from, seg.end)) {
        if (el.id != ID.CLUSTER) continue

        for await (const it of walk(reader, el.body, el.end)) {
          if (it.id == ID.TIME) {
            const b = await reader.bytes(it.body, it.end - it.body)
            base = uint(b, 0, b.length)
            continue
          }

          // A Block is a SimpleBlock wrapped in a BlockGroup, and reads the
          // same way once it is found
          const inner = it.id == ID.GROUP
            ? (await collect(walk(reader, it.body, it.end)))
              .find(x => x.id == ID.BLOCK)
            : it.id == ID.SIMPLE ? it : null

          if (!inner) continue

          const b   = await reader.bytes(inner.body, inner.end - inner.body)
          const blk = blockAt(b)
          if (!blk || blk.track != track) continue

          if (blk.flags & 0x06)
            throw new Error('Laced WebM blocks are not supported')

          // From where this run started, not from the start of the file: a
          // decoder wants them going up evenly and the caller already knows
          // where in the clip it asked to be
          const ts = (base + blk.dt) * scale / 1000     // µs
          zero ??= ts

          yield {data: b.slice(blk.at), offset: el.at, timestamp: ts - zero}
        }
      }
    },
  }
}


const collect = async it => {
  const out = []
  for await (const x of it) out.push(x)

  return out
}
