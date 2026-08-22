// Generates guitar-test.skwerl: four Electric Guitars playing one another, to
// show what the string model and the pickup actually do in a song rather than in
// a test.  Authored as a script, rendered offline and measured, per
// docs/Making_A_Psytrance_Song.md -- faders come from a level survey of each
// part alone, and note velocities are then written in dB against those faders.
//
//   test/build.sh && node tools/MakeGuitarTest.js
//
// Needs the built tree, because it takes every component config from
// AudioComponent.getConfig() so nothing rots against the current schema.  Once
// the file has been touched by hand, PATCH it -- never regenerate.
import {readFileSync, writeFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, WORK} from '../test/harness.js'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..')
const OUT  = join(ROOT, 'guitar-test.skwerl')

await installGlobals()
const {default: AudioComponent} = await import(join(WORK, 'engine/AudioComponent.js'))
const {default: libraries, expandRefs} = await import(join(WORK, 'engine/Libraries.js'))
const {growCount, growSize} = await import(join(WORK, 'engine/grow.js'))

libraries.add(JSON.parse(readFileSync(
  join(ROOT, 'media/libraries/strings.skwerl-lib'), 'utf8')))

const HEADROOM = -9        // dB, the project's own output trim
const BPM   = 132
const BARS  = 32
const BEATS = BARS * 4
const clone = o => JSON.parse(JSON.stringify(o))


// ---------------------------------------------------------------- the music

// E natural minor.  Roots as MIDI notes, two bars each, eight bars round.
const E = 40, C = 36, G = 43, D = 38
const CHORDS = [E, C, G, D]

const bar   = b => b * 4                    // bars -> beats
const fifth = n => n + 7
const oct   = n => n + 12

// A note.  `vel` is written in dB below the part's own fader, and converted
// against it later -- a gain port is linear in dB, so a raw 0.8 is -12dB and
// every accent written that way lands somewhere it was not meant to.
const at = (t, note, dur, db = 0, glide = 0) => ({t, dur, note, vel: db, glide})


// Bars 1-8 and 25-32: arpeggiated triads, high, barely driven.  The point is
// what the string does when nothing is hitting it hard -- long decay, the
// polarizations beating, and the notes ringing each other through the bridge.
function cleanPart() {
  const TRIAD = {[E]: [52, 55, 59, 64], [C]: [48, 52, 55, 60],
    [G]: [55, 59, 62, 67], [D]: [50, 54, 57, 62]}
  const notes = []

  for (const start of [0, 24]) {
    for (let b = 0; b < 8; b++) {
      const shape = TRIAD[CHORDS[(b >> 1) % 4]]
      const up    = b % 2 == 0

      for (let i = 0; i < 8; i++) {
        const step = up ? i : 7 - i
        const n    = shape[step % 4] + (4 <= step ? 12 : 0)
        // Let them overlap: this is an arpeggio, not a sequence of stabs
        notes.push(at(bar(start + b) + i * 0.5, n, 1.4, i % 4 ? -5 : -1))
      }
    }
  }

  return notes
}


// Bars 9-32: palm-muted power chords, eighth notes, accented on the beat with
// the last eighth of each bar left out so it breathes.  `mute` on this instance
// is short, so the gate really is the note length -- that IS the palm.
function rhythmPart() {
  const notes = []

  for (let b = 8; b < BARS; b++) {
    const root = CHORDS[((b - 8) >> 1) % 4]

    for (let i = 0; i < 8; i++) {
      if (i == 7 && b % 4 == 3) continue          // the breath, once a phrase
      const db = i % 2 ? -6 : (i % 4 ? -2 : 0)
      notes.push(at(bar(b) + i * 0.5, root, 0.26, db))
      notes.push(at(bar(b) + i * 0.5, fifth(root), 0.26, db - 1))
    }

    // Every fourth bar, the last eighth is an open octave chord left ringing
    if (b % 4 == 3) {
      notes.push(at(bar(b) + 3.5, root, 1.2, -1))
      notes.push(at(bar(b) + 3.5, oct(root), 1.2, -3))
    }
  }

  return notes
}


