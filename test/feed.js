// Playing a clip that is on disk: a worker filling a ring, and the worklet
// popping blocks out of it (see WaveFeed, WavePreview).
//
// Both real classes, over a real ring.  What is checked is the thing that is
// hard to get right -- that a seek cannot be heard as the audio it interrupted.
// The ring is a second deep, so at the moment the playhead is moved there is
// already a second of the old position sitting in it, and playing any of that
// is a stutter you cannot fix downstream.  Each block carries the run that
// made it precisely so the worklet can drop it.
//
//   node test/feed.js        (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './harness.js'
import {join} from 'path'

// Before WavePreview: it extends AudioWorkletProcessor, which the shim is what
// puts in place (see workletShim.js)
const {worklet} = await import(join(WORK, 'engine/workletShim.js'))

await installGlobals()

const {default: PageStore}  = await import(join(WORK, 'engine/PageStore.js'))
const {default: WaveFeed}   = await import(join(WORK, 'engine/WaveFeed.js'))
const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))
const {RING, BLOCK}         = await import(join(WORK, 'engine/waveBlock.js'))
const {PeakBuilder, BUCKET} = await import(join(WORK, 'algo/peaks.js'))

await import(join(WORK, 'engine/WavePreview.js'))

const WavePreview = worklet.klass

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(54)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// --- A clip on "disk" -------------------------------------------------------
const RATE = 48000
const PAGE = 4096
const N    = PAGE * 12

// Every sample says where it is, so a block played out of turn is obvious:
// the value IS the sample number, scaled to fit
const left  = Float32Array.from({length: N}, (_, i) => i / N)
const right = Float32Array.from({length: N}, (_, i) => -i / N)
const where = v => Math.round(Math.abs(v) * N)

const data  = new Map()
const store = new PageStore({
  meta:    async () => null,
  setMeta: async () => {},
  get:     async seq => data.get(seq) ?? null,
  put:     async (seq, buf) => {data.set(seq, buf)},
}, {rate: RATE, channels: 2, length: N, bucket: BUCKET, page: PAGE})

for (let i = 0; i * PAGE < N; i++)
  await store.putPage(i, [left, right], Math.min(PAGE, N - i * PAGE), i * PAGE)


// --- The two ends of the ring -----------------------------------------------
const ring = new RingBuffer(RingBuffer.allocate(RING, Float32Array),
  Float32Array)
const feed = new WaveFeed(store, ring)
const node = new WavePreview({processorOptions: {}})

node.port.onmessage({data: {ring: {buffer: ring.buf.buffer, channels: 2}}})
node.port.onmessage({data: {playing: true}})

const QUANTUM = 128
const out = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)]

// One quantum of the audio thread
const pull = () => {
  node.process([], [out])
  return out
}

// Enough quanta to hear `frames` samples, collected
async function play(frames) {
  const got = [[], []]

  for (let i = 0; i < frames; i += QUANTUM) {
    await feed.fill()
    pull()
    for (let c = 0; c < 2; c++) got[c].push(...out[c])
  }

  return got
}


// --- Straight through -------------------------------------------------------
feed.seek(0, 1)
node.port.onmessage({data: {run: 1}})
await feed.fill()

check('the feed fills the ring', 0 < ring.fill(), `${ring.fill()} words`)

// The transport opens over 48 samples, so the first few are under a fade --
// read past it
const first = await play(4096)
let bad = 0
for (let i = 128; i < 4096; i++) if (where(first[0][i]) != i) bad++

check('what comes out is the clip, in order', !bad,
  `${bad} of ${4096 - 128} samples out of place`)

check('...and both channels are its own', first[1][2000] < 0 &&
  Math.abs(first[1][2000] + first[0][2000]) < 1e-3)


// --- A seek cannot be heard --------------------------------------------------
// The ring is full of audio from around sample 4096.  Moving the playhead to
// the far end of the clip must produce audio from there on the very next
// block, not after the ring has drained.
const TO = PAGE * 9

feed.seek(TO, 2)
node.port.onmessage({data: {run: 2}})
await feed.fill()

const after = await play(8192)
let stale = 0
let heard = 0

for (let i = 0; i < 8192; i++) {
  const at = where(after[0][i])
  if (!after[0][i]) continue                     // a gap, not a stutter

  heard++
  if (at < TO) stale++
}

check('a seek plays from where it went, at once', !stale,
  `${stale} of ${heard} samples from before the seek`)
check('...and there is audio to play there', 4096 < heard, `${heard} samples`)


// --- The end ----------------------------------------------------------------
feed.loop = false
feed.seek(N - 3000, 3)
node.port.onmessage({data: {run: 3}})

let ended = false
worklet.posted.length = 0

for (let i = 0; i < 200; i++) {
  await feed.fill()
  pull()
  if (worklet.posted.some(m => m.ended)) {ended = true; break}
}

check('running off the end stops the transport', ended)


// --- Playing an edited clip --------------------------------------------------
// The transport plays the clip as EDITED, and nothing on disk moved: what
// comes out has to be the audio the piece list describes, in its order.  Every
// sample says where it came from, so a mapping that is out shows up as a
// number in the wrong place rather than as a glitch to listen for.
{
  const edit = await import(join(WORK, 'algo/pieceEdit.js'))
  const {default: PieceList} = await import(join(WORK, 'algo/PieceList.js'))

  const list = PieceList.over('base', N)
  list.do(edit.deleteOp(0, PAGE * 4), 'delete')          // drop the first four
  list.do(edit.reverseOp(list, 0, PAGE), 'reverse')      // ...and turn one over

  feed.loop  = false
  feed.ended = false
  feed.region(0, list.length)
  feed.edited(list.pieces.map(p => ({...p})), 0, 5)
  node.port.onmessage({data: {run: 5, playing: true}})

  const got = await play(PAGE * 2)
  let wrong = 0
  let heard = 0

  for (let i = 256; i < PAGE * 2; i++) {
    if (!got[0][i]) continue

    // The first page is the original's page 4, backwards; after that it runs
    // forwards from page 5
    const want = i < PAGE ? PAGE * 5 - 1 - i : PAGE * 4 + i

    heard++
    if (where(got[0][i]) != want) wrong++
  }

  check('an edited clip plays as the pieces describe it', !wrong,
    `${wrong} of ${heard} samples out of place`)
  check('...and there was audio to check', PAGE < heard, `${heard} samples`)

  // ...and back to the whole clip for what follows
  feed.edited(PieceList.over('base', N).pieces, 0, 6)
}


// --- Looping ----------------------------------------------------------------
feed.loop  = true
feed.ended = false
feed.region(PAGE, PAGE + 5000)
feed.seek(PAGE + 4000, 7)
node.port.onmessage({data: {run: 7, playing: true}})

const round = await play(20000)
let outside = 0
let wrapped = false
let last    = -1

for (let i = 256; i < 20000; i++) {
  if (!round[0][i]) continue

  const at = where(round[0][i])
  if (at < PAGE - 2 || PAGE + 5002 < at) outside++
  if (0 <= last && at < last - 100) wrapped = true

  last = at
}

check('a loop stays inside its region', !outside,
  `${outside} samples outside [${PAGE}, ${PAGE + 5000})`)
check('...and goes round rather than stopping', wrapped)


console.log(failed ? `\nfeed: ${failed} FAILED` : '\nfeed ok')
process.exit(failed ? 1 : 0)
