// The import: a file on disk turned into pages, an envelope and an index.
//
// A wav needs no decoder, so the whole pipeline runs here and every part of it
// can be held against the samples it was built from.  What is checked is what
// would be silently wrong otherwise:
//
//  - the pages hold the clip, in order, at the right length
//  - the envelope covers what the samples did, at every zoom
//  - an index entry really is somewhere the source can be picked up: decoding
//    a region from one gives back the samples at that position and not the
//    ones a few thousand either side.  That last one is what an export of a
//    trimmed region rests on, and being out by a block is silent corruption.
//
//   test/media.sh && node test/cache.js
import {readFileSync, existsSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {writeCache} from '../src/engine/WaveCache.js'
import {readBase}   from '../src/engine/waveStream.js'
import openSource from '../src/engine/audioSource.js'
import PageStore  from '../src/engine/PageStore.js'
import PagedDoc   from '../src/engine/PagedDoc.js'
import {PagedSource, ChannelSource} from '../src/ui/waveSource.js'
import WaveFile   from '../src/algo/WaveFile.js'

const here  = dirname(fileURLToPath(import.meta.url))
const media = join(here, '.media')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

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


for (const file of ['t.wav', 't24.wav', 't32f.wav']) {
  const bytes = readFileSync(join(media, file))
  const blob  = new Blob([bytes])
  const back  = memBackend()

  // What the file really holds, decoded the plain way
  const truth = WaveFile.parse(bytes)

  let last = 0
  const store = await writeCache(back, await openSource(blob),
    {onProgress: p => {last = p}})

  check(`${file}: imported`, store.length == truth.channels[0].length &&
    store.channels == truth.channels.length && store.rate == truth.rate,
    `${store.length} samples, ${store.channels}ch @${store.rate}`)

  check(`${file}: it got to the end`, 0.99 < last, last.toFixed(3))

  // --- The pages --------------------------------------------------------
  let worst = 0

  for (let i = 0; i < store.pages; i++) {
    const page = await store.page(i)
    const at   = store.pageAt(i)

    for (let c = 0; c < store.channels; c++)
      for (let k = 0; k < store.pageLen(i); k++)
        worst = Math.max(worst,
          Math.abs(page[c][k] - truth.channels[c][at + k]))
  }

  // int16 with the page's own scale, so within a step of that page's peak
  check(`${file}: the pages are the clip`, worst < 2e-4, worst.toExponential(2))

  // --- The envelope -----------------------------------------------------
  const src = await PagedSource.open(new PagedDoc(store), {onReady: () => {}})
  const mem = new ChannelSource(truth.channels, truth.rate)
  const N   = store.length
  const COLS = 400
  const a = new Float32Array(COLS * 2)
  const b = new Float32Array(COLS * 2)
  let short = 0

  for (const [from, to] of [[0, N], [0, N / 4], [N / 2, N / 2 + 40000]]) {
    for (let i = 0; i < 8; i++) {
      src.peaks(0, from, to, COLS, a)
      await new Promise(r => setTimeout(r, 0))
    }

    mem.peaks(0, from, to, COLS, b)

    for (let x = 0; x < COLS; x++)
      if (a[x * 2] > b[x * 2] + 3e-3 || a[x * 2 + 1] < b[x * 2 + 1] - 3e-3)
        short++
  }

  check(`${file}: the envelope covers the samples`, !short,
    `${short} columns short`)

  // --- The index --------------------------------------------------------
  const index = store.meta.index ?? []

  check(`${file}: it wrote somewhere to start again`, 0 < index.length,
    `${index.length} entries`)

  // Decoded again from the source for a region in the middle, which is what
  // an export of a trimmed selection does
  for (const [from, to] of [[0, 20000], [N - 30000, N],
      [Math.floor(N / 3), Math.floor(N / 3) + 50000]]) {
    const got = await readBase(await openSource(blob), store, from, to - from)
    let bad   = 0

    for (let c = 0; c < store.channels; c++)
      for (let i = 0; i < got[c].length; i++)
        if (Math.abs(got[c][i] - truth.channels[c][from + i]) > 1e-6) bad++

    check(`${file}: decoding [${from}, ${to}) is that region`,
      !bad && got[0].length == to - from,
      `${bad} of ${got[0].length} wrong`)
  }
}


// A store reopens from its meta alone, which is what makes the second open of
// a twelve hour clip immediate
{
  const back  = memBackend()
  const blob  = new Blob([readFileSync(join(media, 't.wav'))])

  await writeCache(back, await openSource(blob))

  const again = await PageStore.open(back)

  check('a finished cache reopens', !!again && 0 < again.length,
    `${again?.length} samples`)

  check('...and an unfinished one does not', !await PageStore.open({
    ...back, meta: async () => ({...await back.meta(), done: false})}))
}


console.log(failed ? `\ncache: ${failed} FAILED` : '\ncache ok')
process.exit(failed ? 1 : 0)
