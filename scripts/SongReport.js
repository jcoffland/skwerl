// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Renders a project offline, through the output stage the engine ships, and
// measures the things that decide whether an arrangement works.
//
//   node scripts/SongReport.js rosin.skwerl [--wav out.wav] [--gaps 32,64,96]
//   node scripts/SongReport.js rosin.skwerl --from 184 --bars 16
//
// Run test/build.sh first.  What is printed, and why (see
// docs/Making_A_Psytrance_Song.md):
//
//  - per-bar RMS and spectral CENTROID, grouped.  An arrangement is visible in
//    centroid, not in level: every drop in a working track lands within a
//    fraction of a dB of every other, and what separates them is where they
//    start in the spectrum.  A section with no headroom below it reads as flat.
//  - GAP contrast -- the half bar before a drop against the bar after it.
//  - the OUTRO, which should fall monotonically in centroid whatever its level
//    does: an outro thins before it quiets.
//  - clipped samples, DC and non-finite, which are the ways a render is wrong
//    rather than merely unmusical.
import {readFileSync, readdirSync, writeFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, WORK} from '../test/lib/harness.js'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..')
const RATE = 48000

const args = process.argv.slice(2)
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? def : args[i + 1]
}

const FILE = args.find(a => !a.startsWith('--') &&
  args[args.indexOf(a) - 1]?.startsWith('--') != true)
if (!FILE) throw new Error('usage: SongReport.js <project.skwerl> [options]')

await installGlobals(RATE)
const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))
const {outputStage, dBToGain} =
  await import(join(WORK, 'engine/outputStage.js'))
const {wavHeader, floatTo16} = await import(join(WORK, 'engine/wav.js'))

// Every shipped library: a hardcoded list goes stale the moment one is added
for (const f of readdirSync(join(ROOT, 'media/libraries'))
  .filter(f => f.endsWith('.skwerl-lib')))
  libraries.add(JSON.parse(readFileSync(
    join(ROOT, 'media/libraries', f), 'utf8')))

const project = JSON.parse(readFileSync(join(ROOT, FILE), 'utf8'))
const BPM     = project.bpm
const BEATS   = project.lengthUnit == 'bars' ? project.length * 4 :
  project.length
const SPB     = 60 / BPM * RATE                       // samples in a beat
const SPBAR   = SPB * 4

const from = Number(flag('from', 0))
const bars = Number(flag('bars', BEATS / 4 - from))
const db   = x => 20 * Math.log10(Math.max(1e-12, x))


// ------------------------------------------------------------- the render

const graph = JSON.parse(JSON.stringify({components: project.components,
  connections: project.connections}))
if (!expandRefs({data: {graph}})) throw new Error('missing library component')

const e = new Engine({bpm: BPM})
e.song(BEATS, project.lengthUnit != 'bars', 4)
await e.load(graph)
e.beat = from * 4

const blocks = Math.ceil(bars * SPBAR / 128)
const t0     = Date.now()
const out    = e.run(blocks)
const took   = (Date.now() - t0) / 1000

// What the project actually puts out: one headroom trim, then the soft clip
const gain = dBToGain(project.headroom ?? -9)
let badBlocks = 0

for (let i = 0; i < out[0].length; i += 128) {
  const blk = out.map(ch => ch.subarray(i, i + 128))
  if (outputStage(blk, gain, project.softClip !== false)) badBlocks++
}

const secs = out[0].length / RATE
console.log(`${FILE}: bars ${from + 1}-${from + bars}, ${
  secs.toFixed(1)}s at ${BPM} BPM, rendered in ${took.toFixed(0)}s (${
  (secs / took).toFixed(2)}x)\n`)


// ------------------------------------------------------------- the numbers

let peak = 0, sum = 0, dc = 0, clipped = 0, nan = 0

for (const ch of out)
  for (const v of ch) {
    if (!isFinite(v)) {nan++; continue}
    const a = v < 0 ? -v : v
    if (peak < a) peak = a
    if (0.999 <= a) clipped++
    sum += v * v
    dc  += v
  }

const n = out[0].length * 2
console.log(`peak ${db(peak).toFixed(2)} dBFS   rms ${
  db(Math.sqrt(sum / n)).toFixed(2)} dBFS   dc ${(dc / n).toExponential(2)}`)
console.log(`clipped ${clipped}   non-finite ${nan}   bad blocks ${
  badBlocks}\n`)


