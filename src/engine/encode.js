import {muxMP4, makeASC} from './mp4.js'
import {muxWebM}        from './webm.js'
import {encodeWAV}      from './wav.js'

// Export a range of decoded audio.  Compressed formats go through WebCodecs,
// which encodes far faster than real time -- MediaRecorder cannot, it only
// consumes a live stream -- and hands back raw packets for a muxer to wrap.
//
// What a browser will encode varies: a Chromium built without proprietary
// codecs has no AAC at all, only Opus.  So the menu is whatever this browser
// actually supports, WAV always being the floor.

const FRAME = 1024        // samples per AudioData handed to the encoder
const YIELD = 64          // frames between breaths, to bound the encode queue

// `codec` is what WebCodecs is asked for, `mux` what wraps its packets
const FORMATS = [
  {id: 'aac', label: 'AAC', ext: 'm4a', mime: 'audio/mp4', bitrate: 192000,
    codec: 'mp4a.40.2',
    mux: (packets, desc, rate, chs) =>
      muxMP4(packets, desc ?? makeASC(rate, chs), rate, chs, 'aac')},

  {id: 'mp4', label: 'MP4 Opus', ext: 'mp4', mime: 'audio/mp4',
    bitrate: 128000, codec: 'opus',
    mux: (packets, desc, rate, chs) =>
      muxMP4(packets, desc, rate, chs, 'opus')},

  {id: 'opus', label: 'Opus', ext: 'webm', mime: 'audio/webm', bitrate: 128000,
    codec: 'opus', mux: muxWebM},

  {id: 'wav', label: 'WAV', ext: 'wav', mime: 'audio/wav'},
]


export async function formats(rate = 48000, channels = 2) {
  const out = []

  for (const fmt of FORMATS) {
    if (!fmt.codec) {
      out.push(fmt)
      continue
    }

    if (!self.AudioEncoder) continue

    try {
      const {supported} = await AudioEncoder.isConfigSupported({
        codec: fmt.codec, sampleRate: rate, numberOfChannels: channels,
        bitrate: fmt.bitrate})
      if (supported) out.push(fmt)

    } catch (e) {}      // an encoder that won't answer is one we won't use
  }

  return out
}


// Raw packets plus whatever the encoder says a decoder would need to know
async function encodePackets(fmt, chans, rate, start, end, onProgress,
    stopped) {
  const chs     = chans.length
  const packets = []
  let desc      = null
  let failed    = null

  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)

      const bytes = meta?.decoderConfig?.description
      if (bytes && !desc) desc = [...new Uint8Array(bytes)]

      packets.push({data,
        duration: Math.round(chunk.duration * rate / 1e6) || FRAME})
    },

    error: e => failed = e,
  })

  enc.configure({codec: fmt.codec, sampleRate: rate, numberOfChannels: chs,
    bitrate: fmt.bitrate})

  for (let s = start, i = 0; s < end; s += FRAME, i++) {
    const n   = Math.min(FRAME, end - s)
    const buf = new Float32Array(n * chs)

    for (let ch = 0; ch < chs; ch++)
      buf.set(chans[ch].subarray(s, s + n), ch * n)

    const frame = new AudioData({format: 'f32-planar', sampleRate: rate,
      numberOfFrames: n, numberOfChannels: chs, data: buf,
      timestamp: Math.round((s - start) * 1e6 / rate)})

    enc.encode(frame)
    frame.close()

    // The only place long enough to matter, so also where a cancel lands
    if (!(i % YIELD)) {
      await new Promise(resolve => setTimeout(resolve))
      onProgress?.((s - start) / (end - start))

      if (stopped?.()) {
        enc.close()
        throw new DOMException('Export cancelled', 'AbortError')
      }
    }
  }

  await enc.flush()
  enc.close()

  if (failed) throw failed

  return {packets, desc}
}


// chans: planar Float32Arrays.  start/end are sample offsets.
export async function encodeRange(id, chans, rate, start, end,
    {onProgress = null, stopped = null} = {}) {
  const fmt = FORMATS.find(f => f.id == id)
  if (!fmt) throw new Error(`Unknown export format: ${id}`)
  if (!fmt.codec) return encodeWAV(chans, rate, start, end)

  const {packets, desc} =
    await encodePackets(fmt, chans, rate, start, end, onProgress, stopped)

  return fmt.mux(packets, desc, rate, chans.length)
}
