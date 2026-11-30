// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The transport: seeking, the loop region, and the position it reports.
//
//   node test/transport.js
//
// Run test/build.sh first.  AudioProcessor is driven directly, the way the
// offline render drives it (see RenderWorker.js), so what is checked is the
// transport that ships rather than a model of it.
import {join} from 'path'
import {readFileSync} from 'fs'
import {WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const {worklet} = await import(join(WORK, 'engine/workletShim.js'))
await import(join(WORK, 'engine/AudioProcessor.js'))
const {default: MsgType}    = await import(join(WORK, 'engine/MsgType.js'))
const {default: MsgQueue}   = await import(join(WORK, 'engine/MsgQueue.js'))
const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))
const {default: FFT}        = await import(join(WORK, 'algo/FFT.js'))
const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))

const RATE  = 48000
const BLOCK = 128
const BPM   = 120
const BEATS_PER_BLOCK = BPM / 60 * BLOCK / RATE   // 0.0053333...

const fftWASM = await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/pffft.wasm')))
const wtWASM  = await WebAssembly.compile(
  readFileSync(join(WORK, 'algo/wavetable.wasm')))
FFT.attach(fftWASM)
WaveKernel.attach(wtWASM)


// A processor playing an empty graph.  Nothing has to make a sound: what is
// under test is the counters, which run whatever the graph is.
function transport(song) {
  globalThis.sampleRate   = RATE
  globalThis.currentTime  = 0
  globalThis.currentFrame = 0

  const readBuf  = RingBuffer.allocate(1 << 16)
  const writeBuf = RingBuffer.allocate(1 << 16)
  const proc = new worklet.klass({processorOptions:
    {readBuf, writeBuf, fftWASM, wtWASM, nVoices: 1, bpm: BPM}})

  const send = (type, data) => proc.port.onmessage({data: {type, data}})
  send('cmd', {cmd: 'load', data: {components: {}, connections: []}})
  send('bpm', BPM)
  if (song) send('song', song)
  send('play')

  // The UI's side of the ring, so the position reports can be read back
  const readQ   = new MsgQueue(new RingBuffer(writeBuf), true)
  const block   = new Uint8Array(1 << 12)
  const inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
  const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]

  const run = blocks => {
    const out = []

    for (let i = 0; i < blocks && proc.playing; i++) {
      proc.process(inputs, outputs)
      globalThis.currentFrame += BLOCK
      globalThis.currentTime  += BLOCK / RATE
      out.push(proc.beat)
    }

    return out
  }

  // Every position report still in the queue, as [beat, seconds]
  const positions = () => {
    const out = []

    while (true) {
      const msg = readQ.pop(block)
      if (!msg) break
      if (msg.type == MsgType.BLOCK && msg.index == proc.posIdx)
        out.push([...new Float32Array(block.buffer, 0, msg.length / 4)])
    }

    return out
  }

  return {proc, send, run, positions}
}


const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps


console.log('a song with an end')
{
  // 8 beats at 120bpm = 4s = 1500 blocks; run past it and it must have stopped
  const t = transport({length: 8, timed: false, loop: false})
  const beats = t.run(2000)

  check('stops at the song`s end', !t.proc.playing, `${beats.length} blocks`)
  check('...having run the whole song', near(beats.at(-1), 8, BEATS_PER_BLOCK),
    `beat ${beats.at(-1).toFixed(4)}`)
  check('...and said so', worklet.posted.some(m => m.type == 'ended'))
}

console.log('\nthe whole song looped')
{
  // No region marked: looping wraps at the song's end, as it always did
  const t = transport({length: 8, timed: false, loop: true})
  const beats = t.run(2000)

  check('never stops', t.proc.playing)
  check('wraps at the end', beats.every(b => b < 8 + BEATS_PER_BLOCK))
  check('...and keeps the overshoot, so passes stay on the beat',
    near(beats.at(-1) % 8, (beats.length * BEATS_PER_BLOCK) % 8, 1e-2),
    `beat ${beats.at(-1).toFixed(4)}`)
}

{
  // A seek clamped to the song's end lands ON it, which is the loop's end too:
  // it wraps there rather than ending the song
  const t = transport({length: 8, timed: false, loop: true})
  worklet.posted.length = 0
  t.send('seek', 8)
  const beats = t.run(10)

  check('a seek onto the end wraps', t.proc.playing &&
    !worklet.posted.some(m => m.type == 'ended'))
  check('...back to the start', beats.every(b => b < 1),
    `beat ${beats[0].toFixed(4)}`)
}

{
  const t = transport({length: 60, timed: true, loop: true})
  t.send('seek', 60)
  t.run(10)

  check('...in a timed song too', t.proc.playing &&
    t.proc.frames / RATE < 1, `${(t.proc.frames / RATE).toFixed(3)}s`)
}

console.log('\na loop region')
{
  const t = transport(
    {length: 32, timed: false, loop: true, loopStart: 8, loopEnd: 16})
  const beats = t.run(4000)

  // Played in from the top: through 0..8 once, then round 8..16 forever
  const before = beats.filter(b => b < 8).length
  check('plays in from before the region', 0 < before, `${before} blocks`)
  check('then never leaves it',
    beats.slice(before + 1).every(b => 8 <= b && b < 16 + BEATS_PER_BLOCK))
  check('and never reaches the song`s end', t.proc.playing)
}

