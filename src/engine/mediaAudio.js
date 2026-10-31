import registry, {format} from './MediaRegistry.js'
import readAudio from '../algo/audioFile.js'

// Listening to a sample or a recording straight from the library.  Deliberately
// not through the engine: this is a file being auditioned, not part of the
// patch, and routing it through the worklet graph would mean building a
// component to hold it first.
//
// One thing plays at a time -- a preview, not a mixer -- and the decoded buffer
// is kept for the session, since a long clip costs seconds to decode and a
// preview gets clicked repeatedly.

let ctx
let voice = null            // {uri, node, started, onStop}
let token = 0               // strands a decode a newer click has overtaken

const buffers = new Map()   // uri -> Promise<AudioBuffer>


export const context = () => ctx ??= new AudioContext()


// A wav or a flac decodes without the audio stack, which keeps its declared
// rate rather than resampling to the context's (see algo/audioFile.js)
async function decode(uri, bytes = null, file = null) {
  bytes ??= await registry.bytes(uri)
  file  ??= readAudio(bytes)
  const c = context()

  if (!file) return c.decodeAudioData(bytes)

  const buf = c.createBuffer(file.channels.length, file.channels[0].length,
    file.rate)

  file.channels.forEach((ch, i) => buf.copyToChannel(ch, i))

  return buf
}


export function load(uri) {
  let hit = buffers.get(uri)

  if (!hit) buffers.set(uri, hit = decode(uri)
    .catch(e => {buffers.delete(uri); throw e}))

  return hit
}


export function forget(uri) {buffers.delete(uri)}


// A written item is no longer the audio this decoded, and the cache is for the
// life of the page -- so saving over a sample would go on playing what it used
// to be, everywhere but the editor it was saved from.  The same hook the
// previews use (see mediaPreview).
registry.onChange((source, kind, path) =>
  kind ? forget(format(source, kind, path)) : buffers.clear())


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
// `keep` false is decoded for the caller alone and not held: a half hour clip
// opened once to edit is 700MB the session cache would keep for as long as the
// page lives.  A wav or a flac at the rate wanted is then its own channels,
// with no AudioBuffer made to copy them through.
export async function samples(uri, rate, keep = true) {
  const bytes = keep ? null : await registry.bytes(uri)
  const file  = bytes && readAudio(bytes)

  if (file?.rate == rate)
    return {channels: file.channels, rate, sec: file.channels[0].length / rate}

  let buf = await (keep ? load(uri) : decode(uri, bytes, file))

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
