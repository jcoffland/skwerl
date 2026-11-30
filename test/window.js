// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Playing and recording a sample that is not in memory: the window, the worker
// that fills it, and the take that is written out of it.
//
// The oracle throughout is `misses`.  A read the window cannot answer is the
// glitch this whole design exists to prevent, so the store here is given a
// LATENCY -- far worse than IndexedDB's -- and the audio thread is run against
// it exactly as it runs in the browser: synchronous blocks, with the feed only
// getting to move between them.  A read that has not landed stays not-landed
// for several blocks, which is the case that has to hold.
//
// What is checked:
//
//  - a region that fits the window is PINNED, and then nothing -- grains at
//    full jitter, reverse, a scrubbed position -- can miss
//  - one that does not fit is STREAMED, and a head marching through twelve
//    hours never outruns its lookahead
//  - every read is clamped into what is resident, so the worst a miss could do
//    is hold rather than fall silent
//  - a take goes to disk and comes back the same samples, including the audio
//    it appended to
//
//   test/build.sh && node test/window.js
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './lib/driver.js'
import {sampleWindow} from './lib/harness.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const BLOCK = 128
const RATE  = 48000

const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))
const {default: PageStore}    = await import(join(WORK, 'engine/PageStore.js'))
const {default: SampleFeed}   = await import(join(WORK, 'engine/SampleFeed.js'))
const {default: CacheWriter}  = await import(join(WORK, 'engine/CacheWriter.js'))
const {default: RingBuffer}   = await import(join(WORK, 'engine/RingBuffer.js'))
const {BUCKET}                = await import(join(WORK, 'algo/peaks.js'))
const {TAKE_PAGE}             = await import(join(WORK, 'audio/Sampler.js'))

const yieldOnce = () => new Promise(r => setImmediate(r))

// Every sample says where it is, so audio from the wrong page is obvious
const ramp = n => Float32Array.from({length: n}, (_, i) => (i % 10000) / 10000)


// A backend whose reads take TIME, which is the whole point of this file.
//
// The latency is counted in audio blocks rather than in milliseconds, because
// the audio thread here runs as fast as the machine will let it: a wall-clock
// delay would either be skipped entirely or make the test a stopwatch.  In
// blocks it is exact -- `delay` of 8 is a read that lands 21ms of audio later,
// several times worse than IndexedDB, and the same on every machine.
function backend(delay = 0) {
  const data    = new Map()
  const pending = []
  let meta  = null
  let reads = 0

  return {
    data,
    get reads() {return reads},
    get outstanding() {return pending.length},
    meta:    async () => meta,
    setMeta: async m => {meta = m},

    get(seq) {
      reads++
      const got = data.get(seq) ?? null

      if (!delay) return Promise.resolve(got)

      return new Promise(r => pending.push({left: delay, got, r}))
    },

    // One block of audio has gone by
    step() {
      for (const p of pending.splice(0))
        if (--p.left <= 0) p.r(p.got)
        else pending.push(p)
    },

    put:   async (seq, buf) => {data.set(seq, buf)},
    clear: async () => data.clear(),
  }
}


// A clip on "disk", in pages
async function onDisk(samples, page, latency = 0, bits = 16) {
  const back  = backend(latency)
  const store = new PageStore(back, {rate: RATE, channels: 2,
    length: samples[0].length, bucket: BUCKET, page, bits})

  for (let i = 0; i * page < samples[0].length; i++)
    await store.putPage(i, samples,
      Math.min(page, samples[0].length - i * page), i * page)

  return store
}


// The component, with a window over a store, and the feed that fills it
async function paged(store, values, opts = {}) {
  const N    = store.length
  const page  = store.pageSize
  const slots = opts.slots ?? 32
  const desc  = SampleWindow.allocate(store.channels,
    {length: N, pageSamples: page, slots, shared: true})

  desc.length = N

  const d    = await driver('Sampler', values, {rate: RATE, ...opts})
  const feed = new SampleFeed({win: new SampleWindow(desc), store})

  d.comp.onEdit({data: {_window: desc},
    state: {waveform: {_index: 1}, position: {_index: 2}}})

  return {d, feed, desc, N, page, slots}
}


