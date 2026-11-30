// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Renders some of a project's parts alone and measures the things a full mix
// hides.  A tease, a cancellation null and a stereo image below 400 Hz are all
// invisible in an average spectrum of the whole track.
//
//   node scripts/PartProbe.js rosin.skwerl kick --from 192
//   node scripts/PartProbe.js rosin.skwerl kick,bass --from 192 --null
//   node scripts/PartProbe.js rosin.skwerl --all --from 192
//
// Run test/build.sh first.  Everything renders at the summed bus with no
// output stage: probes rendered against a headroom trim and a soft clip clip
// at full scale, manufacture harmonics, and report a low end as correct when
// it is not.
//
// Filtering is zero-phase -- forward then backward -- because a causal
// bandpass on 30-90 Hz has ~20 ms of group delay, which reads as a slow attack
// and has talked people into "fixing" a kick that already peaked at 10 ms.
import {readFileSync, readdirSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, WORK} from '../test/lib/harness.js'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..')
const RATE = 48000

const args = process.argv.slice(2)
const flag = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i < 0 ? d : args[i + 1]
}
const has = n => 0 <= args.indexOf(`--${n}`)

const FILE  = args[0]
const PARTS = args[1] && !args[1].startsWith('--') ? args[1].split(',') : null

await installGlobals(RATE)
const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))

// Every shipped library: a hardcoded list goes stale the moment one is added
for (const f of readdirSync(join(ROOT, 'media/libraries'))
  .filter(f => f.endsWith('.skwerl-lib')))
  libraries.add(JSON.parse(readFileSync(
    join(ROOT, 'media/libraries', f), 'utf8')))

const project = JSON.parse(readFileSync(join(ROOT, FILE), 'utf8'))
const BPM     = project.bpm
const BEATS   = project.length * 4
const SPB     = 60 / BPM * RATE
const from    = Number(flag('from', 0))
const bars    = Number(flag('bars', 8))
const db      = x => 20 * Math.log10(Math.max(1e-12, x))
const clone   = o => JSON.parse(JSON.stringify(o))

// Whatever the project's parts feed, plus whatever they feed it through.  A
// part is kept with everything it is wired to that is not another part.
// `--chain` extends it: a song with a bus compressor, a third Lanes or a
// knob between a lane and its target has more of these, and leaving one out
// severs the path to the output -- the part then measures silence and reads as
// broken rather than as unprobed.
const CHAIN = new Set(['mixD', 'mixS', 'vsum', 'open', 'verb', 'echo',
  'master', 'meter', 'out', 'Automation-0', 'Automation-1',
  ...(flag('chain', '') || '').split(',').filter(Boolean)])


// Only these components, their sequencers, and the chain.  A solo render then
// costs what the part costs rather than what the song does, and the automation
// is the song's own -- so what is measured is the part where it actually plays.
async function render(keep) {
  const g = clone({components: project.components,
    connections: project.connections})
  const want = keep ? new Set([...keep, ...CHAIN]) :
    new Set(Object.keys(g.components))

  // A sequencer is anything wired into a part we are keeping.  The chain is
  // excluded from BOTH ends: every part feeds a console, so asking what feeds
  // the console back is asking for the whole song.
  for (const c of g.connections)
    if (keep?.includes(c.dstID) && !CHAIN.has(c.srcID)) want.add(c.srcID)

  for (const id of Object.keys(g.components))
    if (!want.has(id)) delete g.components[id]

  g.connections = g.connections.filter(c =>
    g.components[c.srcID] && g.components[c.dstID])

  if (!expandRefs({data: {graph: g}})) throw new Error('missing library entry')

  const e = new Engine({bpm: BPM})
  e.song(BEATS, false, 4)
  await e.load(g)
  e.beat = from * 4

  const blocks = b => Math.ceil(b * 4 * SPB / 128)
  if (from) e.run(blocks(1))                  // settle, so the tail is not new

  return e.run(blocks(bars))
}


// RBJ bandpass, constant skirt gain, applied forward then backward: order 4
// and zero phase, which is what an envelope reading needs
function band(x, lo, hi) {
  const f0 = Math.sqrt(lo * hi)
  const bw = Math.log2(hi / lo)
  const w  = 2 * Math.PI * f0 / RATE
  const a  = Math.sin(w) * Math.sinh(Math.LN2 / 2 * bw * w / Math.sin(w))
  const c  = Math.cos(w)
  const a0 = 1 + a
  const b0 = a / a0, b2 = -a / a0
  const A1 = -2 * c / a0, A2 = (1 - a) / a0

  const pass = (src, out) => {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0

    for (let i = 0; i < src.length; i++) {
      const v = src[i]
      const y = b0 * v + b2 * x2 - A1 * y1 - A2 * y2
      x2 = x1
      x1 = v
      y2 = y1
      y1 = y
      out[i] = y
    }
  }

  const f = new Float64Array(x.length)
  const r = new Float64Array(x.length)
  pass(x, f)
  f.reverse()
  pass(f, r)
  r.reverse()
  return r
}


const rms = a => {
  let s = 0
  for (const v of a) s += v * v
  return Math.sqrt(s / a.length)
}