// Bars 17-32: the lead.  E minor pentatonic, with slides (`glide`) into the
// long notes -- what a `PianoRoll` glide gives a string is a real bend, since
// the loop length follows the pitch sample by sample.
function leadPart() {
  const P = [64, 67, 69, 71, 74, 76]      // E4 pentatonic up
  const notes = []

  const phrase = (t, seq) => {
    for (const [dt, i, dur, db, gl] of seq)
      notes.push(at(t + dt, P[i], dur, db, gl))
  }

  // Bars 17-20: a question
  phrase(bar(16), [[0, 3, 0.9, -1, 0], [0.75, 2, 0.4, -5, 0],
    [1, 3, 0.4, -4, 0], [1.5, 4, 2.2, 0, 0.35],
    [4, 2, 0.5, -3, 0], [4.5, 1, 0.5, -5, 0], [5, 2, 2.6, -1, 0.3],
    [8, 4, 0.9, -1, 0], [8.75, 5, 0.4, -4, 0], [9.25, 4, 2.6, 0, 0.4],
    [12, 3, 0.5, -3, 0], [12.5, 2, 0.5, -4, 0], [13, 1, 2.8, -1, 0.3]])

  // Bars 21-24: and the answer, an octave of it
  phrase(bar(20), [[0, 5, 0.5, -1, 0], [0.5, 4, 0.5, -4, 0],
    [1, 3, 0.5, -3, 0], [1.5, 2, 1.4, -1, 0],
    [3.5, 3, 0.5, -4, 0], [4, 4, 3.4, 0, 0.45],
    [8, 2, 0.5, -2, 0], [8.5, 3, 0.5, -4, 0], [9, 4, 0.5, -3, 0],
    [9.5, 5, 2.2, 0, 0.3], [12, 4, 0.75, -2, 0], [12.75, 3, 0.75, -3, 0],
    [13.5, 2, 2.5, -1, 0.35]])

  // Bars 25-32: over the clean part, sparser and higher, ending held
  phrase(bar(24), [[0, 5, 1.4, -2, 0], [2, 4, 1.4, -3, 0.3],
    [4, 5, 0.9, -2, 0], [5, 4, 0.5, -4, 0], [5.5, 3, 2.2, -1, 0.3],
    [8, 4, 0.9, -2, 0], [9, 5, 3.4, 0, 0.4],
    [16, 3, 1.4, -3, 0], [18, 4, 1.4, -2, 0.3],
    [20, 5, 0.9, -1, 0], [21, 4, 0.5, -3, 0], [22, 3, 5.5, 0, 0.35]])

  return notes
}


// Bars 9-32: one string, low, following the roots.  Same component, a longer
// loop and a darker pickup -- which is all a bass guitar is.
function bassPart() {
  const notes = []

  for (let b = 8; b < BARS; b++) {
    const root = CHORDS[((b - 8) >> 1) % 4] - 12
    for (const [t, dur, db] of [[0, 0.9, 0], [1.5, 0.4, -5],
      [2, 0.9, -2], [3, 0.4, -6], [3.5, 0.4, -4]])
      notes.push(at(bar(b) + t, root, dur, db))
  }

  return notes
}


// ---------------------------------------------------------------- the patch

const comps = {}
const cons  = []
const con   = (srcID, srcPort, dstID, dstPort) =>
  cons.push({srcID, srcPort, dstID, dstPort})

// Every config comes from the class, so it matches the schema that ships
function add(id, type, x, y, values = {}, data) {
  const cfg = AudioComponent.getConfig(type)
  cfg.x = x
  cfg.y = y

  for (const [port, v] of Object.entries(values)) {
    if (!cfg.inputs[port]) throw new Error(`${type} has no input ${port}`)
    Object.assign(cfg.inputs[port], typeof v == 'object' ? v : {value: v})
  }

  if (data) cfg.data = {...cfg.data, ...data}
  comps[id] = cfg
  return cfg
}


// A linked library instance stores only what it owns: the reference, where it
// sits, its name and its own face values
function guitar(id, x, y, face) {
  comps[id] = {
    type: 'compound', ref: {lib: 'strings', name: 'Electric Guitar'},
    x, y, name: face.name,
    inputs: Object.fromEntries(Object.entries(face)
      .filter(([k]) => k != 'name').map(([k, v]) => [k, {value: v}])),
  }
}