{
  // The head starts past the region, so there is nothing to hold it: it plays
  // out to the song's own end
  const t = transport(
    {length: 32, timed: false, loop: true, loopStart: 4, loopEnd: 8})
  t.send('seek', 16)
  const beats = t.run(6000)

  check('past the region, it plays on to the end', !t.proc.playing)
  check('...without being pulled back into it', beats.every(b => 16 <= b))
}

console.log('\nrendering a marked region')
{
  // What RenderWorker does for a region: its end is the song's, its start is a
  // seek, and nothing wraps.  Beats 8..16 of what the project calls 32.
  const t = transport({length: 16, timed: false, loop: false})
  t.send('seek', 8)
  const beats = t.run(4000)
  const ran   = beats.length * BEATS_PER_BLOCK

  check('starts where the region does', near(beats[0], 8, BEATS_PER_BLOCK * 2),
    `beat ${beats[0].toFixed(4)}`)
  check('...and stops where it ends', !t.proc.playing, `beat ${beats.at(-1)}`)
  check('...so it is the region long, not the song',
    near(ran, 8, BEATS_PER_BLOCK * 2), `${ran.toFixed(3)} beats`)
}

console.log('\nseeking')
{
  const t = transport({length: 64, timed: false, loop: false})
  t.run(10)
  t.send('seek', 20)
  const beats = t.run(2)

  check('lands on the beat asked for', near(beats[0], 20, BEATS_PER_BLOCK * 2),
    `beat ${beats[0].toFixed(4)}`)
  check('and carries on from there', beats[1] > beats[0])
  check('the beat phase follows it',
    near(t.proc.phase, t.proc.beat - Math.floor(t.proc.beat), 1e-2))
}

{
  // A song in time counts frames, so that is what a seek has to move
  const t = transport({length: 60, timed: true, loop: false})
  t.run(10)
  t.send('seek', 30)
  t.run(1)

  check('a timed song seeks in seconds',
    near(t.proc.frames / RATE, 30, 0.01), `${t.proc.frames / RATE}s`)
  check('...and the beat follows at the running tempo',
    near(t.proc.beat, 30 * BPM / 60, 0.1), `beat ${t.proc.beat.toFixed(3)}`)
}

console.log('\nposition reports')
{
  const t = transport({length: 64, timed: false, loop: false})
  t.run(100)
  const pos = t.positions()

  check('reported while playing', 0 < pos.length, `${pos.length} in 100 blocks`)
  check('...in beats and seconds both',
    pos.every(([b, s]) => near(s, b * 60 / BPM, 1e-2)),
    pos.at(-1)?.map(v => v.toFixed(3)).join(', '))
  check('...and rising', pos.at(-1)[0] > pos[0][0])
}

// A Groove Out and a BPM Out drive the transport by writing a ctx buffer every
// block, so nothing used to notice when one stopped running: the offset or the
// tempo it last wrote stayed in force until the page was reloaded, and in the
// BPM Out's case got saved into the project.  See engine/buses.js.
console.log('\na bus whose writer has gone')
{
  const con = (srcID, srcPort, dstID, dstPort) =>
    ({srcID, srcPort, dstID, dstPort})

  const t = transport()
  const knob = {type: 'Constant', x: 0, y: 0, inputs: {value: {value: 0.25}}}
  const both = {
    k: knob,
    g: {type: 'GrooveOut', x: 2, y: 0},
    b: {type: 'BPMOut', x: 2, y: 2, inputs: {bpm: {value: 90}}},
  }
  const load = (components, connections) =>
    t.send('cmd', {cmd: 'load', data: {components, connections}})

  const groove = () => t.proc.ctx.grooveOut[0]
  const bpm    = () => t.proc.ctx.bpm[0]

  load(both, [con('k', 'value', 'g', 'phase')])
  t.run(4)
  check('a Groove Out sets the offset', near(groove(), 0.25), `${groove()}`)
  check('...and a BPM Out the tempo', near(bpm(), 90), `${bpm()}`)

  // Unwired: not asking for an offset of zero, asking for nothing
  load(both, [])
  t.run(4)
  check('cutting its wire gives the offset back', groove() == 0, `${groove()}`)
  check('...and leaves the tempo alone, that one is still wired', near(bpm(), 90),
    `${bpm()}`)

  load(both, [con('k', 'value', 'g', 'phase')])
  t.run(4)
  check('re-wiring takes it again', near(groove(), 0.25), `${groove()}`)

  // Deleted outright, which is the case no plan can be asked about.  Long
  // enough for the tempo report too: that one runs at ~30Hz, so a handful of
  // blocks would pass or fail on where in its cycle this landed.
  load({k: knob}, [])
  t.run(32)
  check('deleting them gives both back', groove() == 0 && near(bpm(), BPM),
    `groove ${groove()}, bpm ${bpm()}`)
  check('...and the tempo is re-reported', t.proc.bpmSent == BPM,
    `${t.proc.bpmSent}`)
}


done('transport')
