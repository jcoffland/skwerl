// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Runs the real AudioGraph outside the browser, so a change to the engine can
// be checked against recorded output instead of by ear.  Everything the worklet
// scope provides -- sampleRate, the FFT module, the transport counters -- is
// supplied here; the engine code itself is the code that ships.
//
// Regenerate test/.work first (test/build.sh); see test/run.js for the suite.
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'

const here  = dirname(fileURLToPath(import.meta.url))
export const WORK = join(here, '..', '.work')

const BLOCK = 128
const CHS   = 2

// The worklet globals the engine reads directly
export async function installGlobals(rate = 48000) {
  globalThis.sampleRate  = rate
  globalThis.currentTime  = 0
  globalThis.currentFrame = 0

  // FFT.attach() wants a compiled module; several components build one eagerly
  const FFT  = (await import(join(WORK, 'algo/FFT.js'))).default
  const wasm = readFileSync(join(WORK, 'algo/pffft.wasm'))
  FFT.attach(await WebAssembly.compile(wasm))

  // The Wavetable SIMD kernel, the same way the worklet gets it
  const {default: WaveKernel} = await import(join(WORK, 'algo/WaveKernel.js'))
  WaveKernel.attach(await WebAssembly.compile(
    readFileSync(join(WORK, 'algo/wavetable.wasm'))))
  seedSource = (await import(join(WORK, 'algo/seed.js'))).default
  releaseBuses = (await import(join(WORK, 'engine/buses.js'))).releaseBuses
}


// Audio as a component is handed it: a window descriptor, which is what
// MediaResolve sends and the only form a player reads (see
// algo/SampleWindow.of, docs/Sample_Clips.md).  Tests used to pass the channel
// arrays straight in, which stopped being a shape anything accepts.
//
// Loaded at import rather than in `installGlobals`, because the tests that hand
// a component its audio are driver tests and a driver sets up its own context
// -- it never calls that (see lib/driver.js).
const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))

export const sampleWindow = chans => SampleWindow.of(chans)


// A Lanes' inputs as the engine hands them over: ungated, a loop runs off the
// song's own beat (see audio/Lanes.where).  `held` wires the gate high from the
// first sample, which with `trigger` plays the Lanes once from the top.
const unwired = () => Object.assign([], {connected: false})
export const lanesInputs = (play = 'loop', held = false) => ({phase: unwired(),
  gate: held ? Object.assign([new Float32Array(128).fill(1)], {connected: true})
    : unwired(), play})


// Loaded from the BUILT tree in installGlobals, so the tests exercise the seed
// source that ships rather than a copy of it here (see algo/seed.js)
let seedSource

// ...as is the rule for releasing a bus whose writer has gone.  This loop is a
// second copy of AudioProcessor's, so anything it can share, it shares.
let releaseBuses

// A context matching what AudioProcessor assembles, minus the message plumbing
export function makeCtx(rate = 48000, nVoices = 4) {
  return {
    debug:     !!process.env.DEBUG,
    nVoices,
    rate,
    invRate:   1 / rate,
    midiCH:    0,
    seed:      0.5,
    nextSeed:  seedSource(12345),
    bps:       new Float32Array(BLOCK),
    bpm:       new Float32Array(BLOCK),
    bpmOut:    new Float32Array(BLOCK),
    phase:     new Float32Array(BLOCK),
    beat:      0,
    time:      0,       // The audio clock, whose zero is not the song's
    songLength: 0,      // The song's end, in beats or seconds when songTimed
    songTimed:  false,
    songTime:   0,      // Seconds the transport has run, at block start
    barBeats:   4,      // How long a bar is, in beats...
    sig:        {top: 4, bottom: 4},   // ...and the signature it came from
    grooveOut: new Float32Array(BLOCK),
    grooveHeld: false,
    bpmHeld:    false,
    groove:    new Float32Array(BLOCK),
    update:    () => {},
    warn:      () => {},
  }
}


// The REAL map, not a stand-in.  It needs nothing of the worklet -- no ring
// buffer, no port -- and the stand-in that used to sit here modelled neither
// half of what it does: it handed out a new index every time (so an index was
// not stable for its key) and took a duplicate registration quietly (so a
// mailbox left live by a teardown that missed it was invisible here and threw
// in the browser).  Loaded from the mirror, like the rest of the engine.
export async function makeMsgIdx() {
  const {default: MsgIndexMap} = await import(join(WORK, 'engine/MsgIndexMap.js'))
  return new MsgIndexMap()
}


// A config from the UI always arrives complete, having been through
// AudioComponent.getConfig; one written by hand here has not, so fill in the
// containers the engine reads unguarded.  Recurses into compound internals.
function normalize(graph) {
  for (const config of Object.values(graph.components ?? {})) {
    config.inputs  ??= {}
    config.outputs ??= {}
    config.state   ??= {}
    if (config.data?.graph) normalize(config.data.graph)
  }
  return graph
}


