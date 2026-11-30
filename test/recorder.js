// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The recorder: the engine's record ring drained into a stored take.
//
//   node test/recorder.js
//
// Run test/build.sh first.  The real AudioProcessor fills the ring and the real
// AudioRecorder drains it, through the same muxer an export uses.  Node has no
// WebCodecs, so the format here is the WAV floor -- which is also the one whose
// header has to be put right at the end, and the one whose samples can be read
// back and compared.  The compressed paths are a browser check.
import {join} from 'path'
import {readFileSync} from 'fs'
import {WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'
import {basic} from './lib/graphs.js'

globalThis.self ??= globalThis

const {worklet} = await import(join(WORK, 'engine/workletShim.js'))
await import(join(WORK, 'engine/AudioProcessor.js'))
const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))
const {default: FFT}        = await import(join(WORK, 'algo/FFT.js'))
const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))
const {default: AudioRecorder, recordFormat} =
  await import(join(WORK, 'engine/AudioRecorder.js'))

const RATE  = 48000
const BLOCK = 128
const FADE  = 0.08
const RAMP  = Math.ceil(FADE * RATE / BLOCK)     // blocks a fade spans

FFT.attach(await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/pffft.wasm'))))
WaveKernel.attach(await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/wavetable.wasm'))))


// A processor playing a saw, and an engine around it as the recorder sees one
function rig(fade) {
  globalThis.sampleRate = RATE
  worklet.posted.length = 0

  const recBuf = RingBuffer.allocate(1 << 20, Float32Array)
  const proc   = new worklet.klass({processorOptions: {
    readBuf: RingBuffer.allocate(1 << 16), writeBuf: RingBuffer.allocate(1 << 16),
    recBuf, fftWASM: null, wtWASM: null, nVoices: 1, bpm: 120, fade}})

  const post = (type, data) => proc.port.onmessage({data: {type, data}})
  post('cmd', {cmd: 'load', data: basic()})

  const inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const run = blocks => {
    for (let i = 0; i < blocks; i++) proc.process(inputs, outputs)
  }

  const engine = {recQ: new RingBuffer(recBuf, Float32Array),
    ctx: {sampleRate: RATE}, post}

  return {proc, post, run, engine}
}


// A take's chunks, the store's way: chunk 0 put again replaces it
function store() {
  const chunks = new Map()
  const put = async (seq, blob) => {chunks.set(seq, blob)}
  const file = async () => {
    const seqs = [...chunks.keys()].sort((a, b) => a - b)
    return new Uint8Array(await new Blob(seqs.map(s => chunks.get(s)))
      .arrayBuffer())
  }

  return {chunks, put, file}
}


// Left channel and declared length of a stereo 16-bit wav
function readWav(bytes) {
  const v    = new DataView(bytes.buffer)
  const size = v.getUint32(40, true)
  const pcm  = new Int16Array(bytes.buffer.slice(44))
  return {size, left: pcm.filter((_, i) => !(i & 1)), frames: pcm.length / 2}
}


const fmt = await recordFormat(RATE)
check('the floor is wav where nothing can encode', fmt.id == 'wav', fmt.id)

// The take as it would be played straight through.  A halt plays on through
// its fade, unfaded in the take, so a take ending on a kill is one ramp longer
// than the blocks between the presses.
const N = 1200
const T = N + RAMP
const ref = rig(0)
const refStore = store()
const refRec = new AudioRecorder(ref.engine, refStore.put)
refRec.start(fmt)
ref.post('play')
ref.run(T)
await refRec.stop()
const want = readWav(await refStore.file())

console.log('a take with a pause in it')
{
  const r = rig(FADE)
  const s = store()
  const rec = new AudioRecorder(r.engine, s.put)

  // Several chunks' worth, drained as it goes
  rec.start(fmt, {slice: 0.5})
  r.post('play')

  for (let played = 0; played < 400; played += 100) {
    r.run(100)
    rec.tick()
    await rec.queue
  }

  r.post('stop', 1)
  r.run(RAMP + 50)                               // halted, and paused
  rec.tick()
  await rec.queue

  r.post('play')
  r.run(N - 400 - RAMP)
  r.post('kill', 2)
  r.run(RAMP + 5)

  const sec = await rec.stop()
  const got = readWav(await s.file())

  check('stored in chunks', 2 < s.chunks.size, `${s.chunks.size} chunks`)
  check('as long as what was played', got.frames == T * BLOCK &&
    Math.abs(sec - T * BLOCK / RATE) < 1e-9, `${got.frames} frames`)
  check('...and the header says so, put right at the end',
    got.size == got.frames * 4, `${got.size} bytes`)

  // The same as the take that never paused, but for its last few
  // milliseconds: the 80ms the kill played on through are in it, unfaded
  const d = Math.round(0.003 * RATE)
  let diff = 0
  for (let i = 0; i < got.frames - d; i++)
    diff = Math.max(diff, Math.abs(got.left[i] - want.left[i]))
  check('the same samples as one that never paused', diff == 0,
    `max diff ${diff}`)

  check('...ramped to nothing at the very end', got.left.at(-1) == 0 &&
    Math.abs(got.left.at(-d)) <= Math.abs(want.left.at(-d)))
}

console.log('\noff when stopped')
{
  const r = rig(FADE)
  const s = store()
  const rec = new AudioRecorder(r.engine, s.put)
  rec.start(fmt)
  r.post('play')
  r.run(20)
  await rec.stop()
  r.run(20)
  check('nothing reaches the ring once a take is over', r.engine.recQ.empty())
}

done('recorder')