// Run the audio thread against the feed the way the browser does: blocks are
// synchronous, and the feed only gets to move between them.
//
// Answers the loudest sample of the WHOLE run.  A grain cloud at full jitter
// schedules its grains at random, so whether the last block of one happens to
// hold a grain is a coin toss -- and a check that read only that block failed
// about half the time, whatever the code did (Joseph's suite, 2026-09-22).
async function play(d, feed, store, blocks, onBlock) {
  let loud = 0

  for (let b = 0; b < blocks; b++) {
    onBlock?.(b, d)
    d.ctx.frame = (d.ctx.frame ?? 0) + BLOCK
    d.comp.process(d.inputs, d.outputs, d.ctx)

    for (const v of d.outputs.audio[0][0])
      if (loud < Math.abs(v)) loud = Math.abs(v)

    store?.backend.step()
    feed.tick()
    await yieldOnce()
  }

  return loud
}


// Let the window fill before anything is played, which is what a note on a
// sample the transport has already loaded finds
async function warm(feed, d, store, blocks = 300) {
  await play(d, feed, store, blocks)

  d.comp.win.meta[d.comp.win.missAt] = 0
}


// --- A region that fits is pinned ------------------------------------------
{
  const PAGE = 4096
  const N    = PAGE * 16                  // half the window
  const src  = [ramp(N), ramp(N)]
  const store = await onDisk(src, PAGE, 8)
  const {d, feed} = await paged(store, {mode: 'granular', play: 'loop',
    gate: 1, speed: 1, jitter: 1, pitchjit: 0.5, spread: 1, density: 1,
    grsize: 0.05, start: 0, end: 1})

  await warm(feed, d, store)

  check('a region that fits is pinned', d.comp.pinned)

  await play(d, feed, store, 400)

  check('...and granular at full jitter never misses', !d.comp.win.misses,
    `${d.comp.win.misses} misses, ${store.backend.reads} reads`)

  // Backwards, and a scrubbed position: both read anywhere in the region
  d.set('speed', -1)
  await play(d, feed, store, 200)

  check('...nor does playing it backwards', !d.comp.win.misses,
    `${d.comp.win.misses}`)

  d.inputs.position.connected = true
  const loud = await play(d, feed, store, 200,
    b => d.set('position', (b * 37 % 100) / 100))

  check('...nor does scrubbing it', !d.comp.win.misses, `${d.comp.win.misses}`)
  check('...and it is making sound', 0 < loud, loud.toFixed(4))
}


// --- One that does not fit is streamed -------------------------------------
{
  const PAGE = 4096
  const N    = PAGE * 400                 // twelve times the window
  const src  = [ramp(N), ramp(N)]
  const store = await onDisk(src, PAGE, 8)
  const {d, feed} = await paged(store, {mode: 'repitch', play: 'loop', gate: 1,
    speed: 1, start: 0, end: 1})

  await warm(feed, d, store)

  check('a region too long to fit is streamed', !d.comp.pinned)

  // Three seconds of audio, with every page read landing 8 blocks late
  await play(d, feed, store, Math.floor(3 * RATE / BLOCK))

  check('...and a head marching through it never misses', !d.comp.win.misses,
    `${d.comp.win.misses} misses, ${store.backend.reads} reads`)

  // What came out is the clip: playback started at 0 and ran forward
  const out = d.outputs.audio[0][0]
  const at  = d.comp.voices[0].pos

  check('...and what it played is the clip',
    Math.abs(out[BLOCK - 1] - src[0][Math.floor(at)]) < 0.01,
    `${out[BLOCK - 1].toFixed(4)} vs ${src[0][Math.floor(at)].toFixed(4)}`)

  // Jitter over a region far bigger than the window: clamped into what is
  // resident rather than allowed to miss
  d.inputs.mode = 'granular'
  d.set('jitter', 1)
  d.set('grsize', 0.05)

  const before = d.comp.win.misses

  await play(d, feed, store, 400)

  check('...and a jittered grain is clamped, not missed',
    d.comp.win.misses - before < 20,
    `${d.comp.win.misses - before} misses in 400 blocks`)
  check('...and still makes sound', d.outputs.audio[0][0].some(v => v))
}


