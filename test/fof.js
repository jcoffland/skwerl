// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// FOF, the grain source.  What each check is really guarding:
//
//  - A grain has to put its energy where the vowel table says, not merely
//    somewhere in the formant region.  The oracle is the same one PSOLA's
//    formant axis is measured with (measure.formantPeak, and test/formant.js
//    for the two ways of getting that measurement wrong).
//  - `attack` is the whole reason this class exists beside Formant: a rise
//    time damps the splatter at each cycle's onset, and that is a number.
//  - `grain` is the other half of it -- cutting the grain short broadens the
//    formant, because a resonance you stop listening to early is a wider one.
//  - The level must not walk with pitch.  Grains overlap deeper as the pitch
//    rises, and how that is compensated is the one thing here that was got
//    wrong first time round (see the note on the square root in FOF.js).
//  - `steps` must quantize the period exactly as the original does, since a
//    setting that only roughly reproduced an artefact would be worse than not
//    having it.
//
// The Delay Lama library entry is checked at the bottom, expanded off disk the
// way renderSong expands one -- so what is tested is the entry that ships and
// not a copy of it written here.
//
//   test/build.sh && node test/fof.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {peak, rms, dftMag, formantPeak, findFreq, finite} from './lib/measure.js'
import {cond as check, done} from './lib/check.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

await installGlobals()
const {formantsAt, FORMANTS, STRIDE, FREQ} =
  await import(join(WORK, 'algo/vowels.js'))
const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))
const {elBinds} = await import(join(WORK, 'engine/Compound.js'))

libraries.add(JSON.parse(
  readFileSync(join(ROOT, 'media/libraries/voice.skwerl-lib'), 'utf8')))

const RATE = 48000
const FROM = 24000        // past the ring's fill and any onset
const LEN  = 16384
const con  = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})
const db   = x => 20 * Math.log10(x + 1e-30)


// One FOF at a fixed pitch, its ports set on the face
async function fof(hz, ins = {}, blocks = 500) {
  const e = new Engine({rate: RATE})

  await e.load({
    components: {
      f:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: hz}}},
      pg:  {type: 'PhaseGen', x: 2, y: 0},
      fof: {type: 'FOF', x: 4, y: 0, inputs: Object.fromEntries(
        Object.entries(ins).map(([k, v]) => [k, {value: v}]))},
      out: {type: 'AudioOut', x: 8, y: 0},
    },
    connections: [
      con('f', 'freq', 'pg', 'note'),
      con('pg', 'phase', 'fof', 'phase'),
      con('fof', 'audio', 'out', 'audio'),
    ],
  })

  return e.run(blocks)[0]
}


// What the table says F1 is at that point on the two axes
const fmt = new Float32Array(FORMANTS * STRIDE)
const f1At = (vowel, register) =>
  formantsAt(fmt, vowel, register, 0, 1)[FREQ]


console.log('\nFOF sounds at all')
{
  const out = await fof(110)
  check(finite([out]), 'no NaN reaches the bus')
  check(0.05 < peak(out) && peak(out) < 1, 'peak is in range',
    peak(out).toFixed(3))
  check(-30 < db(rms(out, FROM, FROM + LEN)), 'it is not silent',
    `${db(rms(out, FROM, FROM + LEN)).toFixed(1)} dB`)
}


// The vowel axis, against the table.  The oracle reads the spectrum on the
// harmonic grid, so it can only place a formant to within about half the
// spacing -- which is what the tolerance is, and why the pitch is low.
console.log('\nF1 lands where the table says (bass, f0 = 110)')
for (const [name, v] of [['a', 0], ['e', 0.25], ['i', 0.5], ['o', 0.75],
  ['u', 1]]) {
  const out  = await fof(110, {vowel: v, breath: 0})
  const got  = formantPeak(out, FROM, LEN, 110)
  const want = f1At(v, 0)

  check(Math.abs(got - want) < 0.6 * 110, `vowel ${name}`,
    `${got.toFixed(0)}Hz want ${want.toFixed(0)}Hz`)
}


