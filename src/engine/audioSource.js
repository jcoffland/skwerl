import BlobReader from './blobReader.js'
import WaveFile   from '../algo/WaveFile.js'
import {demux}    from './demux.js'

// A blob decoded in order, without ever holding it.
//
// `decodeAudioData` cannot do this: it wants the whole compressed file in
// memory and hands back the whole decoded result, which for twelve hours is
// sixteen gigabytes and the end of the tab.  So the container is walked into
// packets (see demux.js) and those go through WebCodecs a few at a time, or --
// for a wav -- straight off the disk with no decoder at all.
//
// What comes out are blocks of float samples in order, each with the token
// needed to start reading again from it.  An import writes one of those tokens
// down every few seconds and hands it back later to decode a region for an
// export (see WaveCache).
//
// Resuming is not sample exact and is not meant to be: a decoder started in
// the middle of a stream takes a few frames to be right, so what is asked for
// is a token from BEFORE the wanted audio and the samples in between are
// thrown away.  That is what makes the index's spacing the pre-roll, and why
// no format here has to say how much pre-roll it needs.

// Samples per block handed out of a wav, and how deep the decoder's queue is
// allowed to get before the packets stop being fed to it
const WAV_BLOCK = 65536
const QUEUE     = 24

const tag = (b, at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])


// PCM in a RIFF wrapper: the one case where a token is just a sample number
// and reading is exact wherever it starts
async function openWAV(reader) {
  let fmt  = null
  let data = null

  for (let at = 12; at + 8 <= reader.size && !(fmt && data);) {
    const head = await reader.view(at, 8)
    const id   = tag(new Uint8Array(head.buffer, head.byteOffset, 8), 0)
    const size = head.getUint32(4, true)

    if (id == 'fmt ')      fmt  = {at: at + 8, size}
    else if (id == 'data') data = {at: at + 8, size}

    at += 8 + size + (size & 1)
  }

  if (!fmt || !data) throw new Error('Not a WAVE file')

  const f = await reader.view(fmt.at, fmt.size)
  const channels = f.getUint16(2, true)
  const rate     = f.getUint32(4, true)
  const bits     = f.getUint16(14, true)
  let format     = f.getUint16(0, true)

  // WAVE_FORMAT_EXTENSIBLE: the real tag is in the extension GUID
  if (format == 0xfffe) format = f.getUint16(24, true)

  const stride = (bits >> 3) * channels
  // A size of zero, or all ones, is a wav that was streamed and never went
  // back to write down how long it turned out to be
  const bytes  = Math.min(data.size || Infinity, reader.size - data.at)
  const length = Math.floor(bytes / stride)

  return {
    rate, channels, length, kind: 'wav',

    async *blocks(from = 0) {
      for (let at = from; at < length;) {
        const n   = Math.min(WAV_BLOCK, length - at)
        const b   = await reader.bytes(data.at + at * stride, n * stride)
        const v   = new DataView(b.buffer, b.byteOffset, b.byteLength)
        const get = WaveFile.reader(format, bits, v)
        const out = Array.from({length: channels},
          () => new Float32Array(n))

        for (let c = 0; c < channels; c++)
          for (let i = 0; i < n; i++)
            out[c][i] = get(i * stride + c * (bits >> 3))

        yield {chans: out, len: n, token: at}
        at += n
      }
    },
  }
}


// Everything else: packets through WebCodecs.  The queue is kept shallow --
// the decoder is faster than the disk it is writing to, and letting it run
// ahead only builds up AudioData that has to be held.
async function openCoded(blob) {
  const d = await demux(blob)

  return {
    rate: d.rate, channels: d.channels, length: d.length, kind: d.kind,

    async *blocks(from = d.first) {
      const out     = []
      const pending = []
      let last      = from
      let fail      = null

      // Decoders answer in decode order, so the packet a block came from is
      // the oldest one not yet answered for.  That association is what makes
      // an index entry exact: resuming at a block's token starts the decoder
      // on the very packet that produced it, so the samples that come back
      // begin where the entry says they do.
      const dec = new AudioDecoder({
        output: data => out.push({data, token: pending.shift() ?? last}),
        error:  e => {fail = e},
      })

      dec.configure(d.config)

      // Whatever has been decoded, as float, with the AudioData closed behind
      // it: those hold real memory and a garbage collector is not what keeps
      // an import inside its budget
      const take = () => {
        const got = []

        while (out.length) {
          const {data, token} = out.shift()
          const n     = data.numberOfFrames
          const chans = []

          for (let c = 0; c < data.numberOfChannels; c++) {
            const buf = new Float32Array(n)

            data.copyTo(buf, {planeIndex: c, format: 'f32-planar'})
            chans.push(buf)
          }

          data.close()
          last = token
          got.push({chans, len: n, token})
        }

        return got
      }

      try {
        for await (const p of d.packets(from)) {
          if (fail) throw fail

          pending.push(p.offset)
          dec.decode(new EncodedAudioChunk({type: 'key', data: p.data,
            timestamp: p.timestamp, duration: p.duration}))

          for (const block of take()) yield block

          if (QUEUE < dec.decodeQueueSize)
            await new Promise(r => setTimeout(r, 0))
        }

        await dec.flush()
        for (const block of take()) yield block

      } finally {
        for (const {data} of out) data.close()
        if (dec.state != 'closed') dec.close()
      }
    },
  }
}


export default async function openSource(blob) {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer())

  return tag(head, 0) == 'RIFF' && tag(head, 8) == 'WAVE'
    ? openWAV(new BlobReader(blob)) : openCoded(blob)
}