// |x| through a one-pole run both ways, so the shape has no phase of its own
function envelope(x, tau) {
  const k = Math.exp(-1 / (tau * RATE))
  const e = new Float64Array(x.length)
  let y   = 0

  for (let i = 0; i < x.length; i++) e[i] = y = Math.abs(x[i]) * (1 - k) + y * k
  for (let i = x.length - 1; 0 <= i; i--) e[i] = y = e[i] * (1 - k) + y * k

  return e
}

const BANDS = [[20, 70], [70, 150], [150, 400], [400, 2000], [2000, 8000],
  [8000, 20000]]


// One beat's worth of envelope, every beat folded onto the same axis: what a
// kick and a bass do to each other shows up here and in no average spectrum
function fold(x, step = Math.round(RATE * 0.005)) {
  const per  = Math.round(SPB)
  const bins = Math.floor(per / step)
  const acc  = new Float64Array(bins)
  const n    = new Float64Array(bins)

  for (let i = 0; i < x.length; i++) {
    const b = Math.floor((i % per) / step)
    if (bins <= b) continue
    acc[b] += x[i] * x[i]
    n[b]++
  }

  return Array.from(acc, (v, i) => Math.sqrt(v / Math.max(1, n[i])))
}


function report(name, out) {
  const mono = new Float64Array(out[0].length)
  const side = new Float64Array(out[0].length)

  for (let i = 0; i < mono.length; i++) {
    mono[i] = (out[0][i] + out[1][i]) * 0.5
    side[i] = (out[0][i] - out[1][i]) * 0.5
  }

  let peak = 0
  for (const ch of out)
    for (const v of ch) peak = Math.max(peak, Math.abs(v))

  // DC belongs here rather than in the whole-mix report: it is a property of
  // whichever part makes it -- an asymmetric saturator with nothing
  // high-passed after it -- and the sum only says that somebody does
  let dc = 0
  for (const v of mono) dc += v
  dc /= mono.length

  console.log(`\n${name}: rms ${db(rms(mono)).toFixed(1)}  peak ${
    db(peak).toFixed(1)}  dc ${dc.toExponential(2)}`)
  console.log('  band            level    side/mid')

  for (const [lo, hi] of BANDS) {
    const m = rms(band(mono, lo, hi))
    const s = rms(band(side, lo, hi))
    console.log(`  ${String(lo).padStart(5)}-${String(hi).padEnd(5)} Hz  ${
      db(m).toFixed(1).padStart(6)} dB  ${
      (m ? db(s / m) : -99).toFixed(1).padStart(6)} dB`)
  }

  return mono
}


// -------------------------------------------------------------------- run

if (has('null')) {
  // Two sources in 40-70 Hz guarantee phase problems, and a null does not show
  // up in an average spectrum at all: the kick's sweep accrues phase and can
  // arrive out of phase with the bass exactly where the two cross in level
  // Whichever two parts were named -- a song's low pair is not always called
  // `kick` and `bass`, and a probe of a part that is not there measures
  // silence and reports no null with total confidence
  const [lo, hi] = PARTS ?? ['kick', 'bass']
  const k = report(`${lo} alone`, await render([lo]))
  const b = report(`${hi} alone`, await render([hi]))
  const both = report(`${lo} + ${hi}`, await render([lo, hi]))

  const [ek, eb, e2] = [k, b, both].map(x => fold(band(x, 30, 110)))
  console.log('\n  low end through one beat (30-110 Hz), 5 ms steps:')
  console.log('     ms    kick    bass     sum    both    loss')

  for (let i = 0; i < ek.length; i++) {
    const sum = Math.sqrt(ek[i] * ek[i] + eb[i] * eb[i])
    const loss = db(e2[i]) - db(sum)
    if (db(sum) < -60) continue
    console.log(`  ${String(i * 5).padStart(5)}  ${
      db(ek[i]).toFixed(1).padStart(6)}  ${db(eb[i]).toFixed(1).padStart(6)}  ${
      db(sum).toFixed(1).padStart(6)}  ${db(e2[i]).toFixed(1).padStart(6)}  ${
      loss.toFixed(1).padStart(6)}${loss < -3 ? '   <-- null' : ''}`)
  }

} else if (has('kick')) {
  const k = report('kick alone', await render(['kick']))

  // Rectify, then a one-pole run forwards and backwards: a 55 Hz fundamental
  // ripples the envelope at 110 Hz, and reading a fish-tail off that ripple
  // is reading the waveform instead of the shape
  const env = envelope(band(k, 30, 300), 0.004)
  const bin = Math.round(RATE * 0.002)
  const per = Math.round(SPB)
  const at  = t => env[Math.round(t * RATE / 1000) % per]
  let top   = 0
  for (let i = 0; i < per; i++) top = Math.max(top, env[i])

  console.log('\n  kick envelope, 30-300 Hz, dB from its own peak:')
  let line = '  '

  for (let t = 0; t <= 300; t += bin / RATE * 1000 * 2) {
    line += `${Math.round(t)}ms ${db(at(t) / top).toFixed(1)}  `
    if (66 < line.length) {
      console.log(line)
      line = '  '
    }
  }

  console.log(line)

} else {
  report(PARTS ? PARTS.join('+') : 'whole mix', await render(PARTS))
}