console.log('\nregister moves F1 with it')
{
  const lo = formantPeak(await fof(110, {vowel: 0, register: 0, breath: 0}),
    FROM, LEN, 110)
  const hi = formantPeak(await fof(110, {vowel: 0, register: 1, breath: 0}),
    FROM, LEN, 110)

  // bass "a" F1 is 600, soprano "a" is 800
  check(lo + 80 < hi, 'soprano "a" is brighter than bass "a"',
    `${lo.toFixed(0)} -> ${hi.toFixed(0)}Hz`)
}


console.log('\nshift is a ratio on the whole envelope')
{
  const base = formantPeak(await fof(110, {breath: 0}), FROM, LEN, 110)

  for (const semis of [-7, 7]) {
    const got  = formantPeak(await fof(110, {shift: semis, breath: 0}),
      FROM, LEN, 110) / base
    const want = Math.pow(2, semis / 12)

    check(Math.abs(got - want) < 0.12 * want,
      `shift ${0 < semis ? '+' : ''}${semis}st`,
      `${got.toFixed(3)}x want ${want.toFixed(3)}x`)
  }
}


// The reason this is not Formant fed a pulse train
console.log('\nattack damps the onset splatter')
{
  const hf = out => {
    let acc = 0
    for (let f = 9000; f <= 15000; f += 110)
      acc += Math.pow(dftMag(out, FROM, LEN, Math.round(f / 110) * 110, RATE), 2)
    return db(Math.sqrt(acc))
  }

  const none = hf(await fof(110, {attack: 0, breath: 0}))
  const dflt = hf(await fof(110, {attack: 0.0018, breath: 0}))

  check(dflt < none - 20, 'a 1.8ms rise takes 20dB+ off 9-15kHz',
    `${none.toFixed(1)} -> ${dflt.toFixed(1)} dB`)

  // ...and monotonically, so the knob does what it says all the way along
  const mid = hf(await fof(110, {attack: 0.0005, breath: 0}))
  check(dflt < mid && mid < none, 'and it does so monotonically',
    `${none.toFixed(1)} / ${mid.toFixed(1)} / ${dflt.toFixed(1)} dB`)
}


console.log('\ngrain length is the formant\'s width')
{
  // Peak against a point well up the skirt.  A grain cut off before the
  // resonance has rung out is a BROADER resonance, so the peak stands less
  // proud of its own skirt.
  const sharp = out => db(dftMag(out, FROM, LEN, 550, RATE)) -
    db(dftMag(out, FROM, LEN, 1210, RATE))

  const short = sharp(await fof(110, {grain: 0.004, breath: 0}))
  const long  = sharp(await fof(110, {grain: 0.02, breath: 0}))

  check(short < long - 3, 'a 4ms grain is broader than a 20ms one',
    `${short.toFixed(1)} vs ${long.toFixed(1)} dB peak-to-skirt`)
}


console.log('\nbw is a shape control, not a volume')
{
  // A formant's energy goes as amplitude squared over bandwidth, so a
  // resonance narrowed to a quarter rings four times as long and would come
  // out four times the energy.  The knob has to change the SHAPE and leave the
  // loudness alone, or it reads as a volume with a tone control attached.
  // F1 against the VALLEY above F2, not a point next to F2 itself: bass "a"
  // puts F1 at 600 and F2 at 1040, so the gap between F2 and F3 is at ~1650
  const sharp = out => db(dftMag(out, FROM, LEN, 550, RATE)) -
    db(dftMag(out, FROM, LEN, 1650, RATE))

  const lvl = []
  for (const bw of [0.25, 1, 4]) {
    const out = await fof(110, {bw, breath: 0})
    lvl.push([bw, db(rms(out, FROM, FROM + LEN)), sharp(out)])
  }

  const span = Math.max(...lvl.map(l => l[1])) - Math.min(...lvl.map(l => l[1]))
  check(span < 8, 'the level holds across its whole travel',
    `${span.toFixed(1)} dB: ` +
    lvl.map(([b, l]) => `${b}=${l.toFixed(1)}`).join(' '))

  // ...while still doing what it says: narrow stands proud of its own skirt
  check(lvl[2][2] + 6 < lvl[0][2], 'and narrow is still sharper than wide',
    `${lvl[0][2].toFixed(0)} dB at 0.25 against ${lvl[2][2].toFixed(0)} at 4`)
}


