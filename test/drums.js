// The drum library: every entry hit once, measured, and choked.
//
// A drum is easy to build wrong in a way that an ear forgives and a mix does
// not, so what is checked is what a kit has to be true of rather than that it
// makes a noise:
//
//  - it SOUNDS -- a wiring mistake inside a compound is silent, not an error
//  - it STOPS.  A percussion voice that never reaches silence is a drone under
//    everything after it, and every one of these is a one-shot envelope whose
//    only job is to end.
//  - it is in its OWN BAND.  A kick with its energy at 2 kHz and a hat with its
//    energy at 200 both pass "it sounds"; neither is the instrument.
//  - `mute` chokes it, which is the whole reason the port exists.
//  - the face publishes what a linked instance needs: every knob resolves to a
//    leaf port, and every curve to a leaf's data bag -- a face that does not is
//    a black box with dead controls, and nothing else would say so.
//
//   test/build.sh && node tools/MakeDrums.js && node test/drums.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {peak, rms, finite, loudness} from './lib/measure.js'
import {check, done} from './lib/check.js'
import {mapWorkers} from './lib/pool.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

await installGlobals()

const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))
const {hoistConfig, pubState} =
  await import(join(WORK, 'engine/CompoundMap.js'))
const {default: RealFFT} = await import(join(WORK, 'algo/RealFFT.js'))
const {upgradeProject}   = await import(join(WORK, 'engine/upgrade.js'))

for (const f of ['default', 'drums'])
  libraries.add(JSON.parse(
    readFileSync(join(ROOT, `media/libraries/${f}.skwerl-lib`), 'utf8')))

const RATE  = 48000
const BLOCK = 128
const db    = x => 20 * Math.log10(Math.max(1e-12, x))
const con   = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// One drum, a gate and a velocity into it, and nothing else: what is measured
// is the instrument rather than a mix it sits in.
function patch(name, vel) {
  const comp = (type, x, y, extra = {}) => ({type, x, y, ...extra})

  return {
    components: {
      g:   comp('Constant', 0, 0, {inputs: {value: {value: 0}}}),
      v:   comp('Constant', 0, 2, {inputs: {value: {value: vel}}}),
      m:   comp('Constant', 0, 4, {inputs: {value: {value: 0}}}),
      nj:  comp('NoteJoin', 2, 0),
      d:   {type: 'compound', ref: {lib: 'drums', name}, x: 3, y: 0},
      out: comp('AudioOut', 8, 0),
    },
    connections: [
      con('g', 'value', 'nj', 'gate'),
      con('v', 'value', 'nj', 'vel'),
      con('nj', 'note', 'd', 'note'),
      con('m', 'value', 'd', 'mute'),
      con('d', 'audio', 'out', 'audio'),
    ],
  }
}


// Hit it at block 4, let the gate fall at block 12, and run `secs` in all.
// `mute` is raised at `chokeAt` seconds where one is asked for.
async function play(name, secs, vel = 1, chokeAt) {
  const g = JSON.parse(JSON.stringify(patch(name, vel)))
  if (!expandRefs({data: {graph: g}}))
    throw new Error(`${name}: unexpanded library ref`)

  const e      = new Engine({rate: RATE, nVoices: 1, bpm: 120})
  const blocks = Math.ceil(secs * RATE / BLOCK)
  await e.load(g)

  const events = {
    4:  x => x.setValue('g', 'value', 1),
    12: x => x.setValue('g', 'value', 0),
  }

  if (chokeAt != undefined)
    events[Math.round(chokeAt * RATE / BLOCK)] =
      x => x.setValue('m', 'value', 1)

  return e.run(blocks, events)
}


// Share of the energy inside [lo, hi], over EVERY bin.
//
// Not a set of probe frequencies: half of this kit is square waves at
// deliberately inharmonic ratios, so its spectrum is a handful of narrow spikes
// and what a log-spaced probe grid measures is which spikes it happened to land
// on.  Two different grids put the Open Hat at 40% and at 84% of the same
// signal.  A transform has a bin for every frequency there is, so nothing falls
// between two of them.
const FFT = 8192
const fft = RealFFT.of(FFT)

