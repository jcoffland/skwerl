// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SamplePlayer            from '../algo/SamplePlayer.js'
import FFT                   from '../algo/FFT.js'
import RingBuffer            from './RingBuffer.js'
import {HEAD, blockLen}      from './sampleBlock.js'

// The wave editor's transport, on the audio thread.
//
// A BufferSource can only play what is already in a buffer, so hearing a
// different stretch meant rendering one and swapping it in -- a render per
// move, and a join to hide.  This holds the clip instead and reads it through
// the vocoder as it goes (see algo/SamplePlayer), so a stretch or a shift is a
// number arriving on the port and the next frame is already at the new value.
//
// A clip too long to hold arrives the other way round: it is not here at all,
// and blocks of it are popped from a ring a worker fills from disk (see
// PagedFeeder).  So does a sample DOCUMENT, read through its regions as it
// plays (see DocFeed).  Which one is running is only a question of whether a
// ring was handed over.  Everything after that -- the fade in and out, the position
// going back to the editor, running out at the end -- is the same code, which
// is the point of doing it here rather than in two transports.
//
// Gain and fades are not here.  They are one multiplier per sample and the
// editor puts them on a gain node after this, where they cost nothing (see
// sampleParams.levelAt).
//
// Messages in: {buffer} or {ring}, {region}, {seek}, {values}, {playing}.
// Messages out: {pos} at roughly the rate a display can use it.
//
// `AudioWorkletProcessor` and `registerProcessor` come from the host, as they
// do for AudioProcessor -- importing workletShim here would put the stand-ins
// over the real ones and this would never register at all.

const REPORT = 1024        // samples between position reports

// Samples the transport opens and closes over.  It belongs here and not on a
// gain node outside: a ramp scheduled on the main thread starts at the context
// clock, while the audio it is meant to gate does not arrive until this has
// been told to play -- a quantum later at best.  The ramp can be over before
// there is anything to ramp, and then the first block lands at full level,
// which is the step it was there to prevent.
// Short on the way in: a clip usually starts at silence and a long open would
// take the attack off a drum with it.  Long enough on the way out that a stop
// part way through a waveform is not a step.
const OPEN  = 48           // 1ms at 48k
const CLOSE = 480          // 10ms


class SamplePreview extends AudioWorkletProcessor {
  constructor(options) {
    super()

    const {size = 2048, overlap = 4, fftWASM} =
      options?.processorOptions ?? {}

    // Before any SamplePlayer: its vocoder builds an FFT in its constructor
    if (fftWASM) FFT.attach(fftWASM)

    this.player  = new SamplePlayer(size, overlap)
    this.playing = false
    this.since   = 0
    this.turn    = 0
    this.env     = 0        // where the transport's own fade has got to

    // The paged transport, when there is one: the ring, the block being read
    // out of it, and how far through that block this is
    this.ring   = null
    this.block  = null
    this.run    = 0         // the run whose blocks are the ones to play
    this.frames = 0         // frames in the block, and where it sits
    this.at     = 0
    this.from   = 0
    this.done   = false

    this.port.onmessage = e => this.onMessage(e.data)
  }