console.log('\nthe level does not walk with pitch')
{
  const lvls = []
  for (const hz of [82.4, 110, 220, 330, 440]) {
    const out = await fof(hz, {breath: 0})
    lvls.push([hz, db(rms(out, FROM, FROM + LEN)), peak(out)])
  }

  const rmss = lvls.map(l => l[1])
  const span = Math.max(...rmss) - Math.min(...rmss)

  check(span < 6, 'RMS holds within 6dB over 2.4 octaves',
    `${span.toFixed(1)} dB: ` +
    lvls.map(([hz, l]) => `${hz}=${l.toFixed(1)}`).join(' '))
  check(lvls.every(l => l[2] < 1), 'and nothing clips',
    `worst peak ${Math.max(...lvls.map(l => l[2])).toFixed(2)}`)
}


console.log('\nsteps quantizes the period, exactly')
{
  // 950Hz is 50.5 samples a cycle at 48k, so a truncated period is 50 and the
  // pitch comes out 10Hz sharp -- the original's staircase, reproduced
  const want = RATE / Math.floor(RATE / 950)

  const free = findFreq(await fof(950, {steps: 0, breath: 0}), FROM, 8192, 950,
    0.05, 400)
  const step = findFreq(await fof(950, {steps: 1, breath: 0}), FROM, 8192, 950,
    0.05, 400)

  check(Math.abs(free - 950) < 1, 'off, the pitch is what was asked for',
    `${free.toFixed(2)}Hz`)
  check(Math.abs(step - want) < 1, 'on, it is the truncated period\'s',
    `${step.toFixed(2)}Hz want ${want.toFixed(2)}Hz`)
}


console.log('\nbreath is periodic, not noise')
{
  // Two decaying sinusoids re-struck every cycle, so all of the breath's energy
  // lands ON harmonics of F0 however inharmonic its own partials are.  That
  // periodicity IS the rattle, and the rattle is the point -- it is what the
  // original's aspiration is for (see the note on BREATH in FOF.js).  Noise
  // would fill the gaps between the harmonics; this asserts it does not.
  //
  // 4950Hz is harmonic 45 of 110, and the bins either side are half way to the
  // next one.  Measured on the free-running pitch, where a harmonic is where
  // the bin is: under `steps` F0 comes out 110.09Hz and a grid laid out for
  // 110 lands beside the harmonic rather than on it.
  const at = (out, f) => db(dftMag(out, FROM, LEN, f, RATE))

  const dry = await fof(110, {breath: 0, attack: 0.0018})
  const wet = await fof(110, {breath: 1, attack: 0.0018})

  check(6 < at(wet, 4950) - at(dry, 4950),
    'breath lifts the harmonic its partial sits on',
    `+${(at(wet, 4950) - at(dry, 4950)).toFixed(1)} dB at 4950Hz`)

  for (const gap of [4895, 5005])
    check(at(wet, gap) < at(wet, 4950) - 30, `nothing at ${gap}Hz, between two`,
      `${(at(wet, gap) - at(wet, 4950)).toFixed(1)} dB down`)
}


// ------------------------------------------------------- the Delay Lama entry

// A linked instance, expanded as renderSong does it.  `face` is what is set on
// the instance's own face -- so these go through the same path a project does.
function lamaGraph(face) {
  const g = {
    components: {
      m:   {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 1}}},
      l:   {type: 'compound', ref: {lib: 'voice', name: 'Delay Lama'},
        x: 2, y: 0, inputs: Object.fromEntries(
          Object.entries(face).map(([k, v]) => [k, {value: v}]))},
      out: {type: 'AudioOut', x: 14, y: 0},
    },
    connections: [
      con('m', 'note', 'l', 'note'),
      con('l', 'audio', 'out', 'audio'),
    ],
  }

  if (!expandRefs({data: {graph: g}}))
    throw new Error('unexpanded library ref')

  return g
}


async function lama(face, note = 45, blocks = 600) {
  const e = new Engine({rate: RATE})
  await e.load(lamaGraph(face))
  e.noteOn(note)

  return {out: e.run(blocks)[0], e}
}


