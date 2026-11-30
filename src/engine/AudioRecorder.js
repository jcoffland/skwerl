// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {formats, findFormat, encoder, streamer} from './encode.js'

// Capture what the engine plays into whatever stores the bytes -- IndexedDB,
// for the automatic recording.  How long to keep going is the caller's
// business, which is what onChunk reports.
//
// The audio comes off the audio thread itself, before the transport's fade:
// the worklet pushes every block it plays into a ring while this asks it to
// (see AudioProcessor.record), and this drains it on a timer into the same
// encoders and muxers an export uses.  So a take is exactly what was played --
// no fade either side of a pause, and no pause in it, to the sample.  Nothing
// is pushed while the transport is halted, so there is nothing to pause here.
//
// Nothing is awaited before the ring starts filling, so a caller can start
// recording without giving away the head of the take: ten seconds of audio
// wait there while the encoder and the store come up.

const TICK    = 250      // ms between drains
const DECLICK = 0.003    // s ramped to nothing at the very end of a take
const GUESS   = 3600     // s a WAV's header says, until the end says otherwise
const CHANNELS = 2

// What a take is written as: the first of these this browser can encode.  WAV
// is the floor, needing no codec, and the last resort for the size of it.
const ORDER = ['opus', 'mp4', 'aac', 'wav']

export async function recordFormat(rate) {
  const ok = (await formats(rate, CHANNELS)).map(f => f.id)
  return findFormat(ORDER.find(id => ok.includes(id)))
}


// The muxer's bytes, stored a chunk at a time.  The first chunk is kept: a
// container's header is in it, and an MP4 or a WAV only knows its length at the
// end -- writing chunk 0 again replaces it (see LibraryStore.append).
class ChunkSink {
  constructor(put) {
    this.put   = put
    this.parts = []
    this.head  = null
    this.seq   = 0
    this.bytes = 0
  }


  write(bytes) {
    this.parts.push(bytes)
    this.bytes += bytes.length
  }


  async flush() {
    if (!this.parts.length) return

    const blob = new Blob(this.parts)
    this.parts = []
    if (!this.seq) this.head = new Uint8Array(await blob.arrayBuffer())

    await this.put(this.seq++, blob)
  }


  async patch(pos, bytes) {
    await this.flush()

    if (this.head.length < pos + bytes.length)
      throw new Error('Recording: a header patch past the first chunk')

    this.head.set(bytes, pos)
    await this.put(0, new Blob([this.head]))
  }
}


export default class AudioRecorder {
  // engine: the AudioEngine, whose ring this drains.  put(seq, blob) stores a
  // chunk; chunk 0 may be put again.
  constructor(engine, put) {
    this.engine = engine
    this.ring   = engine.recQ
    this.rate   = engine.ctx.sampleRate
    this.sink   = new ChunkSink(put)
    this.queue  = Promise.resolve()
    this.frames = 0
    this.active = false
  }


  // Time captured, which is not wall-clock time: a paused take does not age
  get seconds() {return this.frames / this.rate}
  get bytes()   {return this.sink.bytes}


  // `format` may still be on its way (see recordFormat).  onChunk(bytes,
  // seconds, chunks) after every chunk stored, for whatever policy the caller
  // wants to apply -- a duration limit, a quota check, rotating to a new clip.
  start(format, {slice = 5, onChunk = null} = {}) {
    // Whatever an earlier take left behind is not this one's
    this.ring.pop(new Float32Array(this.ring.fill()))
    this.engine.post('record', true)

    this.active  = true
    this.slice   = slice * this.rate
    this.onChunk = onChunk
    this.flushed = 0
    this.tail    = [new Float32Array(0), new Float32Array(0)]
    this.ready   = this.open(format)
    this.timer   = setInterval(() => this.tick(), TICK)
  }


  async open(format) {
    const fmt = await format

    this.out = streamer(fmt, this.sink, this.rate, CHANNELS, GUESS * this.rate)
    this.enc = fmt.codec ? encoder(fmt, this.rate, CHANNELS) : null
    await this.out.start()
  }


  // One drain at a time, in order: each waits for the last
  tick() {
    if (this.busy) return
    this.busy  = true
    this.queue = this.queue.then(() => this.take(false))
      .catch(e => console.error('Recording:', e))
      .finally(() => this.busy = false)
  }


  // What the ring holds, into the encoder.  The last few milliseconds are held
  // back each time, so the end of the take is still there to ramp down when it
  // comes: a take ends wherever the music was, and the last sample of a file
  // is the one place nothing comes after it to hide a step.
  async take(last) {
    await this.ready

    const n   = this.ring.fill() >> 1
    const buf = new Float32Array(2 * n)
    this.ring.pop(buf)

    const held  = this.tail[0].length
    const total = held + n
    const chans = this.tail.map((t, ch) => {
      const out = new Float32Array(total)
      out.set(t)
      for (let i = 0; i < n; i++) out[held + i] = buf[2 * i + ch]
      return out
    })

    const d    = Math.min(total, Math.round(DECLICK * this.rate))
    const keep = last ? 0 : d

    if (last)
      for (const out of chans)
        for (let i = 0; i < d; i++) out[total - d + i] *= (d - 1 - i) / d

    this.tail = chans.map(c => c.slice(total - keep))
    await this.write(chans, total - keep)

    if (this.slice <= this.frames - this.flushed) await this.flush()
  }


  async write(chans, len) {
    if (!len) return
    this.frames += len

    if (!this.enc) return this.out.write(chans, 0, len)

    this.enc.push(chans, 0, len)
    await this.enc.drainTo(p => this.out.packet(p, this.enc.desc))
  }


  async flush() {
    this.flushed = this.frames
    await this.sink.flush()
    this.onChunk?.(this.sink.bytes, this.seconds, this.sink.seq)
  }


  // Resolves once the take is whole and every chunk of it stored.  The caller
  // stops the transport first where it means to: what the ring still holds is
  // taken, and anything played after this is not.
  async stop() {
    if (!this.active) return 0
    this.active = false

    clearInterval(this.timer)
    this.engine.post('record', false)

    await (this.queue = this.queue.then(() => this.take(true)))

    if (this.enc) {
      await this.enc.end()
      await this.enc.drainTo(p => this.out.packet(p, this.enc.desc))
    }

    await this.out.finish()
    await this.sink.flush()

    return this.seconds
  }
}
