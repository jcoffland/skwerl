// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Renders a project to PCM as fast as the CPU allows, with no audio clock to
// wait for.  The engine is the one that ships: the handful of globals the
// worklet scope provides are stood up here and AudioProcessor is driven
// directly, so a render cannot drift from what playback does -- the transport,
// the voice pools, the output stage and the song's end are all its own.
// (test/lib/harness.js does the same for the tests, one layer lower.)
//
// The globals have to exist before AudioProcessor's class declaration is
// evaluated, so they come from a module of its own, imported first -- see
// workletShim.js for why it is not just a few lines here.

import {worklet}   from './workletShim.js'
import './AudioProcessor.js'
import {floatTo16} from './wav.js'
import {encoder, findFormat} from './encode.js'
import FFT         from '../algo/FFT.js'
import WaveKernel  from '../algo/WaveKernel.js'
import SampleWindow from '../algo/SampleWindow.js'
import SampleFeed  from './SampleFeed.js'
import PageStore   from './PageStore.js'
import {idbPages}  from './idbPages.js'
import MsgQueue    from './MsgQueue.js'
import RingBuffer  from './RingBuffer.js'

const BLOCK = 128
const CHS   = 2

// Frames per message back to the main thread.  Big enough that the postMessage
// overhead disappears, small enough that neither side holds much.
const CHUNK = 1 << 18



// A processor loaded with `graph` and ready at beat 0.  Its port messages are
// delivered by calling `onmessage` outright, so the graph is built and its
// media applied before the first block rather than racing it.
async function build({graph, media, bpm, rate, nVoices}) {
  globalThis.sampleRate   = rate
  globalThis.currentTime  = 0
  globalThis.currentFrame = 0

  const fftWASM = await FFT.load()
  const wtWASM  = await WaveKernel.load()

  // Nothing reads these here, but the processor writes its state updates into
  // one and reads commands from the other.  A full queue drops rather than
  // throwing (MsgQueue.push), so a render that nobody is watching is fine.
  const readBuf  = RingBuffer.allocate(1 << 16)
  const writeBuf = RingBuffer.allocate(1 << 16)

  const proc = new worklet.klass({processorOptions:
    {readBuf, writeBuf, fftWASM, wtWASM, nVoices, bpm}})

  const send = (type, data) => proc.port.onmessage({data: {type, data}})

  send('cmd', {cmd: 'load', data: graph})

  // Samples and wavetables are not in the project -- they are fetched and
  // decoded on the main thread and handed to the component (see MediaResolve),
  // so they arrive here the same way, as edits.
  for (const {id, patch, port} of media || [])
    send('comp-edit', {id, patch, port})

  send('bpm', bpm)
  send('play')

  return {proc, send}
}


// A sample too long to hold is not in the media that arrived -- what arrived is
// a window over its page cache, and something has to fill it (see
// algo/SampleWindow.js).  The playing engine has a worker doing that on a
// timer, which is no use here: a render produces audio faster than the timer
// would answer, and there is nothing to read ahead OF.
//
// So the render owns the feeds and pumps them itself, between blocks, waiting.
// It can afford to -- it is the one place in the codebase where the audio is
// allowed to wait for the disk -- and with a second of lookahead ahead of every
// head, plus the preload the window asks for the moment it loads, every page a
// block reads was asked for long before it.
//
// A window is a component's, or one of its banks' (see MediaResolve.load).
async function pagedFeeds(media) {
  const feeds = []

  for (const {patch} of media || [])
    for (const [op, at, value] of patch || []) {
      const wins = at?.[1] == '_window' ? [value]
        : at?.[1] == '_banks' ? (value ?? []).map(b => b?._window) : []

      for (const w of wins) {
        if (!w?.key) continue

        const store = await PageStore.open(idbPages(w.key))
        const win   = new SampleWindow(w)

        win.length = w.length ?? 0
        if (store) feeds.push(new SampleFeed({win, store}))
      }
    }

  return feeds
}


async function render(opts) {
  const {start, end, timed, timeSig, maxFrames, rate, fmt} = opts
  const {proc, send} = await build(opts)
  const feeds  = await pagedFeeds(opts.media)
  const format = findFormat(fmt)
  const enc    = format.codec ? encoder(format, rate, CHS) : null
  const span   = end - start

  // Where the render stops -- the song's end, or a marked region's -- which
  // must not wrap here whatever the project says.
  send('song', {length: end, timed, timeSig, loop: false})

  // A region starts where it starts: nothing has run up to it, so a delay's
  // tail, an envelope in its release and a free-running phase are all cold.
  // Exactly what playing from that bar sounds like (see AudioProcessor.seek).
  if (start) send('seek', start)

  const inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const chans   = [new Float32Array(CHUNK), new Float32Array(CHUNK)]

  let done   = 0   // frames rendered
  let held   = 0   // frames sitting in `chans`
  let seq    = 0
  let blocks = 0

  // A WAV's samples go straight out to be written as they arrive; a codec takes
  // them here and hands back one file at the end.
  const flush = async () => {
    if (!held) return

    if (enc) {
      enc.push(chans, 0, held)
      await enc.drain()

    } else {
      const pcm = floatTo16(chans, 0, held)
      self.postMessage({status: 'chunk', seq: seq++, pcm}, [pcm.buffer])
    }

    held = 0
  }

  // The preload the windows asked for when they loaded, before the first block
  // reads anything
  for (const feed of feeds) await feed.tick()

  // The transport is what says when the song is over -- it counts beats, so the
  // render is as long as the song's bars however the tempo moved through them.
  // A BPM Out driving the transport from inside the graph therefore comes out
  // right, which a frame count worked out ahead of time could not.
  while (proc.playing) {
    proc.process(inputs, outputs)

    // Every page the block just asked for, in hand before the next one runs
    for (const feed of feeds) await feed.tick()

    globalThis.currentFrame += BLOCK
    globalThis.currentTime  += BLOCK / rate

    // The block the song ends in keeps only its own samples.  The processor has
    // faded them and zeroed the rest of it, so `endAt` is exactly the end.
    const n = proc.playing ? BLOCK : Math.max(0, proc.endAt)

    for (let ch = 0; ch < CHS; ch++)
      chans[ch].set(outputs[0][ch].subarray(0, n), held)
    held += n
    done += n

    if (CHUNK - BLOCK < held) await flush()

    // A NaN reaching the bus also stops the processor, and there is no
    // recovering from it -- an accumulator that has taken one holds it (see
    // onBadAudio).  That is a failure; the song's own end is not.
    const halt = worklet.posted.find(m => m.type == 'halt')
    if (halt) {
      enc?.close()
      return self.postMessage({status: 'failed', error: halt.data})
    }

    // A tempo the graph drives could be slow enough to render for hours
    if (maxFrames <= done) {
      enc?.close()
      return self.postMessage({status: 'failed',
        error: 'Render too long — check what is driving the tempo'})
    }

    // Measured in whatever the render's end is measured in.  A length in bars
    // cannot be turned into a time up front -- that is the whole point of it --
    // so the beat is what says how far along this is.
    if (!(++blocks % 64))
      self.postMessage({status: 'progress', fraction:
        Math.min(1, (timed ? done / rate : proc.beat - start) / span)})
  }

  await flush()

  // A muxed file cannot be streamed, so that one arrives whole
  if (enc) {
    const blob = await enc.finish()
    self.postMessage({status: 'file', blob, frames: done})

  } else self.postMessage({status: 'complete', frames: done})
}


self.onmessage = ({data}) => {
  worklet.posted.length = 0
  render(data).catch(e =>
    self.postMessage({status: 'failed', error: e.message}))
}
