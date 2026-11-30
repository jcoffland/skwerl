// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {muxMP4, makeASC, mp4Stream} from './mp4.js'
import {muxWebM, webmStream}         from './webm.js'
import {encodeWAV, wavStream}        from './wav.js'

// Export a range of decoded audio.  Compressed formats go through WebCodecs,
// which encodes far faster than real time -- MediaRecorder cannot, it only
// consumes a live stream -- and hands back raw packets for a muxer to wrap.
//
// What a browser will encode varies: a Chromium built without proprietary
// codecs has no AAC at all, only Opus.  So the menu is whatever this browser
// actually supports, WAV always being the floor.

const FRAME    = 1024     // samples per AudioData handed to the encoder
const YIELD    = 64       // frames between breaths, to bound the encode queue
const QUEUE    = 32       // ...and how deep the queue may be after one
const PROGRESS = 50       // ms between progress reports from a stream

// `codec` is what WebCodecs is asked for, `mux` what wraps its packets
const FORMATS = [
  {id: 'aac', label: 'AAC-LC .m4a', ext: 'm4a', mime: 'audio/mp4',
    bitrate: 192000, codec: 'mp4a.40.2',
    mux: (packets, desc, rate, chs) =>
      muxMP4(packets, desc ?? makeASC(rate, chs), rate, chs, 'aac')},

  {id: 'mp4', label: 'Opus .mp4', ext: 'mp4', mime: 'audio/mp4',
    bitrate: 128000, codec: 'opus',
    mux: (packets, desc, rate, chs) =>
      muxMP4(packets, desc, rate, chs, 'opus')},

  {id: 'opus', label: 'Opus .webm', ext: 'webm', mime: 'audio/webm',
    bitrate: 128000, codec: 'opus', mux: muxWebM},

  {id: 'wav', label: '16-bit PCM .wav', ext: 'wav', mime: 'audio/wav'},
]


export const findFormat = id => {
  const fmt = FORMATS.find(f => f.id == id)
  if (!fmt) throw new Error(`Unknown export format: ${id}`)
  return fmt
}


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


// A codec fed as the audio arrives, for a caller that does not have all of it:
// a render hands over what it has just produced (see RenderWorker).  Nothing
// can be muxed before the last packet -- an MP4's sample table describes every
// one of them -- so what is held is the packets, which is the compressed size
// and not the song.
export function encoder(fmt, rate, chs) {
  const packets = []
  let desc      = null
  let failed    = null
  let at        = 0     // frames handed over, which is where the next one is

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

  const close = () => {if (enc.state != 'closed') enc.close()}

  return {
    // planar floats, `start`..`end` of each channel
    push(chans, start, end) {
      for (let s = start; s < end; s += FRAME) {
        const n   = Math.min(FRAME, end - s)
        const buf = new Float32Array(n * chs)

        for (let ch = 0; ch < chs; ch++)
          buf.set(chans[ch].subarray(s, s + n), ch * n)

        const frame = new AudioData({format: 'f32-planar', sampleRate: rate,
          numberOfFrames: n, numberOfChannels: chs, data: buf,
          timestamp: Math.round(at * 1e6 / rate)})

        enc.encode(frame)
        frame.close()
        at += n
      }

      if (failed) {
        close()
        throw failed
      }
    },


    // Encoding happens off this thread, so a pusher that never waits holds the
    // whole song as float in the queue.  One breath, then as many as the queue
    // needs to come back down -- also the only place a cancel can land.
    async drain() {
      do {await new Promise(resolve => setTimeout(resolve))}
      while (QUEUE < enc.encodeQueueSize)
    },


    // Whatever has been encoded, handed over and dropped.  A streaming export
    // must not let these pile up: they are the compressed file, and for twelve
    // hours that is most of a gigabyte.
    async drainTo(fn) {
      while (packets.length) await fn(packets.shift(), desc)
    },


    // The encoder emptied and shut, with nothing muxed: what a caller that is
    // writing the container itself needs (see encodeStream)
    async end() {
      await enc.flush()
      close()
      if (failed) throw failed
    },


    async finish() {
      await this.end()

      return fmt.mux(packets, desc, rate, chs)
    },

    get desc() {return desc},

    close,
  }
}


// A muxer that writes as it goes, for the format asked for.  Every one of
// these takes the packets one at a time and hands them to a sink; what differs
// is only how much each container has to be told before the audio (see
// wav.js, mp4.js, webm.js).
export function streamer(fmt, sink, rate, channels, frames) {
  if (!fmt.codec) return wavStream(sink, rate, channels, frames)
  if (fmt.mux == muxWebM) return webmStream(sink, rate, channels)

  return mp4Stream(sink, rate, channels, fmt.codec == 'opus' ? 'opus' : 'aac')
}


// An export that never holds what it is exporting.
//
// `blocks` is an async iterator of {chans, from, len} -- decoded a piece at a
// time from the original file for a paged clip, or handed straight out of
// memory for one that is held (see sampleStream).  What comes back off the
// encoder goes to the sink and is gone.
//
// This is what removes the limit on how much can be exported at once: the
// twelve hours never exists, in either direction.
export async function encodeStream(id, blocks, rate, channels, sink,
    {frames = 0, onProgress = null, stopped = null} = {}) {
  const fmt  = findFormat(id)
  const out  = streamer(fmt, sink, rate, channels, frames)
  const wav  = !fmt.codec
  let done   = 0
  let shown  = 0      // when progress was last said: a block can be 20ms of audio

  await sink.open()

  try {
    await out.start()

    // The compressed formats go through WebCodecs; a wav is the samples
    const enc = wav ? null : encoder(fmt, rate, channels)

    for await (const b of blocks) {
      if (wav) await out.write(b.chans, b.from, b.len)
      else {
        enc.push(b.chans, b.from, b.from + b.len)
        await enc.drain()
        await enc.drainTo(p => out.packet(p, enc.desc))
      }

      done += b.len
      const now = performance.now()

      if (PROGRESS <= now - shown) {
        shown = now
        onProgress?.(frames ? Math.min(1, done / frames) : 0)
      }

      if (stopped?.()) throw new DOMException('Export cancelled', 'AbortError')
    }

    if (enc) {
      await enc.end()
      await enc.drainTo(p => out.packet(p, enc.desc))
    }

    await out.finish()
    await sink.close()

    return sink

  } catch (e) {
    await sink.abort()
    throw e
  }
}


// chans: planar Float32Arrays.  start/end are sample offsets.
export async function encodeRange(id, chans, rate, start, end,
    {onProgress = null, stopped = null} = {}) {
  const fmt = findFormat(id)
  if (!fmt.codec) return encodeWAV(chans, rate, start, end)

  const enc  = encoder(fmt, rate, chans.length)
  const step = FRAME * YIELD

  try {
    for (let s = start; s < end; s += step) {
      enc.push(chans, s, Math.min(s + step, end))
      await enc.drain()
      onProgress?.((s - start) / (end - start))

      if (stopped?.()) throw new DOMException('Export cancelled', 'AbortError')
    }

    return await enc.finish()

  } catch (e) {
    enc.close()
    throw e
  }
}