  onMessage(msg) {
    const p = this.player

    // Channel data arrives as transferred buffers, so nothing is copied on the
    // way in and nothing the audio thread reads is shared with the page
    if (msg.buffer) {
      p.load(msg.buffer.chans.map(b => new Float32Array(b)), msg.buffer.rate)
      if (msg.buffer.region) p.setRegion(...msg.buffer.region)
      p.seek(msg.buffer.at ?? 0)
    }

    if (msg.region) {
      p.setRegion(msg.region[0], msg.region[1])
      // Only if it has been left outside: moving a loop's end under a head
      // that is still inside it must not jump the head
      if (p.pos < p.start || p.end <= p.pos) p.seek(p.start)
    }

    if (msg.values) {
      if (msg.values.stretch != undefined) p.stretch = msg.values.stretch
      if (msg.values.pitch != undefined)   p.pitch   = msg.values.pitch
      if (msg.values.algo != undefined)    p.algo    = msg.values.algo
      if (msg.values.loop != undefined)    p.loop    = msg.values.loop
    }

    // A clip read from disk instead of held: what arrives is the ring and how
    // many channels its blocks carry (see PagedFeeder)
    if (msg.ring) {
      this.ring    = new RingBuffer(msg.ring.buffer, Float32Array)
      this.chans   = msg.ring.channels
      this.block   = new Float32Array(blockLen(this.chans))
      this.frames  = this.at = 0
      this.done    = false

    // ...and back to holding one, where the host has gone back to a buffer
    } else if (msg.ring === null) this.ring = null

    // Which run of the transport the blocks worth playing belong to.  Anything
    // in the ring from before it is audio from where the playhead used to be.
    if (msg.run != undefined) {
      this.run    = msg.run
      this.frames = this.at = 0
      this.done   = false
    }

    if (msg.seek != undefined) p.seek(msg.seek)

    // Echoed back with every position, so the editor can tell a report from
    // the run it is waiting on from one left over from the run before
    if (msg.turn != undefined) this.turn = msg.turn
    if (msg.playing != undefined) {
      // Opening from wherever the last close got to, so a play that lands on
      // top of a fade out picks it up rather than jumping.  A paged clip has
      // nothing to prime: the ring is already full from where it stopped.
      if (!this.ring && msg.playing && !this.playing)
        this.player.seek(this.player.pos)
      this.playing = msg.playing
    }
  }


  // Blocks out of the ring, de-interleaved into the output.  A block left over
  // from an earlier run is dropped as it comes past rather than played: it is
  // the audio the transport was reading before it was moved.
  //
  // Nothing waits.  A ring that has run dry is a read that has not landed yet,
  // and what goes out is silence for that block -- the position does not
  // advance, so it is a gap and not a jump.
  pump(out, n) {
    const ch  = this.chans
    const len = this.block.length
    let done  = 0

    while (done < n) {
      if (this.frames <= this.at) {
        if (this.done || this.ring.fill() < len) {
          for (const o of out) o.fill(0, done, n)

          return !this.done
        }

        this.ring.pop(this.block, len)
        if (this.block[0] != this.run) continue

        this.frames = this.block[1]
        this.from   = this.block[2]
        this.at     = 0
        this.done   = !!this.block[3]

        if (!this.frames) continue
      }

      const take = Math.min(n - done, this.frames - this.at)

      // Fewer channels than are being played is the clip being mono: the last
      // one it has feeds the rest
      for (let c = 0; c < out.length; c++) {
        const src = Math.min(c, ch - 1)

        for (let i = 0; i < take; i++)
          out[c][done + i] = this.block[HEAD + (this.at + i) * ch + src]
      }

      done    += take
      this.at += take
    }

    return true
  }


  // Where the playhead is, in the clip's own samples
  get where() {
    return this.ring ? this.from + this.at : this.player.playPos
  }


  process(inputs, outputs) {
    const out = outputs[0]
    const n   = out[0]?.length ?? 0

    // Stopped, and the fade out already finished
    if (!this.playing && !this.env) {
      for (const ch of out) ch.fill(0)
      return true
    }

    const on = this.ring ? this.pump(out, n) : this.player.process(out, n)

    // Mono into however many channels are being played
    if (!this.ring && this.player.chans.length == 1)
      for (let ch = 1; ch < out.length; ch++) out[ch].set(out[0])

    // The transport, a sample at a time, against the audio it is gating
    const want = this.playing ? 1 : 0
    const step = 1 / (want ? OPEN : CLOSE)

    for (let i = 0; i < n; i++) {
      if (this.env < want) this.env = Math.min(want, this.env + step)
      else if (want < this.env) this.env = Math.max(want, this.env - step)

      for (let ch = 0; ch < out.length; ch++) out[ch][i] *= this.env
    }

    this.since += n

    if (REPORT <= this.since || !on) {
      this.since = 0
      this.port.postMessage({pos: this.where, ended: !on, turn: this.turn})
    }

    if (!on) this.playing = false

    return true
  }
}


registerProcessor('sample-preview', SamplePreview)
