// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Ogg Opus as packets a decoder can be handed.
//
// A page at a time: each says which segments it holds and how long they are,
// and a packet is the segments up to one shorter than 255 -- so a packet can
// run over a page boundary and often does.  Pages carry a granule position,
// which for Opus counts output samples at 48k however the stream was recorded,
// and that is what times the whole thing.
//
// A page is where a resume lands.  Only pages that START a packet, because
// beginning in the middle of one decodes to nothing.

const MAGIC = 0x4f676753        // 'OggS'

// Opus frame lengths, in samples at 48k, indexed by the config in the TOC.
// SILK is 10/20/40/60ms, hybrid 10/20, CELT 2.5/5/10/20.
const SILK   = [480, 960, 1920, 2880]
const HYBRID = [480, 960]
const CELT   = [120, 240, 480, 960]


// How many samples a packet decodes to, from its table of contents byte
export function opusFrames(data) {
  if (!data.length) return 0

  const toc  = data[0]
  const cfg  = toc >> 3
  const size = cfg < 12 ? SILK[cfg & 3]
    : cfg < 16 ? HYBRID[cfg & 1] : CELT[cfg & 3]

  switch (toc & 3) {
  case 0: return size
  case 1:
  case 2: return size * 2
  default: return size * (data[1] & 0x3f)
  }
}


// One page, or null where there is not one at `at`
async function pageAt(reader, at) {
  const head = await reader.bytes(at, 27)
  if (head.length < 27) return null

  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  if (view.getUint32(0) != MAGIC) return null

  const type  = head[5]
  const count = head[26]
  const table = await reader.bytes(at + 27, count)
  let bytes   = 0

  for (let i = 0; i < count; i++) bytes += table[i]

  return {at, type, count, table: table.slice(), bytes,
    granule: Number(view.getBigUint64(6, true)),
    serial:  view.getUint32(14, true),
    body:    at + 27 + count,
    end:     at + 27 + count + bytes,
    // A page whose first segment continues the packet before it is not a
    // place anything can start reading
    starts:  !(type & 1)}
}


// Packets out of one page, with what is left over of an unfinished one.
// `carry` is that leftover going in; each packet remembers the page it BEGAN
// on, which is the only page a reader could have resumed from to get it.
async function unpack(reader, page, carry, from = null) {
  const data = await reader.bytes(page.body, page.bytes)
  const out  = []
  let at     = 0
  let run    = carry
  let began  = from

  for (let i = 0; i < page.count; i++) {
    const n = page.table[i]

    if (!run) began = page.at
    run = run ? concat(run, data.subarray(at, at + n)) : data.slice(at, at + n)
    at += n

    // Short segment: that is the end of a packet
    if (n < 255) {
      out.push({data: run, at: began})
      run = null
    }
  }

  return {packets: out, carry: run, from: began}
}


function concat(a, b) {
  const out = new Uint8Array(a.length + b.length)

  out.set(a)
  out.set(b, a.length)

  return out
}


export default async function demuxOgg(reader) {
  const head = await pageAt(reader, 0)
  if (!head) throw new Error('No Ogg page: not an Ogg file')

  const first = await unpack(reader, head, null)
  const id    = first.packets[0]?.data ?? new Uint8Array(0)
  const magic = String.fromCharCode(...id.subarray(0, 8))
  if (magic != 'OpusHead') throw new Error(`Unsupported Ogg stream: ${magic}`)

  const chans   = id[9]
  const preSkip = id[10] | (id[11] << 8)
  const serial  = head.serial

  // OpusHead, then OpusTags, then the audio.  The tags can run over more than
  // one page, so pages are taken until two packets have come out of them.
  let at    = head.end
  let audio = head.end
  let carry = first.carry
  let seen  = first.packets.length

  while (at < reader.size && seen < 2) {
    const p = await pageAt(reader, at)
    if (!p) break

    const got = await unpack(reader, p, carry)

    carry = got.carry
    seen += got.packets.length
    at    = audio = p.end
  }

  // The last granule is the length, less what the encoder asks be discarded.
  // Found by looking for the last page in the tail of the file rather than by
  // walking to it: a twelve hour recording is a hundred thousand pages.
  const tailAt = Math.max(0, reader.size - (1 << 16))
  const tail   = await reader.bytes(tailAt, reader.size - tailAt)
  let last     = 0

  for (let i = tail.length - 27; 0 <= i && !last; i--) {
    if (tail[i] != 0x4f || tail[i + 1] != 0x67 || tail[i + 2] != 0x67 ||
        tail[i + 3] != 0x53) continue

    const p = await pageAt(reader, tailAt + i)

    // A page that ends no packet carries -1 rather than a position
    if (p && p.serial == serial && p.granule < Number.MAX_SAFE_INTEGER)
      last = p.granule
  }

  return {
    config: {codec: 'opus', sampleRate: 48000, numberOfChannels: chans,
      description: id.slice()},
    rate:     48000,
    channels: chans,
    length:   Math.max(0, last - preSkip),
    first:    audio,

    async *packets(from = audio) {
      let at    = from
      let carry = null
      let began = null
      let ts    = 0
      let head  = true

      while (at < reader.size) {
        const page = await pageAt(reader, at)

        // A hole, or a tag glued on the end: look for the next page
        if (!page) {at++; continue}

        if (page.serial == serial) {
          const got = await unpack(reader, page, carry, began)

          carry = got.carry
          began = got.from

          // Landing on a page that continues a packet, the first thing that
          // comes off it is the tail of one that began somewhere unread
          for (const p of got.packets.slice(head && !page.starts ? 1 : 0)) {
            const n = opusFrames(p.data)

            yield {data: p.data, offset: p.at, samples: n,
              timestamp: ts, duration: n / 48000 * 1e6}

            ts += n / 48000 * 1e6
          }

          head = false
        }

        at = page.end
      }
    },
  }
}
