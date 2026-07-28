// Minimal MP4 muxer for a single audio track, AAC or Opus.  WebCodecs'
// AudioEncoder returns raw packets and a decoder description; only the container
// is missing.  This writes the boxes ISO/IEC 14496-12 asks for and nothing more:
// every sample lands in one chunk, so stsc and stco stay single entries.
//
// The two codecs differ only in the sample entry -- `mp4a` carrying an esds for
// AAC, `Opus` carrying a dOps for Opus, the latter per the Opus-in-ISOBMFF
// spec, which is the same pairing Chromium itself writes for audio/mp4.
//
// The media timescale is the sample rate, so every duration here is a sample
// count.

const u16   = n => [n >> 8 & 255, n & 255]
const u24   = n => [n >> 16 & 255, n >> 8 & 255, n & 255]
const u32   = n => [n >>> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255]
const str   = s => [...s].map(c => c.charCodeAt(0))
const zeros = n => new Array(n).fill(0)

// Unity transform, which every file carries whether or not it has video
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32)

const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000,
  12000, 11025, 8000, 7350]


const box = (type, ...parts) => {
  const body = parts.flat()
  return [...u32(body.length + 8), ...str(type), ...body]
}


// MPEG-4 expandable size, in the 4-byte padded form every demuxer accepts
const descr = (tag, ...parts) => {
  const body = parts.flat()
  if (127 < body.length) throw new Error('Descriptor too long')
  return [tag, 0x80, 0x80, 0x80, body.length, ...body]
}


// AAC-LC AudioSpecificConfig, for an encoder that reports no description:
// 5 bits object type (2 = LC), 4 bits rate index, 4 bits channel config
export function makeASC(rate, channels) {
  const i = RATES.indexOf(rate)
  if (i < 0) throw new Error(`Unsupported AAC rate: ${rate}`)

  return [2 << 3 | i >> 1, (i & 1) << 7 | channels << 3]
}


// OpusHead, as Ogg and WebM carry it, is little endian; dOps is big endian and
// drops the magic, so the fields have to be moved across by hand.
const dOps = head => {
  const le = (at, n) => {
    let v = 0
    for (let i = n - 1; 0 <= i; i--) v = v * 256 + head[at + i]
    return v
  }

  const rate = le(12, 4)
  const gain = le(16, 2)

  return box('dOps', [0, head[9]], u16(le(10, 2)), u32(rate), u16(gain), [0])
}


// Run-length the sample deltas, which for AAC collapses to a single entry
const stts = durations => {
  const runs = []

  for (const delta of durations) {
    const last = runs[runs.length - 1]
    if (last && last.delta == delta) last.count++
    else runs.push({count: 1, delta})
  }

  return runs
}


// packets: [{data: Uint8Array, duration: samples}].  `desc` is the encoder's
// decoder description: an AudioSpecificConfig for AAC, an OpusHead for Opus.
export function muxMP4(packets, desc, rate, channels, codec = 'aac') {
  const opus     = codec == 'opus'
  const sizes    = packets.map(p => p.data.length)
  const runs     = stts(packets.map(p => p.duration))
  const duration = packets.reduce((n, p) => n + p.duration, 0)
  const bytes    = sizes.reduce((n, b) => n + b, 0)
  const bitrate  = Math.round(bytes * 8 * rate / duration)

  const ftyp = box('ftyp', str('M4A '), u32(0x200), str('M4A '), str('mp42'),
    str('isom'))

  const moov = mdatAt => box('moov',
    box('mvhd', u32(0), u32(0), u32(0), u32(rate), u32(duration),
      u32(0x10000), u16(0x100), u16(0), zeros(8), MATRIX, zeros(24), u32(2)),

    box('trak',
      box('tkhd', u32(3), u32(0), u32(0), u32(1), u32(0), u32(duration),
        zeros(8), u16(0), u16(0), u16(0x100), u16(0), MATRIX, u32(0), u32(0)),

      box('mdia',
        box('mdhd', u32(0), u32(0), u32(0), u32(rate), u32(duration),
          u16(0x55c4), u16(0)),                      // 'und' language
        box('hdlr', u32(0), u32(0), str('soun'), zeros(12),
          str('SoundHandler'), [0]),

        box('minf',
          box('smhd', u32(0), u16(0), u16(0)),
          box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1)))),

          box('stbl',
            box('stsd', u32(0), u32(1),
              box(opus ? 'Opus' : 'mp4a', zeros(6), u16(1), u16(0), u16(0),
                u32(0), u16(channels), u16(16), u16(0), u16(0),
                u16(rate), u16(0),                   // 16.16 fixed point
                opus ? dOps(desc) : box('esds', u32(0),
                  descr(0x03, u16(1), [0],
                    descr(0x04, [0x40, 0x15], u24(1536 * channels),
                      u32(bitrate), u32(bitrate),
                      descr(0x05, desc)),
                    descr(0x06, [0x02]))))),

            box('stts', u32(0), u32(runs.length),
              runs.flatMap(r => [...u32(r.count), ...u32(r.delta)])),
            box('stsc', u32(0), u32(1), u32(1), u32(packets.length), u32(1)),
            box('stsz', u32(0), u32(0), u32(packets.length),
              sizes.flatMap(u32)),
            box('stco', u32(0), u32(1), u32(mdatAt)))))))

  // stco points into mdat, whose offset depends on moov's own length, so build
  // moov once to measure it and again with the real offset.  Every field is
  // fixed width, so the second pass is the same length as the first.
  const mdatAt = ftyp.length + moov(0).length + 8
  const head   = [...ftyp, ...moov(mdatAt), ...u32(bytes + 8), ...str('mdat')]

  return new Blob([new Uint8Array(head), ...packets.map(p => p.data)],
    {type: 'audio/mp4'})
}
