// A clip held in pages on disk rather than in memory.
//
// The property everything rests on: what the paged source draws is what the
// samples actually did.  A view that understates a peak is a view you cannot
// find a click with, and there are three ways to understate one here -- a
// bucket seeded at zero instead of at its first sample, a column that straddles
// two tiles and only reads one of them, and int16 pages scaled to a full scale
// the audio went past.  All three are checked against a brute force pass over
// the float samples the store was built from.
//
//   node test/pages.js       (regenerate test/.work first: test/build.sh)
import PageStore, {coarseBy} from './.work/engine/PageStore.js'
import {encodePage, decodePage} from './.work/algo/wavePage.js'
import {PeakBuilder, decimate, BUCKET} from './.work/algo/peaks.js'
import {PagedSource, ChannelSource} from '../src/ui/waveSource.js'
import PagedDoc from './.work/engine/PagedDoc.js'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(54)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// --- A store in memory ------------------------------------------------------
// The backend is injected precisely so this can be a Map (see PageStore)
function memBackend() {
  const data = new Map()
  let meta   = null

  return {
    data,
    meta:    async () => meta,
    setMeta: async m => {meta = m},
    get:     async seq => data.get(seq) ?? null,
    put:     async (seq, buf) => {data.set(seq, buf)},
    clear:   async () => {data.clear(); meta = null},
  }
}


// Everything the real import does, minus the decoder (see WaveCache.build).
//
// Cut small on purpose: at the shipped sizes a page is 65536 samples and a
// peak chunk covers five minutes, so a clip short enough to build here would
// be one page and one chunk and every boundary would go unchecked.  The store
// carries its own layout precisely so this can be done (see PageStore.meta).
const PAGE  = 4096
const CHUNK = 8               // buckets per peak chunk: 2048 samples
const MAX   = 24              // ...and how many coarse buckets are kept

async function build(chans, rate) {
  const length  = chans[0].length
  const backend = memBackend()
  const buckets = Math.ceil(length / BUCKET)
  const store   = new PageStore(backend, {rate, channels: chans.length, length,
    bucket: BUCKET, page: PAGE, chunk: CHUNK})
  const peaks   = new PeakBuilder(chans.length, buckets)

  for (let i = 0; i * PAGE < length; i++) {
    const len = Math.min(PAGE, length - i * PAGE)

    await store.putPage(i, chans, len, i * PAGE)
    peaks.push(chans, len, i * PAGE)
  }

  const level = peaks.finish()

  for (let i = 0; i * CHUNK < buckets; i++)
    await store.putPeaks(i, level, i * CHUNK,
      Math.min(CHUNK, buckets - i * CHUNK))

  const coarse = decimate(level, coarseBy(buckets, MAX))

  await store.putCoarse(coarse)
  await store.finish({coarseSpp: coarse.spp, pages: store.pages})

  return {store, level}
}


// --- The audio --------------------------------------------------------------
// Longer than a page, so pages, chunks and coarse buckets all get used, with
// structure at every scale.  The spikes are the point: each one is a single
// sample, and each sits somewhere a naive implementation loses it.
const RATE = 48000
const N    = PAGE * 5 + 1234

const left  = new Float32Array(N)
const right = new Float32Array(N)

for (let i = 0; i < N; i++) {
  left[i]  = Math.sin(i * 1e-4) * 0.4 + Math.sin(i * 3e-3) * 0.1
  right[i] = -left[i] * 0.5
}

// One inside a page, one on the last sample of a page, one on the first of the
// next, and one past full scale -- which plain int16 would clip
const SPIKES = [[PAGE * 2 + 500, -0.95], [PAGE - 1, 0.87], [PAGE, -0.83],
  [PAGE * 3 + 77, 1.6]]

for (const [at, v] of SPIKES) {left[at] = v; right[at] = -v * 0.5}

// ...and a stretch sitting well off zero, which is where a bucket seeded at
// zero instead of at its first sample draws a block twice its real height
for (let i = PAGE * 4; i < PAGE * 4 + 5000; i++) {
  left[i]  = 0.5 + Math.sin(i * 0.01) * 0.02
  right[i] = 0.5
}

const {store} = await build([left, right], RATE)
const mem     = new ChannelSource([left, right], RATE)

check('a store knows what was built into it',
  store.length == N && store.channels == 2 && store.rate == RATE &&
  store.pages == 6, `${store.pages} pages of ${store.length}`)


// --- Pages ------------------------------------------------------------------
const page = await store.page(2)

check('a page reads back the samples it was given',
  page[0].length == PAGE && page.length == 2)

// int16 with the page's own scale: within half a step of its own peak
let worst = 0
for (let i = 0; i < PAGE; i++)
  worst = Math.max(worst, Math.abs(page[0][i] - left[PAGE * 2 + i]))

check('...to within a step of the page scale', worst < 1e-4, worst.toExponential(2))

