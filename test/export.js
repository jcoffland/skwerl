// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Getting an edited clip back out, without ever assembling it.
//
// This is the end of the whole chain and the one place a mistake anywhere in
// it becomes a file that is quietly wrong: the pieces say what the clip is,
// the index says where in the source each stretch begins, and the muxer writes
// what it is handed.  So what is checked is the samples that come out the far
// end, against the samples the edits say should -- not a length, not a size.
//
// A wav needs no encoder, so it runs here; the compressed formats are
// WebCodecs and are not in Node.
//
//   test/media.sh && node test/export.js
import {readFileSync, existsSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {writeCache}    from '../src/engine/SampleCache.js'
import {streamPieces}  from '../src/engine/sampleStream.js'
import {encodeStream}  from '../src/engine/encode.js'
import {blobSink, mediaSink} from '../src/engine/sink.js'
import registry        from '../src/engine/MediaRegistry.js'
import openSource      from '../src/engine/audioSource.js'
import PagedDoc        from '../src/engine/PagedDoc.js'
import WaveFile        from '../src/algo/WaveFile.js'
import * as edit       from '../src/algo/pieceEdit.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const media = join(here, '.media')

if (!existsSync(join(media, 't.wav'))) {
  console.log('  no test media: run test/media.sh first')
  process.exit(0)
}


function memBackend() {
  const data = new Map()
  let meta   = null

  return {
    meta:    async () => meta,
    setMeta: async m => {meta = m},
    get:     async seq => data.get(seq) ?? null,
    put:     async (seq, buf) => {data.set(seq, buf)},
    clear:   async () => {data.clear(); meta = null},
  }
}


const bytes = readFileSync(join(media, 't.wav'))
const blob  = new Blob([bytes])
const truth = WaveFile.parse(bytes)
const store = await writeCache(memBackend(), await openSource(blob))
const N     = store.length


// What the exported wav actually holds
const decode = sink => WaveFile.parse(new Uint8Array(
  Buffer.concat(sink.parts.map(p => Buffer.from(
    p.buffer ?? p, p.byteOffset ?? 0, p.byteLength ?? p.length)))))


// ...decoded again from the file, and off the float32 pages -- the cache IS
// the audio, so the two must be the same samples (see sampleStream.streamBase).
// Every export below is made both ways and any difference counted.
let pageDiffs = 0, pageRuns = 0

async function exported(doc, from = 0, to = doc.length) {
  const way = async src => {
    const sink = blobSink('audio/wav')

    await encodeStream('wav', streamPieces(src, store, doc, from, to),
      store.rate, store.channels, sink, {frames: to - from})

    return decode(sink)
  }

  const got   = await way(await openSource(blob))
  const pages = await way(null)

  pageRuns++
  pageDiffs += pages.channels[0].length != got.channels[0].length ? 1
    : same(pages.channels, got.channels, 0)

  return got
}


// int16 on the way out, so within a step of full scale of what went in
const same = (got, want, eps = 4e-5) => {
  let bad = 0

  for (let c = 0; c < got.length; c++)
    for (let i = 0; i < want[c].length; i++)
      if (Math.abs(got[c][i] - want[c][i]) > eps) bad++

  return bad
}


// --- Untouched ---------------------------------------------------------------
{
  const doc = new PagedDoc(store)
  const got = await exported(doc)

  check('an untouched clip comes back as itself',
    got.channels[0].length == N && !same(got.channels, truth.channels),
    `${got.channels[0].length} of ${N} samples`)

  check('...at the rate and width it went in at',
    got.rate == store.rate && got.channels.length == store.channels &&
    got.bits == 16, `${got.rate}Hz ${got.channels.length}ch ${got.bits}-bit`)
}


// --- A trim ------------------------------------------------------------------
// The thing a twelve hour recording is opened for
{
  const doc = new PagedDoc(store)
  const at  = 100000
  const len = 60000

  doc.do(edit.trimOps(doc, at, len), 'trim')

  const got  = await exported(doc)
  const want = truth.channels.map(ch => ch.slice(at, at + len))

  check('a trim exports exactly what was kept',
    got.channels[0].length == len && !same(got.channels, want),
    `${got.channels[0].length} of ${len}, ${same(got.channels, want)} wrong`)
}


// --- A cut out of the middle -------------------------------------------------
{
  const doc = new PagedDoc(store)

  doc.do(edit.deleteOp(200000, 100000), 'delete')

  const got  = await exported(doc)
  const want = truth.channels.map(ch =>
    Float32Array.from([...ch.slice(0, 200000), ...ch.slice(300000)]))

  check('a cut exports what is left, joined',
    got.channels[0].length == N - 100000 && !same(got.channels, want),
    `${same(got.channels, want)} of ${want[0].length} wrong`)
}


// --- Reverse, gain and silence -----------------------------------------------
// The three that carry something on the piece rather than in the samples: a
// direction, a number, and nothing at all
{
  const doc = new PagedDoc(store)

  doc.do(edit.reverseOp(doc, 0, 50000), 'reverse')
  doc.do(edit.gainOp(doc, 50000, 50000, -6), 'gain')
  doc.do(edit.silenceOp(doc, 100000, 20000), 'silence')

  const g    = Math.pow(10, -6 / 20)
  const got  = await exported(doc, 0, 130000)
  const want = truth.channels.map(ch => {
    const out = ch.slice(0, 130000)

    out.set(ch.slice(0, 50000).reverse(), 0)
    for (let i = 50000; i < 100000; i++) out[i] = ch[i] * g
    out.fill(0, 100000, 120000)

    return out
  })

  check('reverse, gain and silence all export as described',
    !same(got.channels, want),
    `${same(got.channels, want)} of ${130000 * 2} wrong`)
}


// --- A reverse over more than one decode chunk -------------------------------
// A decoder cannot run backwards, so a long reversed stretch is decoded
// forwards in pieces from the far end and each piece turned round.  The seam
// between those pieces is where it goes wrong.
{
  const doc = new PagedDoc(store)

  doc.do(edit.reverseOp(doc, 0, N), 'reverse')

  const got  = await exported(doc)
  const want = truth.channels.map(ch => ch.slice().reverse())

  check('a reverse longer than one decode chunk holds together',
    got.channels[0].length == N && !same(got.channels, want),
    `${same(got.channels, want)} of ${N * 2} wrong`)
}


// --- A long session, then exported -------------------------------------------
// Every edit tracked against a plain buffer, and the whole thing exported at
// the end.  This is the one that catches a mapping that is only wrong after
// the list has been cut up a few dozen times.
{
  const doc = new PagedDoc(store)
  let want  = truth.channels.map(ch => ch.slice())
  let seed  = 987654

  const rnd = n => Math.floor(
    (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 * n)

  const splice = (a, at, del, ins) => {
    const out = new Float32Array(a.length - del + ins.length)

    out.set(a.subarray(0, at))
    out.set(ins, at)
    out.set(a.subarray(at + del), at + ins.length)

    return out
  }

  for (let step = 0; step < 24; step++) {
    const at = rnd(doc.length - 20000)
    const n  = 1 + rnd(20000)

    switch (step % 4) {
    case 0:
      doc.do(edit.deleteOp(at, n), 'delete')
      want = want.map(ch => splice(ch, at, n, new Float32Array(0)))
      break

    case 1:
      doc.do(edit.reverseOp(doc, at, n), 'reverse')
      want = want.map(ch => {
        const out = ch.slice()
        out.set(ch.slice(at, at + n).reverse(), at)

        return out
      })
      break

    case 2: {
      const held = edit.copyPieces(doc, at, n)
      const to   = rnd(doc.length)

      doc.do(edit.pasteOp(to, held), 'paste')
      want = want.map(ch => splice(ch, to, 0, ch.slice(at, at + n)))
      break
    }

    default:
      doc.do(edit.silenceOp(doc, at, n), 'silence')
      want = want.map(ch => {
        const out = ch.slice()
        out.fill(0, at, at + n)

        return out
      })
      break
    }
  }

  const got = await exported(doc)

  check('24 edits export as the pieces describe them',
    got.channels[0].length == want[0].length && !same(got.channels, want),
    `${same(got.channels, want)} of ${want[0].length * 2} wrong, ` +
    `${doc.pieces.length} pieces`)
}


// --- The containers, written as they go --------------------------------------
// No encoder here -- that is WebCodecs -- but the muxers can be fed packets
// and the result read back by the demuxers the importer uses.  Closing that
// loop is what says a streamed mp4 is an mp4: the sample table is written
// AFTER the audio and the mdat's own size is patched in at the end, so an
// off-by-one in either is a file nothing can open.
{
  const {mp4Stream, makeASC} = await import('../src/engine/mp4.js')
  const {webmStream}         = await import('../src/engine/webm.js')
  const {demux}              = await import('../src/engine/demux.js')

  const RATE  = 48000
  const COUNT = 700          // enough to need more than one webm cluster
  const packets = Array.from({length: COUNT}, (_, i) => ({
    // Sizes that vary, so a sample table that is off shows up as a packet of
    // the wrong length rather than as luck
    data: Uint8Array.from({length: 40 + (i % 37)}, (_, k) => (i + k) & 255),
    duration: 1024,
  }))

  for (const [name, make, desc] of [
    ['mp4', (sink) => mp4Stream(sink, RATE, 2, 'aac'), makeASC(RATE, 2)],
    ['webm', (sink) => webmStream(sink, RATE, 2), null],
  ]) {
    const sink = blobSink()
    const out  = make(sink)

    await sink.open()
    await out.start()
    for (const p of packets) await out.packet(p, desc)
    await out.finish()
    await sink.close()

    const got = await demux(sink.blob)
    const back = []

    for await (const p of got.packets()) back.push(p.data)

    check(`a streamed ${name} reads back`,
      got.channels == 2 && got.rate == RATE,
      `${got.kind}, ${got.rate}Hz ${got.channels}ch ${got.config.codec}`)

    check(`...with every packet, in order and whole`,
      back.length == COUNT &&
      back.every((d, i) => d.length == packets[i].data.length &&
        d[0] == packets[i].data[0] &&
        d[d.length - 1] == packets[i].data[packets[i].data.length - 1]),
      `${back.length} of ${COUNT}`)

    // The audio, plus a container and not a second copy of it
    const audio = packets.reduce((n, p) => n + p.data.length, 0)

    check('...with the container costing what a container costs',
      audio < sink.size && sink.size < audio * 1.3,
      `${(sink.size / 1024).toFixed(1)}KB for ${(audio / 1024).toFixed(1)}KB`)
  }

  // ...and into the library, which cannot seek: the mdat's size is patched
  // into the chunk that holds it, put again (see sink.mediaSink)
  const chunks = new Map()
  registry.store = () => ({
    remove: async () => {}, create: async () => {}, update: async () => {},
    append: async (kind, path, seq, blob) => chunks.set(seq, blob),
  })

  const sink = mediaSink('recording', 'take')
  const out  = mp4Stream(sink, RATE, 2, 'aac')

  await sink.open()
  await out.start()
  for (const p of packets) await out.packet(p, makeASC(RATE, 2))
  await out.finish()
  await sink.close()

  const file = new Blob([...chunks.keys()].sort((a, b) => a - b)
    .map(s => chunks.get(s)))
  const got  = await demux(file)
  let n = 0
  for await (const p of got.packets()) n++

  check('a streamed mp4 written into the library reads back whole',
    n == COUNT, `${n} of ${COUNT}`)
}


// --- Off the pages ----------------------------------------------------------
check('every export off the pages is the same samples as one decoded again',
  store.bits == 32 && pageRuns && !pageDiffs,
  `${pageDiffs} differ over ${pageRuns} exports, ${store.bits}-bit cache`)


done('export')
