// Runs a graph against a specific engine tree.  Separate from harness.js so two
// trees can be loaded in one process without their module graphs colliding --
// each tree has its own absolute paths, so Node caches them independently.
import {readFileSync} from 'fs'
import {join} from 'path'

const BLOCK = 128
const CHS   = 2

const attached = new Set()


function normalize(graph) {
  for (const config of Object.values(graph.components ?? {})) {
    config.inputs  ??= {}
    config.outputs ??= {}
    config.state   ??= {}
    if (config.data?.graph) normalize(config.data.graph)
  }
  return graph
}


function makeCtx(rate, nVoices) {
  return {
    debug: !!process.env.DEBUG, nVoices, rate, invRate: 1 / rate,
    sigTop: 4, sigBottom: 4, midiCH: 0, seed: 0.5, seedState: 12345,
    nextSeed() {
      return this.seedState = (this.seedState * 1664525 + 1013904223) >>> 0
    },
    bps:   new Float32Array(BLOCK), bpm:       new Float32Array(BLOCK),
    bpmOut: new Float32Array(BLOCK), phase:    new Float32Array(BLOCK),
    grooveOut: new Float32Array(BLOCK), groove: new Float32Array(BLOCK),
    beat: 0, update: () => {}, warn: () => {},
  }
}


class FakeMsgIdx {
  constructor() {this.next = 1; this.map = new Map()}
  add(key, cb) {const i = this.next++; this.map.set(i, cb ?? null); return i}
  get(i)       {return this.map.get(i)}
  del(i)       {this.map.delete(i)}
  reset()      {this.next = 1; this.map.clear()}
}


// The transport is reset per run so two trees see byte-identical inputs
export async function run(work, graph, script = {}, blocks = 100,
    {rate = 48000, nVoices = 4, bpm = 120} = {}) {
  globalThis.sampleRate = rate
  globalThis.currentTime = 0
  globalThis.currentFrame = 0

  if (!attached.has(work)) {
    attached.add(work)
    const FFT = (await import(join(work, 'algo/FFT.js'))).default
    FFT.attach(await WebAssembly.compile(readFileSync(join(work, 'algo/pffft.wasm'))))
  }

  const {default: AudioGraph}   = await import(join(work, 'engine/AudioGraph.js'))
  const {default: VoiceManager} = await import(join(work, 'engine/VoiceManager.js'))

  const ctx = makeCtx(rate, nVoices)
  ctx.bpmOut.fill(bpm)

  const voiceMan = new VoiceManager(ctx)
  const gr       = new AudioGraph(new FakeMsgIdx(), ctx)
  gr.command('load', normalize(graph))

  const e = {
    graph: gr,
    voiceMan,
    noteOn:  (n, v = 0.8) => voiceMan.pool.noteOn(n, v),
    noteOff: n => voiceMan.pool.noteOff(n),
    setValue: (id, port, value) =>
      gr.command('set-value', {id, port, key: 'value', end: value}),
    edit: (id, patch, port) => gr.onEdit({id, port, patch}),
  }

  const out = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)]
  let phase = 0, beat = 0

  for (let b = 0; b < blocks; b++) {
    script[b]?.(e)

    const outputs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
    ctx.inputs  = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]
    ctx.outputs = outputs
    ctx.frame   = globalThis.currentFrame
    ctx.time    = globalThis.currentTime
    ctx.beat    = beat

    const inv60SR = 1 / (60 * rate)
    for (let i = 0; i < BLOCK; i++) {
      const v = Math.min(Math.max(ctx.bpmOut[i], 20), 999)
      ctx.bpm[i] = v
      ctx.bps[i] = v * inv60SR
      phase += ctx.bps[i]
      if (1 <= phase) phase -= 1
      ctx.phase[i] = phase
      beat += ctx.bps[i]
      let p = (phase + ctx.grooveOut[i]) % 1
      if (p < 0) p += 1
      ctx.groove[i] = p
    }

    voiceMan.process(ctx)
    gr.processPools(ctx)
    gr.process(ctx)

    globalThis.currentFrame += BLOCK
    globalThis.currentTime  += BLOCK / rate

    for (let ch = 0; ch < CHS; ch++) out[ch].set(outputs[0][ch], b * BLOCK)
  }

  return out
}
