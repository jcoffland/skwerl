// The Sampler's audio window: what it costs, what it can read, and that a
// sample small enough to hold reads exactly as the old flat power-of-two buffer
// read it.
//
// Three things are checked, in order of how much they matter:
//
//  - a held window is sample-exact against FastResample over a flat buffer,
//    which is what the component used to be.  The reader was rewritten to work
//    page by page, and if it interpolates even slightly differently then every
//    sample in every project sounds different.
//  - a paged window never reads a page it does not have, and says so when it
//    cannot: `misses` is the oracle every later stage is measured with.
//  - the memory is the sample's own.  A one second sample used to cost 32MiB.
//
//   test/build.sh && node test/sampler.js
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './driver.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const RATE  = 48000
const BLOCK = 128

const {default: SampleWindow} = await import(join(WORK, 'algo/SampleWindow.js'))
const {default: FastResample} = await import(join(WORK, 'algo/FastResample.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(54)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const mib = b => (b / (1 << 20)).toFixed(2) + ' MiB'


// A sample with no symmetry, so a tap read one place out is visible
const tone = (n, f = 0.013) => Float32Array.from({length: n},
  (_, i) => Math.sin(2 * Math.PI * f * i) * (0.3 + 0.7 * i / n))


// --- A held sample reads exactly as a flat buffer did ------------------------
{
  const N    = 4801                 // not a power of two, not a page multiple
  const l    = tone(N)
  const r    = tone(N, 0.0071)
  const win  = SampleWindow.hold(2, N)

  win.write([l, r], N)

  // What the component held before: the sample in a 1<<22 buffer, read with the
  // masking interpolator
  const SIZE = 1 << 22
  const flat = [new Float32Array(SIZE), new Float32Array(SIZE)]
  const old  = new FastResample(SIZE)

  flat[0].set(l)
  flat[1].set(r)

  let worst = 0
  let at    = 0

  // Every fractional position across the sample, both channels
  for (let i = 0; i < N; i++)
    for (const f of [0, 0.25, 1 / 3, 0.5, 0.75, 0.999]) {
      const pos = i + f

      for (let ch = 0; ch < 2; ch++) {
        const a = old.lagrange4(flat[ch], pos)
        const b = win.sample(ch, pos)
        const d = Math.abs(a - b)

        if (worst < d) {worst = d; at = pos}
      }
    }

  check('held window is bit-identical to the flat reader', !worst,
    worst ? `worst ${worst.toExponential(2)} at ${at}` : '')
  check('held window costs the sample, not a maximum',
    win.data.byteLength == 8 * N,
    `${mib(win.data.byteLength)} vs ${mib(8 * SIZE)}`)
  check('held window never misses', !win.misses)
}


// --- A paged window: residency, and what it does without it ------------------
{
  const PAGE  = 64
  const SLOTS = 8
  const N     = PAGE * 40
  const src   = tone(N)
  const desc  = SampleWindow.allocate(2, {length: N, pageSamples: PAGE,
    slots: SLOTS})
  const win   = new SampleWindow(desc)

  win.length = N

  check('paged window is the budget, not the clip',
    win.data.byteLength == 8 * PAGE * SLOTS, mib(win.data.byteLength))

  // Nothing loaded: every read is a miss and reads as silence, and nothing
  // reads out of bounds
  check('an empty window reads silence', !win.sample(0, PAGE * 3 + 7))
  check('...and counts the miss', win.misses == 1)

  // A "worker" filling slots the way SampleServer does
  const fill = p => {
    const slot = win.slotOf(p)
    const at   = slot * win.slotSize

    win.meta[slot] = -1
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < PAGE; i++)
        win.data[at + c * PAGE + i] = src[p * PAGE + i]
    win.meta[slot] = p
  }

  for (let p = 0; p < SLOTS; p++) fill(p)

  win.meta[win.missAt] = 0

  // Reads inside the resident run, including across every page boundary
  let worst = 0
  for (let i = 1; i < PAGE * SLOTS - 2; i++) {
    const d = Math.abs(win.at(0, i) - src[i])
    if (worst < d) worst = d
  }

  check('a resident run reads back exactly', !worst && !win.misses,
    `misses ${win.misses}`)

  // The boundary case the fast path cannot take: taps either side of a page edge
  const edge = new FastResample(1 << 16)
  const flat = new Float32Array(1 << 16)
  flat.set(src.subarray(0, PAGE * SLOTS))

  worst = 0
  for (const i of [PAGE - 1, PAGE, PAGE + 1, 2 * PAGE, 3 * PAGE - 1])
    for (const f of [0.1, 0.5, 0.9]) {
      const d = Math.abs(win.sample(0, i + f) - edge.lagrange4(flat, i + f))
      if (worst < d) worst = d
    }

  check('taps across a page edge match the flat reader', worst < 1e-7,
    worst.toExponential(2))

  // The guarantee: a run of at most `slots` pages is resident together
  check('fits() is the pinning rule', win.fits(0, PAGE * SLOTS) &&
    !win.fits(0, PAGE * SLOTS + 1))

  const span = win.span(PAGE * 2)
  check('span() is the run that is here',
    span.from == 0 && span.to == PAGE * SLOTS, `${span.from}..${span.to}`)

  // want() asks per slot, and never for what is already there
  win.meta.fill(-1, win.slots, 2 * win.slots)
  win.want(PAGE * SLOTS, PAGE * (SLOTS + 3))

  const wants = []
  for (let s = 0; s < SLOTS; s++)
    if (0 <= win.meta[SLOTS + s]) wants.push(win.meta[SLOTS + s])

  check('want() names the pages, not the samples',
    wants.join() == [8, 9, 10].join(), wants.join())

  // ...and does not evict a page that has not been flushed yet
  win.meta.fill(-1, win.slots, 2 * win.slots)
  win.want(PAGE * SLOTS, PAGE * (SLOTS + 3), PAGE * 2)

  let evicts = 0
  for (let s = 0; s < SLOTS; s++)
    if (0 <= win.meta[SLOTS + s] && win.meta[s] * PAGE >= PAGE * 2) evicts++

  check('want() leaves unflushed pages alone', !evicts)
}


// --- The component, driven -------------------------------------------------
// A component holding a sample plays it back at unity: the identity case, and
// the one every project depends on
{
  const N = 8000
  const l = tone(N)
  const r = tone(N, 0.0071)
  const d = await driver('Sampler', {speed: 1, start: 0, end: 1, mode: 'repitch',
    play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {_samples: [l, r]}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  check('a loaded sample is the window', d.comp.win?.length == N,
    `${d.comp.win?.length}`)
  check('...held, and its own size', d.comp.win.held &&
    d.comp.win.data.byteLength == 8 * N, mib(d.comp.win.data.byteLength))

  // driver.js does not run a transport, and PlayHead's clock is the frame
  // counter -- left at zero the head restarts on every block
  const out = d.run(Math.ceil(N / BLOCK), () => 0, b => d.ctx.frame = b * BLOCK)
  let worst = 0

  // The head starts at 0 and advances a sample a sample: output i is sample i.
  // The last two are the interpolator's taps running off the end.
  for (let i = 1; i < N - 2; i++) {
    const dd = Math.abs(out[0][i] - l[i])
    if (worst < dd) worst = dd
  }

  check('plays the sample back at unity', worst < 1e-6, worst.toExponential(2))
  check('no misses playing a held sample', !d.comp.win.misses)
}


// --- `spread` pans the grains ----------------------------------------------
// A MONO sample through the granular mode: the two output channels can only
// differ if something panned a grain, so the separation IS the measurement.
// It used to be zero at every setting -- the pan was computed and never read.
{
  const N = 8000
  const m = tone(N)

  // ONE grain -- `density` 0 still leaves the minimum -- so there is no cloud
  // and no `1/sqrt(count)` normalization over it: what comes out IS that grain
  // at exactly the gain `spread` gave it.  The grain reads the same places at
  // either setting, nothing else here being random, so the two runs line up
  // sample for sample.
  const one = async spread => {
    const d = await driver('Sampler', {mode: 'granular', play: 'trigger',
      gate: 1, speed: 1, start: 0, end: 1, density: 0, grsize: 0.02, spread},
      {rate: RATE})

    d.comp.onEdit({data: {_samples: [m]}, state: {waveform: {_index: 1},
      position: {_index: 2}}})

    return d.run(60, () => 0, b => d.ctx.frame = b * BLOCK)
  }

  const flat = await one(0)
  const wide = await one(1)

  let mono = 0, drift = 0, over = 0, sep = 0, peak = 0

  for (let i = 0; i < flat[0].length; i++) {
    const was  = Math.abs(flat[0][i])
    const near = Math.max(Math.abs(wide[0][i]), Math.abs(wide[1][i]))
    const far  = Math.min(Math.abs(wide[0][i]), Math.abs(wide[1][i]))

    mono  = Math.max(mono,  Math.abs(flat[0][i] - flat[1][i]))
    drift = Math.max(drift, Math.abs(near - was))
    over  = Math.max(over,  far - was)
    sep   = Math.max(sep,   was - far)
    peak  = Math.max(peak,  was)
  }

  check('spread 0 leaves a mono sample mono', !mono, mono.toExponential(2))
  check('...and it is not silence', 0.01 < peak, peak.toFixed(4))

  // The law: the near channel keeps its level exactly and the far one falls
  // away, so panning takes level OFF a channel and never adds any
  check('spread 1 keeps the near channel', !drift, drift.toExponential(2))
  check('...and takes level off the far one', 0.01 < sep, sep.toFixed(4))
  check('...never adding any', over <= 0, over.toExponential(2))
}


// --- Recording -------------------------------------------------------------
// A take with nowhere to flush to still records into its own window, and the
// window is bounded by the flush lag rather than by the take
{
  const d = await driver('Sampler', {rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const blocks = 40
  const out = d.run(blocks, (ch, s, b) => (ch ? -1 : 1) * (b * BLOCK + s) / 8192)

  check('recording made a take window', !!d.comp.win && !d.comp.win.held)
  check('...as long as what was recorded',
    d.comp.win.length == blocks * BLOCK, `${d.comp.win.length}`)
  check('...and 4MB, whatever the take', d.comp.win.data.byteLength == 4 << 20,
    mib(d.comp.win.data.byteLength))

  // What was recorded is what was on the input
  let worst = 0
  for (let i = 0; i < blocks * BLOCK; i++) {
    const dd = Math.abs(d.comp.win.at(0, i) - i / 8192)
    if (worst < dd) worst = dd
  }

  check('the take holds the input', worst < 1e-6, worst.toExponential(2))
  check('the take is not flushed with nowhere to flush', !d.comp.flushed)
}


// --- `dub` records over what is held ---------------------------------------
// REC appends to the loaded sample; REC with DUB down starts at the TOP of it
// and adds.  What it adds is the component's own held audio: the take window is
// fresh and `claim` zeroes each page as the head crosses it, so reading the
// window back at the record head -- which is what it used to do -- was zero on
// every path, and DUB could never add to anything.
{
  const N = 4000
  const l = tone(N)
  const r = tone(N, 0.0071)
  const IN = 0.25
  const RUN = 8 * BLOCK

  const take = async dub => {
    const d = await driver('Sampler', {rec: 1, dub, speed: 1, start: 0, end: 1,
      mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

    d.comp.onEdit({data: {_samples: [l, r]}, state: {waveform: {_index: 1},
      position: {_index: 2}}})

    d.run(RUN / BLOCK, () => IN)
    return d.comp
  }

  const over = await take(1)
  const app  = await take(0)

  check('a dub starts the take at the top', over.recHead == RUN,
    `${over.recHead}`)
  check('...and an append after what is loaded', app.recHead == N + RUN,
    `${app.recHead}`)

  // The length is the sample's until the dub runs past it, and the DESC carries
  // it: that is what the other side primes the store from (samplePages.openTake)
  check('...leaving the length alone', over.win.length == N && app.win.length ==
    N + RUN, `${over.win.length} vs ${app.win.length}`)
  check('...and the desc says what is already on disk',
    over.win.desc.length == N && app.win.desc.length == N,
    `${over.win.desc.length} ${app.win.desc.length}`)

  let worst = 0, plain = 0
  for (let i = 0; i < RUN; i++) {
    worst = Math.max(worst, Math.abs(over.win.at(0, i) - (IN + l[i])),
      Math.abs(over.win.at(1, i) - (IN + r[i])))
    plain = Math.max(plain, Math.abs(app.win.at(0, N + i) - IN))
  }

  check('the dub is the input PLUS what was held', worst < 1e-6,
    worst.toExponential(2))
  check('...where an append is the input alone', plain < 1e-6,
    plain.toExponential(2))
}


// --- The envelope ----------------------------------------------------------
// A take has no buffer to rescan, so the envelope is accumulated with a
// doubling bucket.  What matters is that it always spans the buffer: the plot
// draws it across its whole width and the position markers are fractions of
// the same length.
{
  const N = 100000
  const l = tone(N)
  const d = await driver('Sampler', {}, {rate: RATE})
  const sent = []
  const cfg  = {data: {_samples: [l, l]},
    state: {waveform: {_index: 1}, position: {_index: 2}}}

  d.ctx.update = (idx, buf) => sent.push([idx, buf.byteLength])
  d.comp.onEdit(cfg)
  d.comp.update(cfg, d.ctx)

  const res  = d.comp.vizRes
  const used = d.comp.env.subarray(0, res).filter(v => v).length

  check('the envelope was sent', sent.length && sent[0][1] == res * 2 * 4,
    `${sent[0]?.[1]} bytes`)
  check('...and covers every column', 0.9 * res < used, `${used}/${res}`)

  // The peak is in it: a plot that flattens the loudest part is a peak you
  // cannot click on
  let top = 0
  for (let i = 0; i < res; i++) top = Math.max(top, Math.abs(d.comp.viz[i]))

  let real = 0
  for (let i = 0; i < N; i++) real = Math.max(real, Math.abs(l[i]))

  check('...and holds the true peak', Math.abs(top - real) < 0.02,
    `${top.toFixed(3)} vs ${real.toFixed(3)}`)

  // Doubling: a buffer sixteen times longer still comes out in 1024 columns
  const long = tone(res * 40)
  d.comp.envFill([long, long], long.length)

  check('a long buffer folds into the same columns',
    d.comp.envUsed <= res && res / 2 <= d.comp.envUsed,
    `${d.comp.envUsed} columns, bucket ${d.comp.envBucket}`)
}


// A flush that never happens used to end the take and, because `rec` was still
// high, start another one on the next block: eleven seconds gone, and the only
// clue two warnings, the second of them wrong.  Writing pauses instead.
{
  const d = await driver('Sampler', {rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const warns = [], takes = []
  d.ctx.warn = m => warns.push(m)
  d.ctx.take = (cid, msg) => takes.push(Object.keys(msg)[0])

  // Past the window's capacity with nowhere to flush to, so it cannot drain
  const blocks = 4200
  d.run(blocks, (ch, s, b) => Math.sin((b * BLOCK + s) / 50))

  const win = d.comp.win

  check('a stalled flush stops at the window, not at zero',
    d.comp.recHead == win.capacity, `${d.comp.recHead} of ${win.capacity}`)
  check('...with the take still open', d.comp.recording && d.comp.stalled)
  check('...announced once, not once per stall', takes.length == 1,
    takes.join(','))
  check('...and said so once', warns.length == 1, warns.join(' | '))

  let bad = 0
  for (let i = 0; i < win.length; i++)
    if (1e-6 < Math.abs(win.at(0, i) - Math.sin(i / 50))) bad++

  check('...and what it did record is still there', !bad && win.length == win.capacity,
    `${win.length} samples, ${bad} wrong`)

  // Letting go closes it, once
  d.set('rec', 0)
  d.run(4, () => 0)

  check('letting go closes the take', !d.comp.recording && !d.comp.ending)
  check('...exactly once', takes.join(',') == 'open,done', takes.join(','))
}


// The end marker is what finishes the store (see SampleFeed.drain), so a ring
// with no room for it at the moment `rec` falls has to be come back to -- it
// used to be dropped, and the take never finished.
{
  const {default: RingBuffer} = await import(join(WORK, 'engine/RingBuffer.js'))

  const d = await driver('Sampler', {rec: 1, dub: 0, speed: 1, start: 0, end: 1,
    mode: 'repitch', play: 'trigger', gate: 1}, {rate: RATE})

  d.comp.onEdit({data: {}, state: {waveform: {_index: 1},
    position: {_index: 2}}})

  const takes = []
  d.ctx.take = (cid, msg) => takes.push(Object.keys(msg)[0])

  d.run(2, () => 0.5)
  d.comp.setTake({ring: RingBuffer.allocate(1 << 15, Float32Array), run: 1,
    from: 0})
  d.run(20, (ch, s, b) => Math.sin((b * BLOCK + s) / 50))

  const take = d.comp.take
  const len  = take.block.length

  while (len <= take.ring.space()) take.ring.push(take.block, len)

  d.set('rec', 0)
  d.run(1, () => 0)

  check('a full ring does not end the take', d.comp.recording && d.comp.ending)
  check('...and nothing is announced yet', takes.join(',') == 'open',
    takes.join(','))

  // The writer catches up
  take.ring.pop(new Float32Array(len), len)
  take.ring.pop(new Float32Array(len), len)
  d.run(1, () => 0)

  check('...and the next block finishes it',
    !d.comp.recording && takes.join(',') == 'open,done', takes.join(','))

  const out = new Float32Array(len)
  let marker = false
  while (len <= take.ring.fill()) {
    take.ring.pop(out, len)
    if (out[3]) marker = true
  }

  check('...with the end marker down the ring', marker)
}


console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