// --- An offline render waits for the pages ---------------------------------
// The one place the audio is allowed to wait for the disk: a render produces
// faster than any timer would answer, so it pumps the feed itself between
// blocks (see RenderWorker).  Nothing may miss, INCLUDING the first block --
// which is what the window's load-time preload is for.
{
  const PAGE = 4096
  const N    = PAGE * 400
  const src  = [ramp(N), ramp(N)]
  const store = await onDisk(src, PAGE, 2)
  const {d, feed} = await paged(store, {mode: 'repitch', play: 'loop', gate: 1,
    speed: 1, start: 0, end: 1})

  // Here the reads are answered on their own clock rather than per block: a
  // render has no block rate, and waiting for the disk is what it does
  const disk = setInterval(() => store.backend.step(), 0)

  // What the render does before its first block
  await feed.tick()

  check('a load asks for the head of the clip', d.comp.win.resident(0))

  // Ten seconds of audio, rendered as fast as the loop will go
  for (let b = 0; b < Math.floor(10 * RATE / BLOCK); b++) {
    d.ctx.frame = b * BLOCK
    d.comp.process(d.inputs, d.outputs, d.ctx)
    await feed.tick()
  }

  clearInterval(disk)

  check('...and a render that waits between blocks never misses',
    !d.comp.win.misses, `${d.comp.win.misses} misses, ` +
      `${store.backend.reads} reads`)

  const out = d.outputs.audio[0][0]

  check('...so what it renders is the clip, not silence',
    out.some(v => v) && Math.abs(out[BLOCK - 1] -
      src[0][Math.floor(d.comp.voices[0].pos)]) < 0.01)
}


// --- A miss holds rather than falling silent -------------------------------
// Nothing is filled at all here, so every read is a miss: what matters is that
// the component does not produce garbage or NaN
{
  const PAGE = 4096
  const N    = PAGE * 400
  const desc = SampleWindow.allocate(2,
    {length: N, pageSamples: PAGE, slots: 32})

  desc.length = N

  const d = await driver('Sampler', {mode: 'repitch', play: 'loop', gate: 1,
    speed: 1, start: 0, end: 1}, {rate: RATE})

  d.comp.onEdit({data: {_window: desc},
    state: {waveform: {_index: 1}, position: {_index: 2}}})

  await play(d, {tick: () => {}}, null, 20)

  const bad = [...d.outputs.audio[0][0]].some(v => !Number.isFinite(v))

  check('an empty window is silence and not NaN', !bad)
  check('...and it counted the misses', 0 < d.comp.win.misses,
    `${d.comp.win.misses}`)
}