function band(buf, from, lo, hi) {
  const re = new Float64Array(FFT)
  const im = new Float64Array(FFT)

  // Hann, so a partial that is not bin-centred leaks into its neighbours
  // instead of across the whole spectrum
  for (let i = 0; i < FFT; i++)
    re[i] = (buf[from + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT))

  fft.transform(re, im)

  let inside = 0, total = 0
  for (let k = 1; k < FFT / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k]
    const f = k * RATE / FFT
    total += p
    if (lo <= f && f <= hi) inside += p
  }

  return total ? inside / total : 0
}


// What each entry has to be.  `band` is where most of its energy belongs and
// `share` how much of it -- loose enough that a design change does not have to
// come here, tight enough that a kick in the hat's octave fails.
const KIT = [
  {name: 'Kick',       secs: 1.4, band: [25, 220],    share: 0.75},
  {name: 'Snare',      secs: 1.0, band: [140, 6000],  share: 0.85},
  {name: 'Rimshot',    secs: 0.5, band: [300, 6000],  share: 0.85},
  {name: 'Clap',       secs: 1.2, band: [400, 6000],  share: 0.80},
  {name: 'Tom',        secs: 1.2, band: [50, 900],    share: 0.70},
  {name: 'Closed Hat', secs: 0.5, band: [4000, 22000], share: 0.70},
  {name: 'Open Hat',   secs: 1.2, band: [3500, 22000], share: 0.70},
  {name: 'Ride',       secs: 2.5, band: [2000, 22000], share: 0.80},
  {name: 'Crash',      secs: 3.5, band: [1500, 22000], share: 0.80},
  {name: 'Cowbell',    secs: 1.0, band: [400, 6000],  share: 0.80},
  {name: 'Shaker',     secs: 0.5, band: [3000, 22000], share: 0.75},
]


console.log('\nevery drum sounds, stops, and is in its own band')

const levels = []

for (const {name, secs, band: [lo, hi], share} of KIT) {
  const out = await play(name, secs)
  const L   = out[0]
  const n   = L.length

  check(`${name}: finite`, finite(out))

  const pk = peak(L)
  check(`${name}: sounds`, 0.02 < pk, `peak ${db(pk).toFixed(1)} dB`)

  // The last tenth of the run, against the loudest tenth of a second.  60 dB
  // is the usual definition of gone, and everything here is well past it.
  const hit  = rms(L, 512, 512 + RATE / 10)
  const tail = rms(L, Math.floor(n * 0.9), n)
  check(`${name}: decays to silence`, db(tail) - db(hit) < -60,
    `${(db(tail) - db(hit)).toFixed(0)} dB below the hit`)

  // Measured over the first 8192 samples after the strike, which is where a
  // percussion instrument's identity is
  const got = band(L, 512, lo, hi)
  check(`${name}: lives in ${lo}-${hi} Hz`, share <= got,
    `${(got * 100).toFixed(0)}% vs ${(share * 100).toFixed(0)}% wanted`)

  levels.push({name, lufs: loudness(out, 512),
    peak: db(Math.max(peak(out[0]), peak(out[1])))})
}


// ---- the check this file did not have, and should have -------------------
//
// The kit was first levelled on PEAK, and every entry passed at exactly -6
// dBFS while five of them were inaudible next to the others.  Peak says
// nothing about level when the sounds differ by 14 dB of crest factor, which
// an eleven-piece kit does: a 42 ms rimshot and a 2 s crash reaching the same
// sample value are not the same loudness in any sense a listener has.
console.log('\nthe kit is level to LISTEN to, not on a peak meter')
{
  const l    = levels.map(x => x.lufs)
  const lo   = levels.find(x => x.lufs == Math.min(...l))
  const hi   = levels.find(x => x.lufs == Math.max(...l))
  const span = hi.lufs - lo.lufs

  check('loudness spread under 6 dB', span < 6,
    `${span.toFixed(1)} dB: ${lo.name} ${lo.lufs.toFixed(1)} to ` +
    `${hi.name} ${hi.lufs.toFixed(1)} LUFS`)

  for (const x of levels)
    check(`${x.name}: peak under the ceiling`, x.peak < -0.5,
      `${x.peak.toFixed(1)} dBFS`)

  // Crest is the other half of the same story, and the proxy for the hats
  // reading as clicks: what survived a 7 kHz high-pass of a 205 Hz square used
  // to be the square's EDGES, which measured 22 dB of crest against the kick's
  // 9 and sounded like it.
  for (const x of levels)
    check(`${x.name}: crest factor is a drum's`, x.peak - x.lufs < 20,
      `${(x.peak - x.lufs).toFixed(1)} dB`)
}