// A SETTING of the shipped entry, read back off its expanded internals.  Only
// the ones a check cannot supply for itself: which formant table it is on, and
// what its vibrato is tuned to.  The entry is authored -- Joseph moves these --
// so a check that assumed either would fail every time he tuned it, which is
// what three of them did.
//
// A value a WIRE drives is not read here and cannot be: the port's stored value
// is dead the moment something is patched into it, so a check that wants to
// know the vowel has to set the vowel.  That is what the axis checks below do.
function entrySet(id, port, dflt) {
  const c = lamaGraph({}).components.l.data.graph.components[id]
  return c?.inputs?.[port]?.value ?? dflt
}

const entryTable = () => entrySet('fof', 'table', 'sung')


console.log('\nDelay Lama, from the library')
{
  const g = lamaGraph({})
  const n = Object.keys(g.components.l.data.graph.components).length

  check(0 < n, 'the entry expands', `${n} inner components`)
  check(!g.components.l._missing, 'and is not missing')
}

// Dry, so what is measured is the voice and not three vibrato phases summed
// through the delay -- which is what made the first reading of this useless
{
  const {out} = await lama({mix: 0})

  check(finite([out]), 'a note sounds without a NaN')
  check(0.05 < peak(out) && peak(out) < 1, 'and without clipping',
    peak(out).toFixed(3))

  // MIDI 45 is A2.  The glide has to have arrived, and the vibrato has to be
  // centred: an exponential FM fed a full-scale oscillator reads sharp, since
  // 2^x is convex, and that is what a depth of one octave looked like
  const f0 = findFreq(out, 30000, 16384, 110, 0.1, 600)
  check(Math.abs(f0 - 110) < 1, 'at the pitch it was sent', `${f0.toFixed(2)}Hz`)

  // What the entry is TUNED to is not checked here.  It used to be -- against
  // `fof.vowel`'s stored value -- and that value is dead now that the pad is
  // wired into the port, so the check was comparing the sound against a number
  // nothing reads.  Whether the vowel axis reaches the grain is the next block,
  // which sets it rather than reading it.
}

// The pad's two axes are ORDINARY ports of the face -- that is the whole point
// of it binding them rather than naming them (see XYPad.vue) -- so this is the
// same set-a-value-and-listen every other control gets, and it is also what
// says a wire into either of them would arrive.
//
// Against what the entry's own TABLE says F1 is at each end, rather than a
// direction written in here: the lama set's "a" is its darkest vowel and the
// sung set's is not, so "moving the pad raises F1" is true of one and false of
// the other.  What must hold either way is that it lands where the table says.
{
  const tbl = entryTable()
  const at  = async vowel => formantPeak(
    (await lama({mix: 0, vowel, register: 0})).out, 30000, LEN, 110)

  // Against WHICHEVER formant the peak landed on, not against F1.  formantPeak
  // finds the loudest harmonic in the whole spectrum, and which formant that
  // is belongs to the table rather than to this test: the lama set strikes all
  // of its formants at unit amplitude, so at its middle vowel F2 (1150) stands
  // above F1 (800) and a search told to expect F1 measures the wrong peak.
  //
  // Still a real constraint -- five formants across 6kHz, matched to within
  // 66Hz -- and the pair below is what says the axis MOVED, which is the thing
  // this is for.
  const seen = []

  for (const v of [0, 0.5]) {
    const got = await at(v)
    formantsAt(fmt, v, 0, 0, 1, tbl)

    let near = fmt[FREQ]
    for (let i = 1; i < FORMANTS; i++)
      if (Math.abs(fmt[i * STRIDE + FREQ] - got) < Math.abs(near - got))
        near = fmt[i * STRIDE + FREQ]

    seen.push(got)
    check(Math.abs(got - near) < 0.6 * 110,
      `the pad's vowel axis at ${v} reaches the grain`,
      `peak ${got.toFixed(0)}Hz, nearest formant ${near.toFixed(0)}Hz`)
  }

  check(110 < Math.abs(seen[0] - seen[1]),
    '...and the two vowels are not the same grain',
    `${seen[0].toFixed(0)}Hz vs ${seen[1].toFixed(0)}Hz`)
}