// --- A take goes to disk and comes back ------------------------------------
{
  const back = backend(0)
  const out  = new CacheWriter(back,
    {rate: RATE, channels: 2, page: TAKE_PAGE, bits: 32})

  await out.open()

  // What the component was holding, which the take appends to
  const HELD = 3000
  const held = [ramp(HELD), ramp(HELD)]

  const d = await driver('Sampler', {rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {_window: sampleWindow(held)},
    state: {waveform: {_index: 1}, position: {_index: 2}}})

  const blocks = 300
  const input  = i => ((i * 7) % 1000) / 1000
  const feedBlock = b => {
    for (let ch = 0; ch < 2; ch++)
      for (let s = 0; s < BLOCK; s++)
        d.inputs.audio[0][ch][s] = input(b * BLOCK + s)
  }

  // One block of recording before anything is attached, which is the real
  // case: the button is pressed and the main thread takes a moment to answer.
  // Nothing is done about it -- the flusher reads the window, so it catches up
  // by itself (see Sampler.flush).
  feedBlock(0)
  d.comp.process(d.inputs, d.outputs, d.ctx)

  const win  = d.comp.win
  const ring = RingBuffer.allocate(1 << 19, Float32Array)
  const feed = new SampleFeed({win: new SampleWindow(win.desc),
    store: out.store, out, ring: new RingBuffer(ring, Float32Array), run: 1})

  check('recording started a take at the end of what it held',
    win.length == HELD + BLOCK, `${win.length}`)

  // Priming: the audio the take appends to, written by the side that has it
  await feed.prime(held, HELD)
  feed.priming = false

  d.comp.setTake({ring, from: HELD, run: 1})

  for (let b = 1; b <= blocks; b++) {
    feedBlock(b)
    d.comp.process(d.inputs, d.outputs, d.ctx)

    // A writer that stalls for a while, to prove the flush catches up rather
    // than leaving a hole where it fell behind
    if (b < 100 || 150 <= b) await feed.tick()
  }

  // Recording stops: the last partial block is pushed and the ring drained
  d.set('rec', 0)
  d.comp.process(d.inputs, d.outputs, d.ctx)

  const store = await feed.tick()

  check('the take was finished', !!store,
    store ? `${store.length} samples` : '')
  check('...with no gaps between the blocks', !feed.gaps, `${feed.gaps}`)
  check('...covering what was held and what was recorded',
    store && store.length == HELD + (blocks + 1) * BLOCK,
    `${store?.length} vs ${HELD + (blocks + 1) * BLOCK}`)
  check('...as float32, since a take has no source', store?.bits == 32)

  // Read it back: the held audio first, then the take
  let worst = 0
  let worstAt = 0

  for (let i = 0; i < store.length; i++) {
    const page = await store.page(store.pageOf(i))
    const v    = page[0][i - store.pageAt(store.pageOf(i))]
    const want = i < HELD ? held[0][i] : input(i - HELD)
    const d2   = Math.abs(v - want)

    if (worst < d2) {worst = d2; worstAt = i}
    if (0.001 < worst) break
  }

  check('...and it reads back as the audio that went in', worst < 1e-6,
    `worst ${worst.toExponential(2)} at ${worstAt}`)
}


// --- The form every sample arrives in ---------------------------------------
// What MediaResolve builds and what the UI reads back out of it are two halves
// of one thing: the audio goes over as a window and the UI's account of what
// went over is a view into that same memory (see MediaResolve.load, `sent`).
// Nothing else checks that pair, and the fetch that feeds it needs a browser.
{
  const {default: SampleWindow, chansOf} =
    await import('./.work/algo/SampleWindow.js')

  // Mono, because that is the case with a shape to get wrong: a file with one
  // channel is written to both of the window's
  const mono = new Float32Array(1000).map((_, i) => Math.sin(i / 7))
  const desc = SampleWindow.of([mono])
  const back = chansOf(desc)

  check('a held sample arrives as a window', !!desc && desc.length == 1000,
    `${desc?.length}`)
  check('...that is all here', new SampleWindow(desc).held)
  check('...with both channels written', back?.length == 2, `${back?.length}`)

  let worst = 0
  for (let i = 0; i < mono.length; i++)
    for (const ch of back) worst = Math.max(worst, Math.abs(ch[i] - mono[i]))

  check('...and it reads back as what went in', !worst,
    worst.toExponential(2))

  const win = new SampleWindow(desc)
  check('...as the DSP reads it too', win.at(0, 500) == mono[500] &&
    win.at(1, 500) == mono[500], `${win.at(1, 500)} / ${mono[500]}`)
  check('...having missed nothing', !win.misses, `${win.misses}`)

  check('nothing to hold is no window', !SampleWindow.of([]))
  check('...and a paged window has no channels to hand back',
    !chansOf(SampleWindow.allocate(2,
      {length: 9e5, pageSamples: 4096, slots: 8})))
}


done('window')