// Radix-2, in place.  Only used to read a centroid, so it is the plainest one
// that answers the question.
function fft(re, im) {
  const N = re.length

  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit

    if (i < j) {
      const tr = re[i], ti = im[i]
      re[i] = re[j]
      im[i] = im[j]
      re[j] = tr
      im[j] = ti
    }
  }

  for (let len = 2; len <= N; len <<= 1) {
    const ang  = -2 * Math.PI / len
    const half = len >> 1

    for (let i = 0; i < N; i += len)
      for (let k = 0; k < half; k++) {
        const c  = Math.cos(ang * k)
        const s  = Math.sin(ang * k)
        const ur = re[i + k], ui = im[i + k]
        const vr = re[i + k + half] * c - im[i + k + half] * s
        const vi = re[i + k + half] * s + im[i + k + half] * c

        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + half] = ur - vr
        im[i + k + half] = ui - vi
      }
  }
}


const NFFT = 4096
const win  = new Float32Array(NFFT)
for (let i = 0; i < NFFT; i++)
  win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT)


// The energy-weighted mean frequency of one window, taken from the middle of
// the bar so a transient at its edge does not decide it
function centroid(start) {
  const re = new Float32Array(NFFT)
  const im = new Float32Array(NFFT)

  for (let i = 0; i < NFFT; i++) {
    const s = start + i
    re[i] = s < out[0].length ? (out[0][s] + out[1][s]) * 0.5 * win[i] : 0
  }

  fft(re, im)

  let num = 0, den = 0
  for (let k = 1; k < NFFT / 2; k++) {
    const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k])
    num += mag * k * RATE / NFFT
    den += mag
  }

  return den ? num / den : 0
}


const rmsOf = (a, b) => {
  let s = 0
  const lo = Math.max(0, Math.round(a))
  const hi = Math.min(out[0].length, Math.round(b))

  for (const ch of out)
    for (let i = lo; i < hi; i++) s += ch[i] * ch[i]

  return Math.sqrt(s / Math.max(1, (hi - lo) * 2))
}

const barRms = [], barCen = []
for (let b = 0; b < bars; b++) {
  barRms.push(rmsOf(b * SPBAR, (b + 1) * SPBAR))
  barCen.push(centroid(Math.round(b * SPBAR + SPBAR / 2 - NFFT / 2)))
}

const GROUP = Number(flag('group', 8))
console.log(`per ${GROUP} bars:`)
console.log('  bars        rms      centroid')

for (let b = 0; b < bars; b += GROUP) {
  const end = Math.min(bars, b + GROUP)
  const cen = barCen.slice(b, end)
  const lo  = Math.min(...cen), hi = Math.max(...cen)

  console.log(`  ${String(from + b + 1).padStart(4)}-${
    String(from + end).padEnd(4)}  ${
    db(rmsOf(b * SPBAR, end * SPBAR)).toFixed(1).padStart(6)} dB   ${
    Math.round(cen.reduce((a, c) => a + c, 0) / cen.length)
      .toString().padStart(5)} Hz   (${Math.round(lo)}-${Math.round(hi)})`)
}


// ------------------------------------------------------------- transitions

// `bar:beats` -- the gap is measured over the beats it was written for, since
// averaging a one-beat hole against a bar of music says nothing about either
const gaps = (flag('gaps', '') || '').split(',').filter(Boolean)

if (gaps.length) {
  console.log('\ngap contrast (the gap itself, against the bar after it):')

  for (const spec of gaps) {
    const [bar, beats = 2] = spec.split(':').map(Number)
    const b = bar - from
    if (b < 1 || bars <= b) continue

    const before = rmsOf((b - beats / 4) * SPBAR, b * SPBAR)
    const after  = rmsOf(b * SPBAR, (b + 1) * SPBAR)

    console.log(`  bar ${String(bar + 1).padStart(4)} (${beats} beat)  ${
      db(before).toFixed(1).padStart(6)} -> ${
      db(after).toFixed(1).padStart(6)} dB   ${
      (db(after) - db(before)).toFixed(1).padStart(5)} dB of contrast`)
  }
}

const outro = Number(flag('outro', 0))

if (outro) {
  const b = outro - from
  console.log(`\noutro, from bar ${outro + 1}:`)

  // Monotone in centroid is what matters; the level is the kick's and holds up
  let worst = 0
  for (let i = b + 1; i < bars; i++)
    worst = Math.max(worst, barCen[i] - barCen[i - 1])

  console.log(`  centroid ${Math.round(barCen[b])} -> ${
    Math.round(barCen[bars - 1])} Hz, rms ${db(barRms[b]).toFixed(1)} -> ${
    db(barRms[bars - 1]).toFixed(1)} dB`)
  console.log(`  largest bar-to-bar centroid RISE ${Math.round(worst)} Hz`)
}

const wav = flag('wav')
if (wav) {
  const pcm = floatTo16(out)
  writeFileSync(wav.startsWith('/') ? wav : join(ROOT, wav), Buffer.concat([
    Buffer.from(wavHeader(pcm.byteLength, 2, RATE)),
    Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]))
  console.log(`\nwrote ${wav}`)
}