// Velocity has to be LINEAR IN AMPLITUDE.  A gain port is linear in dB over its
// whole range, so velocity on one is not a level at all: 0.5 lands at -30 dB
// and a pattern with any dynamics in it disappears.  This is the check that
// pins the Math multiply in place of the `scale` mode it used to be.
console.log('\nvelocity is a level, not a position on a dB fader')
for (const name of ['Kick', 'Closed Hat', 'Shaker']) {
  const full = await play(name, 0.6)
  const half = await play(name, 0.6, 0.5)
  const got  = loudness(half, 512) - loudness(full, 512)

  check(`${name}: velocity 0.5 is about half`, Math.abs(got + 6) < 2.5,
    `${got.toFixed(1)} dB, want -6`)
}


console.log('\nmute chokes what is still ringing')

// The four that ring long enough for a choke to mean anything.  A closed hat
// cutting an open one is the reason this exists.
for (const name of ['Open Hat', 'Ride', 'Crash', 'Tom']) {
  const at    = 0.25
  const out   = await play(name, 1.0, 1, at)
  const s     = Math.round(at * RATE)
  // The 3 ms fade, plus a block either side of it for the scalar gate landing
  // on a block boundary
  const after = s + Math.round(0.006 * RATE) + BLOCK

  const before = rms(out[0], s - 2048, s)
  const gone   = rms(out[0], after, after + 4096)

  check(`${name}: ringing before the choke`, 1e-3 < before,
    `${db(before).toFixed(0)} dB`)
  check(`${name}: silent after it`, db(gone) < -90, `${db(gone).toFixed(0)} dB`)
}


console.log('\nthe face a linked instance gets')

// Expanded first, exactly as the worker gets it: a linked leaf's face is its
// store and carries only what the instance set, so the port a knob resolves to
// has no declaration until its own entry is put back (see expandRefs)
const hoisted = name => {
  const cfg = JSON.parse(JSON.stringify(libraries.get({lib: 'drums', name})))
  if (!expandRefs(cfg)) throw new Error(`${name}: unexpanded library ref`)
  return hoistConfig(cfg)
}

for (const {name} of [...KIT, {name: 'Metal'}]) {
  const face  = hoisted(name)
  const els   = face.ui.filter(u => u.ui == 'knob' || u.ui == 'curve')
  let bad     = []

  for (const el of els) {
    // A knob's port and a view's data bag are published under the element's own
    // name; an element that resolved to nothing publishes neither
    if (el.input && face.inputs[el.input]?.type == undefined)
      bad.push(`knob ${el.input}`)
    if (el.state && !pubState(face, el.state)?.type)
      bad.push(`curve ${el.state}`)
  }

  check(`${name}: ${els.length} elements resolve`, !bad.length, bad.join(', '))
}

// A curve on the face has to carry the leaf's points, or there is nothing to
// draw and nothing to edit
{
  const face = hoisted('Kick')
  const pts = pubState(face, 'amp')?.data?.frames?.[0]?.points
  check('Kick: the amp curve publishes its points', 8 == pts?.length,
    `${pts?.length} points`)
  check('Kick: ...and its leaf is a Curve', pubState(face, 'amp')?.type == 'Curve')
}