// The one past full scale is the one plain int16 would have flattened
const hot = await store.page(3)
check('...and a sample past full scale is not clipped',
  Math.abs(hot[0][77] - 1.6) < 1e-3, hot[0][77].toFixed(4))


// --- What the view draws ----------------------------------------------------
const doc = new PagedDoc(store)
const src = await PagedSource.open(doc, {onReady: () => {}})

check('a paged source knows the clip', src.length == N && src.channels == 2 &&
  src.rate == RATE)

const brute = (data, from, to) => {
  let min = 1, max = -1
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(to, data.length); i++) {
    if (data[i] < min) min = data[i]
    if (max < data[i]) max = data[i]
  }
  return max < min ? [0, 0] : [min, max]
}


// Everything is read on demand, so a draw is asked for twice: once to start
// the reads and once with them in hand.  A real view redraws on `onReady`.
async function settle(fn) {
  for (let i = 0; i < 8; i++) {
    fn()
    await new Promise(r => setTimeout(r, 0))
  }
}

const COLS = 600
const out  = new Float32Array(COLS * 2)

// From the whole clip down past one sample a pixel: every tier, and the
// boundaries between them
const spans = [
  [0, N],                                   // coarse
  [0, N / 2],
  [PAGE * 3, PAGE * 3 + BUCKET * COLS * 4], // level-zero chunks
  [PAGE - 3000, PAGE + 3000],               // ...over a page boundary
  [PAGE * 2 + 400, PAGE * 2 + 700],         // pages, over the spike
  [PAGE - 300, PAGE + 300],                 // ...straddling two of them
  [PAGE * 4, PAGE * 4 + 4000],              // the stretch that sits off zero
]

// The in-memory source over the same window is the oracle for how wide the
// envelope is allowed to be: both pick a pyramid level coarser than the
// column, and a column an eighth of a bucket wide legitimately draws the whole
// bucket.  What is NOT allowed is drawing less than the samples did.
const ref = new Float32Array(COLS * 2)

for (const [from, to] of spans) {
  await settle(() => src.peaks(0, from, to, COLS, out))
  mem.peaks(0, from, to, COLS, ref)

  const spp = (to - from) / COLS
  let bad   = 0
  let off   = 0

  for (let x = 0; x < COLS; x++) {
    const [min, max] = brute(left, from + x * spp, from + (x + 1) * spp)

    // The envelope may only ever be wider than the samples, never narrower:
    // a peak drawn short is a peak that is not there to click on
    if (out[x * 2] > min + 2e-3 || out[x * 2 + 1] < max - 2e-3) bad++
    if (Math.abs(out[x * 2] - ref[x * 2]) > 2e-3 ||
        Math.abs(out[x * 2 + 1] - ref[x * 2 + 1]) > 2e-3) off++
  }

  check(`peaks cover the samples at ${spp.toFixed(1)} spp`, !bad,
    `${bad} of ${COLS} short`)
  check('...and are the ones the in-memory source draws', !off,
    `${off} of ${COLS} differ`)
}


// The one that catches a bucket seeded at zero: audio sitting at +0.5 must not
// draw down to silence
await settle(() => src.peaks(0, PAGE * 4, PAGE * 4 + 4000, COLS, out))
let toZero = 0
for (let x = 0; x < COLS; x++) if (out[x * 2] < 0.4) toZero++

check('an envelope over audio off zero does not reach to it', !toZero,
  `${toZero} columns reach below 0.4`)


// The coarse level is what the whole-clip view draws, and it is bounded
const coarse = await store.coarseLevel()
check('the coarse level covers the whole clip',
  Math.ceil(N / coarse.spp) == coarse.mins[0].length,
  `${coarse.mins[0].length} buckets at ${coarse.spp} spp`)


// --- Against the source that has every sample -------------------------------
// Two implementations of the same envelope, and they have to agree
const a = new Float32Array(COLS * 2)
const b = new Float32Array(COLS * 2)

for (const [from, to] of [[0, N], [PAGE * 2, PAGE * 2 + 8000]]) {
  await settle(() => src.peaks(1, from, to, COLS, a))
  mem.peaks(1, from, to, COLS, b)

  let far = 0
  for (let x = 0; x < COLS * 2; x++)
    if (Math.abs(a[x] - b[x]) > 0.05) far++

  check(`paged and in-memory agree over ${((to - from) / N * 100).toFixed(0)}%` +
    ' of the clip', far < COLS * 0.04, `${far} of ${COLS * 2} differ`)
}


// --- Windows ----------------------------------------------------------------
// Zoomed past one sample a pixel the view wants the samples themselves, in the
// clip's own numbering -- which is not the pages' once anything has been edited
await settle(() => src.window(0, PAGE * 2 + 100, PAGE * 2 + 200))
const win = src.window(0, PAGE * 2 + 100, PAGE * 2 + 200)

