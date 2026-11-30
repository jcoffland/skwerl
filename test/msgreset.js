// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A load renumbers every message index from 1 (see MsgIndexMap.reset), and the
// UI caches the last message per index and replays it to a new listener -- so
// the ring has to say WHERE the numbering changed, between the messages
// numbered the old way and the new (see AudioProcessor.renumber).  Without it
// a Beat Seq given the number an Analyzer had was replayed a spectrum.
//
//   node test/msgreset.js
//
// Run test/build.sh first.  AudioProcessor is driven directly, as in
// test/transport.js.
import {join} from 'path'
import {readFileSync} from 'fs'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {worklet} = await import(join(WORK, 'engine/workletShim.js'))
await import(join(WORK, 'engine/AudioProcessor.js'))
const {default: MsgType}    = await import(join(WORK, 'engine/MsgType.js'))
const {default: MsgQueue}   = await import(join(WORK, 'engine/MsgQueue.js'))
const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))
const {default: FFT}        = await import(join(WORK, 'algo/FFT.js'))
const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))

const fftWASM = await WebAssembly.compile(readFileSync(join(WORK, 'algo/pffft.wasm')))
const wtWASM  = await WebAssembly.compile(readFileSync(join(WORK, 'algo/wavetable.wasm')))
FFT.attach(fftWASM)
WaveKernel.attach(wtWASM)

const BLOCK = 128
globalThis.sampleRate   = 48000
globalThis.currentTime  = 0
globalThis.currentFrame = 0


// A processor, and the UI's end of the ring it writes -- plus a second writer
// on that ring, to fill it
function processor(size = 1 << 16) {
  const readBuf  = RingBuffer.allocate(1 << 16)
  const writeBuf = RingBuffer.allocate(size)
  const proc = new worklet.klass({processorOptions:
    {readBuf, writeBuf, fftWASM, wtWASM, nVoices: 1, bpm: 120}})

  const send  = (type, data) => proc.port.onmessage({data: {type, data}})
  const ui    = new MsgQueue(new RingBuffer(writeBuf), true)
  const other = new MsgQueue(new RingBuffer(writeBuf), false)
  const block = new Uint8Array(1 << 12)
  const types = () => {
    const out = []
    for (let msg; (msg = ui.pop(block));) out.push(msg.type)
    return out
  }

  const io  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const run = () => proc.process(io, [[new Float32Array(BLOCK), new Float32Array(BLOCK)]])

  return {proc, send, types, other, run}
}

const load = {cmd: 'load', data: {components: {}, connections: []}}


console.log('a load says so in the ring')
{
  const {send, types} = processor()
  types()
  send('cmd', load)
  const t = types()
  same('a RESET goes out with the load', t.filter(x => x == MsgType.RESET).length, 1)
  send('cmd', {cmd: 'reset'})
  same('...as it does with a reset', types().filter(x => x == MsgType.RESET).length, 1)
}


console.log('\na full ring owes it')
{
  const {proc, send, types, other, run} = processor(64)
  while (other.push(MsgType.VALUE, 7, 1)) {}
  send('cmd', load)
  check('no room: owed', proc.resetOwed)

  types()
  run()
  const t = types()
  same('paid first thing next block', t[0], MsgType.RESET)
  check('...and no longer owed', !proc.resetOwed)
}


done('msgreset')