// `vel` drives a gain INSIDE the compound whose fader rests at 0 dB, so
// `dB = -60 + x * 60` and a velocity is only ever about the pick -- nothing to
// do with the part's fader, which is why it can be written before the survey.
// Authored in dB, because a raw 0.8 here is 12 dB down and not a fifth.
const velOf = db => Math.max(0, Math.min(1, (db + 60) / 60))

function roll(id, x, y, voices, notes) {
  return add(id, 'PianoRoll', x, y, {voices, play: 'loop'}, {
    patterns: [{len: BEATS, notes: notes.map(n => ({t: n.t, dur: n.dur,
      note: n.note, vel: velOf(n.vel), pres: 0, glide: n.glide}))}],
    pattern: 0, scale: 'minor', root: 4, scaleLock: false, channel: 0,
  })
}


// The four parts.  Same component four times over: what separates them is the
// loop's decay and brightness, where it is picked, and what the coil sees.
//
// `strip` is which console fader the part lands on, and the layout is one row
// per part -- pattern, then its instrument -- with the master chain in a single
// row across the middle.  Spreading them out reads as a maze.
const PARTS = {
  clean: {
    strip: 0, voices: 6, notes: cleanPart(), pan: -0.22,
    face: {name: 'Clean', decay: 9, bright: 6500, stiff: 0.18, pick: 0.34,
      mute: 0.5, symp: 0.12, bite: 3400, coilPos: 0.26, tone: 4200,
      coil: 0.5, drive: 0.12},
  },
  // The only part through the amplifier, which is where heavy distortion
  // belongs -- the pickup's own nonlinearity is worth a few percent and no more
  rhythm: {
    strip: 1, voices: 4, notes: rhythmPart(), pan: 0.26, driven: true,
    face: {name: 'Rhythm', decay: 2.2, bright: 3000, stiff: 0.4, pick: 0.09,
      mute: 0.045, symp: 0.03, bite: 3000, coilPos: 0.1, tone: 2500,
      drive: 0.34},
  },
  // A lead wants the NECK, not the bridge.  Both combs -- where it is picked and
  // where the coil sits -- scale the fundamental by |1 - e^-j2pi*p|, which is
  // 0.85 at 0.14 and 1.62 at 0.30, so two of them at 0.14 threw 11 dB of
  // fundamental away and the part came out thin.  With `stiff` 0.55 on a 494Hz
  // note inharmonic on top of that.  Measured: +10.2 dB of fundamental.
  lead: {
    strip: 2, voices: 2, notes: leadPart(), pan: -0.12,
    face: {name: 'Lead', decay: 7, bright: 4200, stiff: 0.28, pick: 0.26,
      mute: 0.3, symp: 0.05, bite: 3800, coilPos: 0.3, tone: 1700,
      drive: 0.42},
  },
  bass: {
    strip: 3, voices: 1, notes: bassPart(), pan: 0,
    face: {name: 'Bass', decay: 4, bright: 3200, stiff: 0.3, pick: 0.18,
      mute: 0.08, symp: 0, bite: 2200, coilPos: 0.16, tone: 1800, res: 3,
      drive: 0.3},
  },
}

// One console instead of a fader and a Voice Sum per part and two mixers to
// gather them: nine components down to one, and the faders end up side by side
// where a balance is actually judged.
const STRIPS = Object.keys(PARTS).length
const mixer = add('mix', 'Console', 16, 12, {}, {strips: STRIPS,
  labels: Object.values(PARTS).map(p => p.face.name)})

// A growing component's footprint follows how many strips it shows.  The engine
// recomputes this on load, but the file should say what it will become.
Object.assign(mixer, growSize(mixer, growCount(mixer)))

add('amp', 'Shaper', 13, 12, {type: 'tube', gain: 9, mix: 1})

// The console does NOT collapse -- only a Voice Sum does -- so without this the
// cabinet, the compressor, the reverb and the meter all run twelve voices wide.
// Measured: 29.5% of a core against 19.7%.
add('vsum', 'VoiceSum', 21, 12, {mode: 'all'})
// A real cabinet falls off a cliff above ~2kHz, and here it is also what
// cancels the coil resonance -- the pluck's energy lands right on that peak,
// which is why the attack is 30dB over the note it starts
add('cab', 'FilterSVF', 23, 12, {type: 'lp', freq: 2400, res: 0.7})
// A pick through a differentiator is a 28 dB crest factor, so the chain gets
// what a real one gets.  `look` and a sub-millisecond attack, or the pick is
// gone before the detector moves: at a 4ms attack this did nothing at all.
add('comp', 'Compressor', 26, 12, {thresh: -30, ratio: 4, attack: 0.0008,
  release: 0.1, knee: 6, look: 0.004, makeup: 9})