check('a window hands back the samples it covers',
  win && win.at == PAGE * 2 + 100 && 100 <= win.data.length &&
  Math.abs(win.data[0] - left[PAGE * 2 + 100]) < 1e-3 &&
  Math.abs(win.data[50] - left[PAGE * 2 + 150]) < 1e-3,
  win ? `at ${win.at}, ${win.data.length} samples` : 'none')

// It is built rather than pointed at, so a page boundary is nothing to it
await settle(() => src.window(0, PAGE - 50, PAGE + 50))
const over = src.window(0, PAGE - 50, PAGE + 50)

check('...across a page boundary too',
  over && Math.abs(over.data[50] - left[PAGE]) < 1e-3 &&
  Math.abs(over.data[49] - left[PAGE - 1]) < 1e-3,
  over ? `at ${over.at}` : 'none')


// --- What an edit does to the drawing ----------------------------------------
// The view draws the clip as EDITED.  Nothing on disk moves, so this is the
// mapping and only the mapping -- and a cut that drew the wrong stretch would
// still look like a waveform.
{
  const edit = await import('./.work/algo/pieceEdit.js')
  const cut  = new Float32Array(COLS * 2)
  const want = new Float32Array(COLS * 2)

  doc.do(edit.deleteOp(0, PAGE * 2), 'delete')

  check('a cut changes what the clip is', src.length == N - PAGE * 2,
    `${src.length} of ${N}`)

  // What is left is the tail, so drawing the cut clip has to match drawing
  // that stretch of the original
  await settle(() => src.peaks(0, 0, src.length, COLS, cut))
  mem.peaks(0, PAGE * 2, N, COLS, want)

  let off = 0
  for (let x = 0; x < COLS * 2; x++)
    if (Math.abs(cut[x] - want[x]) > 2e-3) off++

  check('...and the view draws what is left of it', !off,
    `${off} of ${COLS * 2} differ`)

  doc.do(edit.invertOp(doc, 0, doc.length), 'invert')
  await settle(() => src.peaks(0, 0, src.length, COLS, cut))

  let bad = 0
  for (let x = 0; x < COLS; x++)
    if (Math.abs(cut[x * 2] + want[x * 2 + 1]) > 2e-3 ||
        Math.abs(cut[x * 2 + 1] + want[x * 2]) > 2e-3) bad++

  check('...and a flip turns the envelope over', !bad,
    `${bad} of ${COLS} differ`)

  doc.undo()
  doc.undo()

  await settle(() => src.peaks(0, 0, src.length, COLS, cut))
  mem.peaks(0, 0, N, COLS, want)

  let back = 0
  for (let x = 0; x < COLS * 2; x++)
    if (Math.abs(cut[x] - want[x]) > 2e-3) back++

  check('...and undoing draws the whole clip again',
    !back && src.length == N, `${back} of ${COLS * 2} differ`)
}


// --- The envelope built without knowing how long the clip is ----------------
// The coarse level is what a whole-clip view draws, and an import cannot know
// how many buckets it will come to: it halves itself whenever it grows past
// what it is allowed to hold.  So it has to stay correct across a halving,
// which is the one thing in the sink that can quietly lose a peak.
{
  const {PeakSink} = await import('./.work/algo/peaks.js')

  for (const max of [16, 40, 1000]) {
    const sink   = new PeakSink(1, {bucket: BUCKET, chunk: 8, max})
    const chunks = []
    const sink2  = new PeakSink(1, {bucket: BUCKET, chunk: 8, max,
      onChunk: (i, level, n) => chunks.push({i, n})})

    // Fed in ragged blocks, the way a decoder hands audio over
    for (let at = 0; at < N;) {
      const n = Math.min(1 + (at * 7919) % 5000, N - at)

      sink.push([left], n, at)
      sink2.push([left], n, at)
      at += n
    }

    const coarse = sink.finish()
    sink2.finish()

    check(`a coarse level of at most ${max} stays inside it`,
      coarse.mins[0].length <= max,
      `${coarse.mins[0].length} buckets at ${coarse.spp} spp`)

    check('...and still covers the whole clip',
      N <= coarse.mins[0].length * coarse.spp &&
      (coarse.mins[0].length - 1) * coarse.spp < N,
      `${coarse.mins[0].length} x ${coarse.spp} vs ${N}`)

    check('...and every chunk was handed over',
      chunks.length == Math.ceil(Math.ceil(N / BUCKET) / 8),
      `${chunks.length} chunks`)

    // No bucket of it may be narrower than the samples it stands for
    let shortOf = 0

    for (let b = 0; b < coarse.mins[0].length; b++) {
      const [min, max2] = brute(left, b * coarse.spp, (b + 1) * coarse.spp)

      if (coarse.mins[0][b] > min + 1e-6 ||
          coarse.maxs[0][b] < max2 - 1e-6) shortOf++
    }

    check('...with no bucket narrower than its samples', !shortOf,
      `${shortOf} of ${coarse.mins[0].length} short`)
  }
}


console.log(failed ? `\npages: ${failed} FAILED` : '\npages ok')
process.exit(failed ? 1 : 0)
