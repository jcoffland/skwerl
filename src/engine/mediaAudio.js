// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {format} from './MediaRegistry.js'
import readAudio from '../algo/audioFile.js'

// Listening to a sample or a recording straight from the library.  Deliberately
// not through the engine: this is a file being auditioned, not part of the
// patch, and routing it through the worklet graph would mean building a
// component to hold it first.
//
// One thing plays at a time -- a preview, not a mixer -- and the last file
// played is kept, since a long clip costs seconds to decode and a preview gets
// clicked repeatedly.
//
// Decoded audio is not kept here: everything that takes it copies it into a
// window of its own straight away (see algo/SampleWindow.of), and what is
// shared is shared there (see MediaResolve's `decoded`).  A cache here was a
// second copy of every file ever opened, for the life of the page.

let ctx
let voice = null            // {uri, node, started, onStop}
let token = 0               // strands a decode a newer click has overtaken
let last  = null            // {uri, buf}: what was played last

const decoding = new Map()  // uri@rate -> Promise<{channels, rate, sec}>


export const context = () => ctx ??= new AudioContext()


// The file as an AudioBuffer, for playing it here: its samples at the
// context's rate (see samples), the last one kept
export async function load(uri) {
  if (last?.uri == uri) return last.buf

  const c   = context()
  const got = await samples(uri, c.sampleRate)
  const buf = c.createBuffer(got.channels.length, got.channels[0].length,
    got.rate)
  got.channels.forEach((ch, i) => buf.copyToChannel(ch, i))

  last = {uri, buf}
  return buf
}


export function forget(uri) {
  for (const key of decoding.keys())
    if (key.startsWith(`${uri}@`)) decoding.delete(key)
  if (last?.uri == uri) last = null
}


// A written item is no longer the audio this decoded -- so saving over a
// sample would go on playing what it used to be, everywhere but the editor it
// was saved from.  The same hook the previews use (see mediaPreview).
registry.onChange((source, kind, path) => {
  if (kind) return forget(format(source, kind, path))
  decoding.clear()
  last = null
})


// Play from the start.  The context is resumed before anything is awaited, so
// it still counts as happening in the click that asked for it.
export async function play(uri, onStop) {
  const mine = await begin()
  const buf  = await load(uri)
  if (mine != token) return 0

  return start(buf, uri, onStop)
}


// ...samples made here rather than read from a file: a note rendered for a
// preview (see engine/nesAudition.js).  `uri` is what `isPlaying` answers to.
export async function playSamples(chans, rate, uri, onStop) {
  const mine = await begin()
  if (mine != token) return 0

  const buf = context().createBuffer(chans.length, chans[0].length, rate)
  chans.forEach((ch, i) => buf.copyToChannel(ch, i))

  return start(buf, uri, onStop)
}


async function begin() {
  stop()

  const mine = ++token
  const c    = context()
  if (c.state == 'suspended') await c.resume()

  return mine
}


function start(buf, uri, onStop) {
  const c     = context()
  const node  = c.createBufferSource()
  node.buffer = buf
  node.connect(c.destination)

  const v = voice = {uri, node, started: c.currentTime, onStop}
  node.onended = () => {
    if (voice != v) return
    voice = null
    onStop?.()
  }
  node.start()

  return buf.duration
}


export function stop() {
  token++

  const v = voice
  if (!v) return

  voice = null
  v.node.onended = null
  try {v.node.stop()} catch (e) {}
  v.onStop?.()
}


export const isPlaying = uri => !!voice && (!uri || voice.uri == uri)


// Channel data at a given rate, for loading into a component.  A file recorded
// at 48k dropped into a 44.1k engine has to be resampled or it plays sharp.
//
// Once however many ask while it is decoding, and then not kept (see above).
// A file at another rate is resampled and the copy at its own let go.
export function samples(uri, rate) {
  const key = `${uri}@${rate}`
  let got   = decoding.get(key)

  if (!got) decoding.set(key, got = decode(uri, rate).finally(() =>
    decoding.get(key) == got && decoding.delete(key)))

  return got
}


// A wav or a flac decodes without the audio stack, and at its own rate needs
// nothing more (see algo/audioFile.js); anything else is decoded by the
// browser, at the context's rate, and either is resampled to `rate`
async function decode(uri, rate) {
  const bytes = await registry.bytes(uri)
  const file  = readAudio(bytes)

  if (file?.rate == rate)
    return {channels: file.channels, rate, sec: file.channels[0].length / rate}

  const c = context()
  let buf
  if (file) {
    buf = c.createBuffer(file.channels.length, file.channels[0].length,
      file.rate)
    file.channels.forEach((ch, i) => buf.copyToChannel(ch, i))
  } else buf = await c.decodeAudioData(bytes)

  if (buf.sampleRate != rate) {
    const off = new OfflineAudioContext(buf.numberOfChannels,
      Math.ceil(buf.duration * rate), rate)
    const node = off.createBufferSource()

    node.buffer = buf
    node.connect(off.destination)
    node.start()
    buf = await off.startRendering()
  }

  const channels = []
  for (let ch = 0; ch < buf.numberOfChannels; ch++)
    channels.push(buf.getChannelData(ch))

  return {channels, rate, sec: buf.duration}
}


// How far through, 0..1
export function progress() {
  if (!voice) return 0

  const secs = voice.node.buffer.duration
  return secs ? Math.min(1, (context().currentTime - voice.started) / secs) : 0
}