add('verb', 'Freeverb', 29, 12,
  {size: 0.8, decay: 0.74, damp: 4200, pre: 0.014, mix: 0.16, width: 0.9})
add('meter', 'Meter', 32, 12)
add('out', 'AudioOut', 33, 12)

// One row per part: the pattern, then the instrument it drives
let row = 8
for (const [key, p] of Object.entries(PARTS)) {
  const N = key[0].toUpperCase() + key.slice(1)

  roll(`pr${N}`, 0, row, p.voices, p.notes)
  guitar(`g${N}`, 8, row, p.face)
  row += 4

  con(`pr${N}`, 'freq', `g${N}`, 'freq')
  con(`pr${N}`, 'gate', `g${N}`, 'gate')
  con(`pr${N}`, 'vel',  `g${N}`, 'vel')

  if (p.driven) {
    con(`g${N}`, 'audio', 'amp', 'audio')
    con('amp', 'audio', 'mix', `audio${p.strip}`)
  } else con(`g${N}`, 'audio', 'mix', `audio${p.strip}`)

  mixer.inputs[`pan${p.strip}`].value = p.pan
}

con('mix', 'audio', 'vsum', 'audio')
con('vsum', 'audio', 'cab', 'audio')
con('cab', 'audio', 'comp', 'audio')
con('comp', 'audio', 'verb', 'audio')
con('verb', 'audio', 'meter', 'audio')
con('meter', 'audio', 'out', 'audio')

add('readme', 'Comment', 0, 4, {}, {text: `# Guitar Test

E minor, ${BPM} BPM, ${BARS} bars. Four **Electric Guitar** instances from the
\`strings\` library -- one component, four instruments.

| bars | what |
|---|---|
| 1-8 | clean arpeggio alone: long decay, the two polarizations beating, notes ringing each other through \`symp\` |
| 9-16 | palm-muted power chords and bass enter -- \`mute\` at 45ms IS the palm |
| 17-24 | lead over the top, \`glide\` on the long notes for real bends |
| 25-32 | everything, ending on a held chord left to ring out |

**Velocity picks the string, it does not fade the output.** \`PianoRoll.vel\`
goes to the guitar's \`vel\` port, which is a gain on the excitation INSIDE the
compound -- so a soft note is a soft pick, and a note-off never cuts a ring that
is still sounding.

Heavy distortion is the \`Shaper\`, not the pickup: the field nonlinearity is
worth a few percent and the amp is worth the rest. Only the driven parts go
through it.

Faders were set from a level survey of each part alone, and note velocities are
written in dB against them -- a gain port is linear in dB, so an accent written
as a raw 0.8 is 12 dB down, not a fifth.`})

comps.readme.width  = 7
comps.readme.height = 4


// ------------------------------------------------------- survey, then faders

const project = {
  project: 'guitar-test',
  version: '1.0',
  author:  'Joseph Coffland',
  bpm:     BPM,
  timeSig: '4/4',
  headroom: HEADROOM,
  softClip: true,
  length:   BARS,
  lengthUnit: 'bars',
  loop: true, loopStart: 0, loopEnd: 0,
  components: comps,
  connections: cons,
  history: {undo: [], redo: []},
}


// The whole song, offline.  `only` renders one part alone -- everything else
// muted at its own fader, where `rest` really is silence -- which is the only
// way to know what a part costs: isolated RMS across four instances of the SAME
// component spans 25 dB here.
async function render(only) {
  const g = clone({components: project.components,
    connections: project.connections})

  // Solo by muting the other strips at their own faders, where `rest` really
  // is silence
  if (only != undefined)
    for (const [key, part] of Object.entries(PARTS))
      if (part.strip != only)
        g.components.mix.inputs[`gain${part.strip}`].value = -60

  // A render is handed the whole tree: nothing downstream can resolve a
  // library reference, so the refs are expanded here as renderSong does
  if (!expandRefs({data: {graph: g}})) throw new Error('unexpanded library ref')

  const e = new Engine({bpm: BPM})
  await e.load(g)

  const out = e.run(Math.ceil(BEATS / BPM * 60 * 48000 / 128))
  let sum = 0, peak = 0, n = 0, bad = 0

  for (const ch of out)
    for (const v of ch) {
      if (!isFinite(v)) {bad++; continue}
      sum += v * v
      peak = Math.max(peak, Math.abs(v))
      n++
    }

  return {rms: Math.sqrt(sum / n), peak, bad, out}
}