// The vibrato, as sidebands a vibrato rate either side of the fundamental.
//
// At WHATEVER rate the entry is set to, read off it: the rate is an authored
// setting, and this used to look 6Hz out because that was the rate the day it
// was written.  It passed for a while afterwards on leakage alone.
{
  const hz = entrySet('vhz', 'freq', 6)
  const sb = out => {
    const f0 = dftMag(out, 30000, 32768, 110, RATE)
    return db(Math.max(dftMag(out, 30000, 32768, 110 + hz, RATE),
      dftMag(out, 30000, 32768, 110 - hz, RATE)) / f0)
  }

  const on  = sb((await lama({mix: 0})).out)
  const off = sb((await lama({mix: 0, vibrato: 0, drift: 0})).out)

  check(off < on - 10, `the vibrato puts sidebands ${hz}Hz off the fundamental`,
    `${on.toFixed(1)} dB against ${off.toFixed(1)} dB still`)
}

// The delay is what the thing is named after
{
  const e = new Engine({rate: RATE})
  await e.load(lamaGraph({}))
  e.noteOn(45)
  e.run(300)
  e.noteOff(45)
  const tail = e.run(400)[0]

  const dry = new Engine({rate: RATE})
  await dry.load(lamaGraph({mix: 0}))
  dry.noteOn(45)
  dry.run(300)
  dry.noteOff(45)
  const quiet = dry.run(400)[0]

  const wet = db(rms(tail, 20000, 50000))
  const bare = db(rms(quiet, 20000, 50000))

  check(bare + 10 < wet, 'a released note leaves repeats behind it',
    `${wet.toFixed(1)} dB against ${bare.toFixed(1)} dB dry`)
}

// What the glide must NOT cost: the note has to sound at once whatever it is
// set to.  With the transport already idling, a glide seeded from an empty
// voice slot left the patch silent for a second and a half at the default
// setting and for ever at a long one -- see Slew.js.
{
  const onset = out => {
    for (let i = 0; i < out.length; i++)
      if (0.02 < Math.abs(out[i])) return i / RATE
    return Infinity
  }

  for (const glide of [0, 0.08, 0.5]) {
    const e = new Engine({rate: RATE})
    await e.load(lamaGraph({glide, fall: glide}))
    e.run(40)                        // the transport, already running
    e.noteOn(45)

    const got = onset(e.run(800)[0])
    check(got < 0.05, `glide ${glide}s: it sounds at once`,
      `${(got * 1000).toFixed(0)}ms`)
  }
}


// The glide.  A second note under the first, so the voice is never released
// and the pitch has to travel rather than jump.
//
// Measured as the ENERGY at the two candidate fundamentals rather than by
// finding a peak: a formant twenty dB above F0 wins any peak search, and a
// window wide enough to resolve a glide smears the fundamental anyway.  Which
// of 110 and 220 is carrying the note is unambiguous.
{
  const glided = async glide => {
    const e = new Engine({rate: RATE})
    await e.load(lamaGraph({mix: 0, glide, fall: glide,
      vibrato: 0, drift: 0}))
    e.noteOn(45)                     // A2, 110Hz
    e.run(300)
    e.noteOn(57)                     // A3, 220Hz -- one octave to travel
    return e.run(700)[0]
  }

  const at = (out, s, hz) => db(dftMag(out, s, 8192, hz, RATE))

  const fast = await glided(0)
  check(at(fast, 4096, 110) < at(fast, 4096, 220) - 10,
    'with no glide the second note is there at once',
    `110 at ${at(fast, 4096, 110).toFixed(0)} dB, 220 at ` +
    `${at(fast, 4096, 220).toFixed(0)} dB`)

  // A second an octave, so it is unmistakably part way through at half a
  // second and unmistakably arrived at a second and a half.
  //
  // "Not arrived" is measured against where it ENDS UP rather than against
  // where it started: half way up a glide both candidates read the same
  // leakage from a pitch that is at neither of them, so 220 climbing between
  // the first reading and the middle one says nothing.  What it must not have
  // done is reach its final level.
  const slow = await glided(1)
  check(at(slow, 24000, 220) + 15 < at(slow, 76000, 220),
    'with a slow one it is still on its way half way through',
    `220 at ${at(slow, 24000, 220).toFixed(0)} dB, ends at ` +
    `${at(slow, 76000, 220).toFixed(0)} dB`)
  check(at(slow, 24000, 220) + 10 < at(slow, 76000, 220), 'and it arrives',
    `220 reaches ${at(slow, 76000, 220).toFixed(0)} dB`)
}


