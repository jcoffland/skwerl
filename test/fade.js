// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The transport's fade, and the unfaded record tap beside it.
//
//   node test/fade.js
//
// Run test/build.sh first.  AudioProcessor is driven directly, as in
// transport.js.  What is checked: a stop ramps what is heard down and only then
// halts, on the sample rather than on a timer; a play inside that ramp takes it
// back up; and the record ring carries the take with neither the ramp nor the
// pause in it -- a paused take is the same samples as one that never paused.
import {join} from 'path'
import {readFileSync} from 'fs'
import {WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'
import {basic} from './lib/graphs.js'

const {worklet} = await import(join(WORK, 'engine/workletShim.js'))
await import(join(WORK, 'engine/AudioProcessor.js'))
const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))
const {default: FFT}        = await import(join(WORK, 'algo/FFT.js'))
const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))

const RATE  = 48000
const BLOCK = 128
const FADE  = 0.08
const RAMP  = Math.ceil(FADE * RATE / BLOCK)     // blocks a fade spans

const fftWASM = await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/pffft.wasm')))
const wtWASM  = await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/wavetable.wasm')))
FFT.attach(fftWASM)
WaveKernel.attach(wtWASM)


// A processor playing a saw, recording into a ring the test reads back
function engine(fade) {
  globalThis.sampleRate   = RATE
  globalThis.currentTime  = 0
  globalThis.currentFrame = 0
  worklet.posted.length   = 0

  const recBuf = RingBuffer.allocate(1 << 20, Float32Array)
  const proc   = new worklet.klass({processorOptions: {
    readBuf: RingBuffer.allocate(1 << 16), writeBuf: RingBuffer.allocate(1 << 16),
    recBuf, fftWASM, wtWASM, nVoices: 1, bpm: 120, fade}})

  const send = (type, data) => proc.port.onmessage({data: {type, data}})
  send('cmd', {cmd: 'load', data: basic()})
  send('record', true)

  const ring    = new RingBuffer(recBuf, Float32Array)
  const inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const heard   = []

  const run = blocks => {
    for (let i = 0; i < blocks; i++) {
      proc.process(inputs, outputs)
      heard.push(...outputs[0][0])
    }
  }

  // Everything recorded so far, left channel
  const taken = () => {
    const buf = new Float32Array(ring.fill())
    ring.pop(buf)
    return buf.filter((_, i) => !(i & 1))
  }

  const halts = () => worklet.posted.filter(m => m.type == 'halted')

  return {proc, send, run, heard, taken, halts}
}


console.log('a stop fades, then halts')
{
  const e = engine(FADE)
  e.send('play')
  e.run(100)
  const pressed = e.heard.length

  e.send('stop', 1)
  e.run(RAMP - 1)
  check('still playing inside the fade', e.proc.playing && !e.halts().length)

  e.run(1)
  check('halted where the ramp arrives', !e.proc.playing,
    `${e.heard.length - pressed} samples`)
  check('...and said so, for the tag that asked',
    e.halts().length == 1 && e.halts()[0].data.tags[0] == 1 &&
    e.halts()[0].data.done)

  const tail = e.heard.slice(e.heard.length - BLOCK)
  check('what is heard arrives at silence',
    tail.at(-1) == 0, `${tail.at(-1)}`)

  e.run(10)
  check('...and stays there',
    e.heard.slice(e.heard.length - 10 * BLOCK).every(x => x == 0))

  // What is heard is what was played times a linear ramp, sample for sample
  const raw = e.taken()
  const len = Math.round(FADE * RATE)
  let diff  = 0
  for (let i = pressed; i < pressed + RAMP * BLOCK; i++) {
    const g = Math.max(0, len - (i - pressed + 1)) / len
    diff = Math.max(diff, Math.abs(e.heard[i] - Math.fround(raw[i] * g)))
  }
  check('...down a linear ramp the whole way', diff == 0, `max diff ${diff}`)
}

console.log('\na play inside the fade')
{
  const e = engine(FADE)
  e.send('play')
  e.run(50)
  e.send('stop', 7)
  e.run(RAMP >> 1)
  e.send('play')

  const h = e.halts()
  check('the stop is called off', h.length == 1 && h[0].data.tags[0] == 7 &&
    !h[0].data.done)

  e.run(RAMP * 2)
  check('...and the transport plays on',
    e.proc.playing && e.proc.level == e.proc.fadeLen)
}

console.log('\na kill while stopped')
{
  const e = engine(FADE)
  e.send('kill', 3)
  check('lands at once', e.halts().length == 1 && e.halts()[0].data.done)
}

console.log('\nno fade, as a render runs')
{
  const e = engine(0)
  e.send('play')
  e.run(10)
  const raw = e.taken()
  check('starts at full level', e.heard.every((x, i) => x == raw[i]))

  e.send('stop', 1)
  check('halts on the message', !e.proc.playing && e.halts()[0].data.done)
}

console.log('\nthe record tap')
{
  const N = 400

  // The take as it would be with no pause at all
  const ref = engine(0)
  ref.send('play')
  ref.run(N)
  const want = ref.taken()

  // ...and with one, faded both ways for whoever is listening
  const e = engine(FADE)
  e.send('play')
  e.run(120)
  e.send('stop', 1)
  e.run(RAMP + 20)       // halted, and paused a while
  e.send('play')
  e.run(N - 120 - RAMP)
  const got = e.taken()

  check('the take is as long as what was played', got.length == want.length,
    `${got.length} vs ${want.length}`)

  let diff = 0
  for (let i = 0; i < want.length; i++)
    diff = Math.max(diff, Math.abs(got[i] - want[i]))
  check('...and the same samples: no fade and no pause in it', diff == 0,
    `max diff ${diff}`)
}

done('fade')