const mix = () => render()


// Where each part should sit AGAINST THE OTHERS, in dB, by strip
const TARGET = {clean: -4, rhythm: 0, lead: -1.5, bass: -1}
const db = x => 20 * Math.log10(x)
// The output stage is a straight `headroom` trim then a soft clip, and the
// harness stops at the summed bus -- so the graph has to be `headroom` HOTTER
// than the file is meant to come out.  Targeting -3 at the bus put the actual
// output at -12 dBFS.
const OUT_PEAK    = -1                          // dBFS, what leaves the project
const PEAK_TARGET = OUT_PEAK - HEADROOM         // ... so what the graph must hit

console.log(`survey (${BARS} bars each, ${Object.keys(TARGET).length} parts)`)
const faders = {}

for (const [key, want] of Object.entries(TARGET)) {
  const m = await render(PARTS[key].strip)
  faders[key] = want - db(m.rms)
  console.log(`  ${key.padEnd(9)} rms ${db(m.rms).toFixed(1)} dBFS  peak ${
    db(m.peak).toFixed(1)}  crest ${(db(m.peak) - db(m.rms)).toFixed(0)} dB`)
}

// Relative first, so the balance is what was asked for and one trim carries the
// level.  Setting each fader to hit an RMS target instead puts the peak nowhere
// in particular, and at a 36dB crest that is 9dB over full scale.
const loudest = Math.max(...Object.values(faders))
for (const id of Object.keys(faders)) faders[id] -= loudest

const trim = async () => {
  for (const [key, f] of Object.entries(faders))
    project.components.mix.inputs[`gain${PARTS[key].strip}`].value =
      Math.round(f * 10) / 10
  return db((await mix()).peak)
}

// Iterated, because the compressor is downstream of the trim: pushing the
// faders 11 dB up pushes more into compression, so the bus rises by less than
// what was added and one pass lands 5 dB short.
let peak = await trim()
let total = 0

for (let i = 0; i < 6; i++) {
  const step = PEAK_TARGET - peak
  if (Math.abs(step) < 0.3) break
  for (const id of Object.keys(faders)) faders[id] += step
  total += step
  peak = await trim()
}

console.log(`\n  balance, then ${total.toFixed(1)} dB of trim to a ${
  PEAK_TARGET.toFixed(0)} dBFS bus peak:`)
for (const key of Object.keys(faders))
  console.log(`  ${key.padEnd(9)} fader ${project.components.mix
    .inputs[`gain${PARTS[key].strip}`].value.toFixed(1)} dB`)

const {peak: finalPeak, rms: finalRms, bad, out} = await mix()

console.log(`\nfull mix, ${(BEATS / BPM * 60).toFixed(1)}s:`)
console.log(`  at the bus      peak ${db(finalPeak).toFixed(1)}  rms ${
  db(finalRms).toFixed(1)} dBFS   non-finite ${bad}`)
console.log(`  out of the project (${HEADROOM} dB headroom)  peak ${
  (db(finalPeak) + HEADROOM).toFixed(1)}  rms ${
  (db(finalRms) + HEADROOM).toFixed(1)} dBFS`)

// Eight-bar sections, so the arrangement is visible as numbers
const per = Math.floor(out[0].length / 4)
for (let s = 0; s < 4; s++) {
  let e2 = 0
  for (const ch of out)
    for (let i = s * per; i < (s + 1) * per; i++) e2 += ch[i] * ch[i]
  console.log(`  bars ${String(s * 8 + 1).padStart(2)}-${
    (s + 1) * 8}  rms ${
    (db(Math.sqrt(e2 / (2 * per))) + HEADROOM).toFixed(1)} dBFS out`)
}

writeFileSync(OUT, JSON.stringify(project, null, 1) + '\n')
console.log(`\nwrote ${OUT}`)
