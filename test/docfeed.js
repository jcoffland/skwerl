// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Playing a sample DOCUMENT in the wave editor: its regions read over the file
// a block at a time into the ring, rather than rendered whole into a mix (see
// DocFeed, RingFeed, SamplePreview).
//
// The oracle is SampleSource itself -- what the DSP plays a document through --
// so what is checked is that the feed hands the worklet exactly that, in order,
// across a seek, a loop and an edit that lands while it plays.
//
//   node test/docfeed.js        (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {check, done} from './lib/check.js'

const {worklet} = await import(join(WORK, 'engine/workletShim.js'))

await installGlobals()

const {default: DocFeed}      = await import(join(WORK, 'engine/DocFeed.js'))
const {default: SampleSource} = await import(join(WORK, 'engine/SampleSource.js'))
const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))
const {default: RingBuffer}   = await import(join(WORK, 'engine/RingBuffer.js'))
const {RING}                  = await import(join(WORK, 'engine/sampleBlock.js'))

await import(join(WORK, 'engine/SamplePreview.js'))

const SamplePreview = worklet.klass

const RATE = 48000
const N    = RATE * 2

// Every sample says where in the FILE it is, so a region read from the wrong
// place, or a block from the wrong run, is a wrong number
const left  = Float32Array.from({length: N}, (_, i) => i / N)
const right = Float32Array.from({length: N}, (_, i) => -i / N)
const win   = SampleWindow.of([left, right], true)

// Two regions: the second half first and quieter, then the first half
// reversed, with a gap between them that plays as silence
const doc = {samp: 2, src: 'x', slip: 0, regions: [
  {id: 'a', at: 0,   from: 1, to: 2, fx: {gain: -6}},
  {id: 'b', at: 1.5, from: 0, to: 1, fx: {reverse: true}},
]}

const oracle = (d, from, len) => {
  const src = new SampleSource({...d, play: {from: 0, bars: 1}},
    new SampleWindow(win), RATE)
  const out = [new Float32Array(len), new Float32Array(len)]
  src.read(out, len, from)

  return out
}


const ring = new RingBuffer(RingBuffer.allocate(RING, Float32Array),
  Float32Array)
const feed = new DocFeed(win, RATE, ring, doc)
const node = new SamplePreview({processorOptions: {}})

node.port.onmessage({data: {ring: {buffer: ring.buf.buffer, channels: 2}}})
node.port.onmessage({data: {playing: true}})

const QUANTUM = 128
const out = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)]

async function play(frames) {
  const got = [[], []]

  for (let i = 0; i < frames; i += QUANTUM) {
    await feed.fill()
    node.process([], [out])
    for (let c = 0; c < 2; c++) got[c].push(...out[c])
  }

  return got
}

// Past the transport's 48 sample open, which is a fade and not the document
const differs = (got, want, skip = 128) => {
  let bad = 0
  for (let c = 0; c < 2; c++)
    for (let i = skip; i < want[c].length; i++)
      if (1e-6 < Math.abs(got[c][i] - want[c][i])) bad++

  return bad
}


// --- Straight through, over a region boundary and the gap -----------------
const END = Math.round(2.5 * RATE)
feed.region(0, END)
feed.seek(RATE - 6000, 1)
node.port.onmessage({data: {run: 1}})

{
  const got = await play(20000)
  const bad = differs(got, oracle(doc, RATE - 6000, 20000))

  check('what plays is the document, across a region edge and the gap', !bad,
    `${bad} samples differ`)
  check('...and the gap is silence', got[0].slice(7000, 20000)
    .every(v => !v), 'non-zero in the gap')
}


// --- A seek while it plays ---------------------------------------------------
// Under a new run: nothing of the old position may play
{
  const at = 4000

  feed.seek(at, 2)
  node.port.onmessage({data: {run: 2}})

  const got = await play(8000)
  const at0 = got[0].findIndex(v => v)
  const bad = differs(got.map(c => c.slice(at0)), oracle(doc, at, 8000 - at0), 0)

  check('a seek plays from where it was put, nothing of where it was', !bad,
    `${bad} samples differ`)
  check('...after at most a quantum of silence', at0 <= 128, `${at0}`)
}


// --- An edit while it plays -------------------------------------------------
// The same run and no seek: the position goes on, and what is read from the
// next block on is the new document.  Late by what is queued and no more.
const next = {...doc, regions: [{...doc.regions[0], fx: {gain: 0}},
  doc.regions[1]]}
{
  const from = node.where          // what the next quantum plays

  feed.edited(next, null)

  const got  = await play(8000)
  const want = oracle(next, from, 8000)
  const old  = oracle(doc, from, 8000)
  const late = got[0].findIndex((v, i) => 1e-6 < Math.abs(v - old[0][i]))
  const bad  = differs(got.map(c => c.slice(late)),
    want.map(c => c.slice(late)), 0)

  check('an edit carries on from where it was, no gap', got[0].every(v => v))
  check('...and plays the new document once the queue is through', !bad &&
    0 <= late, `${bad} samples differ`)
  check('...which is a short queue', late <= 4 * 2048, `${late} samples late`)
}


// --- Round a loop -------------------------------------------------------------
{
  const from = 2000, to = 2000 + 3000

  feed.loop = true
  feed.region(from, to)
  feed.seek(from, 3)
  node.port.onmessage({data: {run: 3}})

  const got  = await play(9000)
  const at0  = got[0].findIndex(v => v)
  const once = oracle(next, from, 3000)
  let bad = 0
  for (let i = 0; i < 9000 - at0; i++)
    if (1e-6 < Math.abs(got[0][at0 + i] - once[0][i % 3000])) bad++

  check('a loop goes round the region and comes back to its start', !bad,
    `${bad} samples differ`)
}


// --- Running out --------------------------------------------------------------
{
  feed.loop = false
  feed.region(0, 6000)
  feed.seek(2000, 4)
  node.port.onmessage({data: {run: 4}})

  await play(8000)
  check('without a loop the end stops the transport', !node.playing)
}


done('docfeed')