console.log('\nthe demo project plays')
{
  const proj = JSON.parse(
    readFileSync(join(ROOT, 'drum-demo.skwerl'), 'utf8'))

  // Brought up to date as the app does on a load, against the song's length:
  // its twelve-lane Beat Seq is a Lanes now, a song-long seq clip on each lane
  // (see App.loadProject, upgrade.fixBeatSeq)
  upgradeProject(proj, proj.length)
  const g = {components: proj.components, connections: proj.connections}

  check('drum-demo: its twelve lanes are a Lanes',
    proj.components.seq.type == 'Lanes' &&
    proj.components.seq.data.lanes.length == 12)

  check('drum-demo: every library ref resolves',
    expandRefs({data: {graph: g}}))

  const e = new Engine({rate: RATE, nVoices: 4, bpm: proj.bpm})
  e.song(proj.length * 4, false, 4)
  await e.load(g)

  const secs = proj.length * 4 * 60 / proj.bpm
  const out  = e.run(Math.ceil(secs * RATE / BLOCK))

  check('drum-demo: finite', finite(out))

  // This is the summed bus, BEFORE the output stage's headroom trim and soft
  // clip -- so what it may reach is the project's own headroom, not 0 dBFS
  const pk = 20 * Math.log10(peak(out[0]))
  check('drum-demo: under its own headroom', pk < -proj.headroom - 1,
    `bus peak ${pk.toFixed(1)} dB, headroom ${proj.headroom}`)

  // Every bar has to have something in it.  A pattern with a lane wired to the
  // wrong drum still sums to a plausible level; a silent bar is what says a
  // whole section of the pattern went nowhere.
  const bar   = Math.floor(out[0].length / proj.length)
  const quiet = []

  for (let b = 0; b < proj.length; b++) {
    const r = rms(out[0], b * bar, (b + 1) * bar)
    if (r < 0.01) quiet.push(b)
  }

  check(`drum-demo: all ${proj.length} bars sound`, !quiet.length,
    quiet.length ? `silent: ${quiet.join(', ')}` : '')

  // The choke is a WIRE in this patch, not a description of one.  Rendered
  // again with that one connection pulled: if the two are the same audio, the
  // closed hat is not cutting the open one and the patch is only claiming to.
  const cut = JSON.parse(
    readFileSync(join(ROOT, 'drum-demo.skwerl'), 'utf8'))
  const g2  = {
    components: cut.components,
    connections: cut.connections.filter(
      c => !(c.dstID == 'ohat' && c.dstPort == 'mute')),
  }

  check('drum-demo: the choke wire is there',
    cut.connections.length - g2.connections.length == 1)


  // ---- can you actually HEAR each part? ---------------------------------
  //
  // The check that was missing when this patch shipped with five of its twelve
  // parts inaudible.  Every other check here passed at the time: each drum
  // sounded on its own, the bus was under its headroom, every bar had
  // something in it.  None of that says a part can be heard IN the mix.
  //
  // So: mute one strip and subtract.  The difference is exactly that part's
  // contribution, reverb tail included.  Measured in the part's OWN loudest
  // 200 ms, not over the song -- integrated over four bars the kick swamps
  // everything and a crash that plays once reads as nothing either way.
  // One whole render per strip, which is what makes this file the slowest in
  // the suite by an order of magnitude.  They are independent, so they go out
  // to worker threads (lib/drumMix.js): the reference mix goes with them, and
  // a level per part comes back.
  // The choke-pulled render needs the reference to compare against but not to
  // produce, so it rides along in the same round rather than costing a whole
  // render of its own on this thread.
  const strips = proj.components.mix.data.labels
  const jobs   = strips.filter(l => l != 'Verb')
    .map(label => ({label, at: strips.indexOf(label)}))

  const parts = await mapWorkers(
    new URL('./lib/drumMix.js', import.meta.url), {out},
    [...jobs, {label: 'nochoke', nochoke: true}], jobs.length + 1)

  const loose  = parts.find(r => r.nochoke)
  const buried = parts.filter(r => !r.nochoke && r.level < -20)
    .map(r => `${r.label} ${r.level.toFixed(0)}`)

  check('drum-demo: pulling it changes the audio', 0.01 < loose.worst,
    `${db(loose.worst).toFixed(1)} dB of difference`)

  check(`drum-demo: all ${jobs.length} parts audible in the mix`,
    !buried.length, buried.length ? `buried: ${buried.join(', ')}` : '')
}


done('drums')