// The pad PLAYS it: pressing raises the gate and names the pitch outright,
// left to right across the axis.  No note is ever sent here -- the press is the
// whole performance, which is what the original's pad is (monksynth
// processor.cpp, kXYNoteOn).
//
// WHICH pitches is not checked, and must not be: what the axis spans is an
// authored setting -- a note and a modulation depth on it -- and pinning the
// two ends to C3 and C4 meant this failed the moment Joseph retuned it.  What
// has to hold is that the axis carries pitch at all, over a span worth having.
//
// So: measured as a pitch, at both ends of the pad's own travel, against a
// floor of a fifth.  Read with findFreq rather than a peak search, because the
// formants stand well above the fundamental and a peak search finds one of
// those instead (see the vowel axis above).
console.log('\nDelay Lama, played from the pad')
{
  // Which face port the PRESS raises, asked of the element rather than named:
  // the press is the pad's third binding, and a face port made by re-pointing
  // one is called whatever was free (see ui/XYPad.vue, gatePort).  Named here,
  // this checked the wrong port the moment the entry was re-bound -- and read
  // as silence, since the pad on a face with a knob over the same leaf no
  // longer takes its value from the dot beside it.
  const padEl = lamaGraph({}).components.l.ui.find(u => u.ui == 'xypad')
  const press = elBinds(padEl)[2]?.name

  const held = async (pitch, on = 1) => {
    const e = new Engine({rate: RATE})
    // No glide, or half a second of the run is spent travelling
    await e.load(lamaGraph({mix: 0, pitch, [press]: on, glide: 0, fall: 0,
      vibrato: 0, drift: 0}))
    return e.run(400)[0]
  }

  check(!!press, 'the pad binds a press', press ?? 'nothing')

  // The pad's axis, at its ends, off the PORT it drives: what the surface
  // spans is that port's range, and the `bipolar` switch that used to decide
  // it is gone (see audio/XYPad.js)
  const x = lamaGraph({}).components.l.data.graph.components.pad?.inputs?.x
  const ends = [x?.min ?? 0, x?.max ?? 1]

  // The fundamental, by AUTOCORRELATION, over a range wide enough for any
  // tuning of the axis.  findFreq is no use here -- its span is a fraction of a
  // guess, so it wants to know the answer already -- and a harmonic-grid score
  // cannot tell an octave down from the truth, because every harmonic of f0 is
  // one of f0/2 as well.
  //
  // A FOF voice is a grain struck once a cycle, so its period is the one thing
  // about it that is unambiguous. The FIRST lag to reach the top is what is
  // taken, since a periodic signal correlates just as well at twice its period.
  const pitch = out => {
    const from = 30000, len = 8192
    const loLag = Math.round(RATE / 400), hiLag = Math.round(RATE / 15)
    const r = []
    let top = 0

    for (let lag = loLag; lag <= hiLag; lag++) {
      let a = 0
      for (let i = from; i < from + len; i++) a += out[i] * out[i + lag]
      r.push(a)
      if (top < a) top = a
    }

    for (let i = 0; i < r.length; i++)
      if (top * 0.9 < r[i]) return RATE / (loLag + i)

    return 0
  }

  const lo = await held(ends[0])
  const hi = await held(ends[1])

  check(pitch(lo) * 1.4 < pitch(hi), 'the pad plays a pitch, low end to high',
    `${pitch(lo).toFixed(0)}Hz to ${pitch(hi).toFixed(0)}Hz`)

  // Which is what says the GATE is the pad's and not something else's: with
  // no press and no note there is nothing to hear at all
  const off = await held(0, 0)
  check(peak(off) < 0.001 && peak(lo) > 0.01,
    'and with nothing pressed it is silent',
    `${peak(off).toFixed(4)} against ${peak(lo).toFixed(3)} held`)
}


done('fof')