// One engine instance: graph, voice pool, transport.  `run()` returns the
// summed stereo output, which is what any change has to leave alone.
export class Engine {
  constructor({rate = 48000, nVoices = 4, bpm = 120} = {}) {
    this.rate = rate
    this.ctx  = makeCtx(rate, nVoices)
    this.bpm  = bpm    // the project's own, which a BPM Out overrides
    this.ctx.bpmOut.fill(bpm)
    this.phase  = 0
    this.beat   = 0
    this.frames = 0
  }


  // Where the song ends, as AudioProcessor takes it: beats, or seconds when
  // `timed`.  Nothing here stops at it -- what reads it is a component that
  // measures against the arrangement (see Curve's Song time base).  The meter
  // comes with it, as it does from the project (see App.sendSong).
  song(length, timed = false, barBeats = 4) {
    this.ctx.songLength = length
    this.ctx.songTimed  = timed
    this.ctx.barBeats   = barBeats
  }


  async load(graph) {
    const {default: AudioGraph}   = await import(join(WORK, 'engine/AudioGraph.js'))
    const {default: VoiceManager} = await import(join(WORK, 'engine/VoiceManager.js'))

    this.voiceMan = new VoiceManager(this.ctx)
    this.msgIdx   = await makeMsgIdx()
    this.graph    = new AudioGraph(this.msgIdx, this.ctx)
    this.graph.command('load', normalize(graph))
    return this
  }


  // Notes go where they go in the worklet: to whichever MIDI In listens on the
  // channel (see AudioGraph.onMIDINote).  `chan` is the wire channel, 0-15.
  midi(note, velocity, on, chan = 0) {
    this.graph.onMIDINote({channel: chan, note, velocity, on})
  }

  noteOn(note, vel = 0.8, chan = 0) {this.midi(note, vel, true, chan)}
  noteOff(note, chan = 0)           {this.midi(note, 0, false, chan)}
  setValue(id, port, value) {
    this.graph.command('set-value', {id, port, key: 'value', end: value})
  }
  edit(id, patch, port) {this.graph.onEdit({id, port, patch})}


  // Advance one block, exactly as AudioProcessor.process does
  block() {
    const ctx     = this.ctx
    const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]

    ctx.inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
    ctx.outputs = outputs
    ctx.frame   = globalThis.currentFrame
    ctx.time     = globalThis.currentTime
    ctx.beat     = this.beat
    ctx.songTime = this.frames / this.rate

    releaseBuses(ctx, this.bpm)

    const inv60SR = 1 / (60 * this.rate)
    for (let i = 0; i < BLOCK; i++) {
      const bpm  = Math.min(Math.max(ctx.bpmOut[i], 20), 999)
      ctx.bpm[i] = bpm
      ctx.bps[i] = bpm * inv60SR
      this.phase += ctx.bps[i]
      if (1 <= this.phase) this.phase -= 1
      ctx.phase[i] = this.phase
      this.beat   += ctx.bps[i]
      let p = (this.phase + ctx.grooveOut[i]) % 1
      if (p < 0) p += 1
      ctx.groove[i] = p
    }

    this.graph.processVoices(ctx)
    this.graph.process(ctx)

    globalThis.currentFrame += BLOCK
    globalThis.currentTime  += BLOCK / this.rate
    this.frames             += BLOCK

    return outputs[0]
  }


  // `events` maps a block index to a callback, for notes and knob moves
  run(blocks, events = {}) {
    const out = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)]

    for (let b = 0; b < blocks; b++) {
      events[b]?.(this)
      const blk = this.block()
      for (let ch = 0; ch < CHS; ch++) out[ch].set(blk[ch], b * BLOCK)
    }

    return out
  }
}


// Summary of a run, so a regression shows up as a number rather than a diff of
// 25k samples.  Peak and RMS catch level changes; the checksum catches anything.
export function summarize(out) {
  const stats = out.map(ch => {
    let peak = 0, sum = 0, nan = 0
    for (const v of ch) {
      if (!isFinite(v)) {nan++; continue}
      const a = Math.abs(v)
      if (peak < a) peak = a
      sum += v * v
    }
    return {peak, rms: Math.sqrt(sum / ch.length), nan}
  })

  // Order-sensitive checksum over the quantized signal
  let sum = 0
  for (const ch of out)
    for (let i = 0; i < ch.length; i++)
      sum = (sum * 31 + Math.round(ch[i] * 1e6)) | 0

  return {peak: stats.map(s => s.peak), rms: stats.map(s => s.rms),
    nan: stats.reduce((a, s) => a + s.nan, 0), sum}
}


export function compare(a, b) {
  let max = 0, at = -1
  for (let ch = 0; ch < a.length; ch++)
    for (let i = 0; i < a[ch].length; i++) {
      const d = Math.abs(a[ch][i] - b[ch][i])
      if (max < d) {max = d; at = i}
    }
  return {max, at}
}
