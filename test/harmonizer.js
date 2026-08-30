// The Harmonizer, driven directly: one vowel in, a chord of shifted copies
// out, summed into the same voice.
//
// An ordinary effect -- mono in, mono out -- so what is measured is one
// output buffer holding several pitches at once.  Each is read with a DFT at
// the frequency it should be at, against a control run with that note taken
// out of the chord: a shifter's octave content and a neighbouring harmony
// note both land near where another note is expected, and only the difference
// between the two runs is that note.
//
//   test/build.sh && node test/harmonizer.js
import {installGlobals} from './harness.js'
import {driver}         from './driver.js'
import {dftMag, vowel, formantPeak, rms} from './measure.js'

const BLOCK  = 128
const RATE   = 48000
const F0     = 200
const BLOCKS = 400
const FROM   = 12288                // past PSOLA's prime and the tracker's fill
const LEN    = 16384

await installGlobals()
const {indexOf, SPAN, semisAt} = await import('../src/algo/harmony.js')

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(50)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// `notes` is {semitones: level}.  Gives back channel 0 of voice 0.
async function harmonize(notes, values = {}) {
  const d   = await driver('Harmonizer', values, {voices: 1})
  const src = vowel(BLOCKS * BLOCK, F0)
  const out = new Float32Array(BLOCKS * BLOCK)

  const bag = {}
  for (const [semis, level] of Object.entries(notes))
    bag[indexOf(+semis)] = level

  d.comp.onEdit({data: {notes: bag}})

  for (let b = 0; b < BLOCKS; b++) {
    for (let ch = 0; ch < 2; ch++)
      for (let s = 0; s < BLOCK; s++)
        d.inputs.audio[0][ch][s] = src[b * BLOCK + s]

    for (const voice of d.ctx.voices) voice.live = false
    d.comp.process(d.inputs, d.outputs, d.ctx)
    out.set(d.outputs.audio[0][0], b * BLOCK)
  }

  return out
}


const at = (buf, semis) =>
  dftMag(buf, FROM, LEN, F0 * Math.pow(2, semis / 12), RATE)

const semisOf = r => 12 * Math.log2(r)

console.log('Harmonizer')

// A major triad: unison, third, fifth -- all summed into one output
{
  const chord = {0: 1, 4: 1, 7: 1}
  const all   = await harmonize(chord)

  for (const semis of [0, 4, 7]) {
    const without = {...chord}
    delete without[semis]

    const got  = at(all, semis)
    const ctrl = at(await harmonize(without), semis)

    check(`${semis}st sounds, and only when it is in the chord`,
      4 * ctrl < got,
      `${got.toExponential(1)} vs ${ctrl.toExponential(1)} without`)
  }
}

// A note's level is its own
{
  const loud = await harmonize({0: 1, 7: 1})
  const soft = await harmonize({0: 1, 7: 0.5})
  const db   = 20 * Math.log10(at(soft, 7) / at(loud, 7))

  check('a note at half level is -6dB', Math.abs(db + 6) < 1.5,
    `${db.toFixed(2)}dB`)
}

// The unison is a copy of the singer, not a reconstruction of one
{
  const out  = await harmonize({0: 1})
  const src  = vowel(BLOCKS * BLOCK, F0)
  const base = formantPeak(src, FROM, LEN, F0)
  const got  = formantPeak(out, FROM, LEN, F0)

  check('a unison keeps the singer where they were',
    Math.abs(semisOf(got / base)) < 1, `${semisOf(got / base).toFixed(2)}st`)
}

// `follow` is the character control
{
  const base = formantPeak(vowel(BLOCKS * BLOCK, F0), FROM, LEN, F0)
  const keep = await harmonize({7: 1}, {follow: 0})
  const drag = await harmonize({7: 1}, {follow: 1})

  const up   = F0 * Math.pow(2, 7 / 12)
  const kept = semisOf(formantPeak(keep, FROM, LEN, up) / base)
  const drug = semisOf(formantPeak(drag, FROM, LEN, up) / base)

  check('follow 0 leaves the formants where they were',
    Math.abs(kept) < 1.5, `${kept.toFixed(2)}st`)
  check('follow 1 carries them up with the interval',
    Math.abs(drug - 7) < 1.5, `${drug.toFixed(2)}st`)
}

// `formant` on its own, against a unison, so only the envelope can move
{
  const base = formantPeak(vowel(BLOCKS * BLOCK, F0), FROM, LEN, F0)
  const out  = await harmonize({0: 1}, {formant: -5})
  const got  = semisOf(formantPeak(out, FROM, LEN, F0) / base)

  check('formant -5st moves the envelope alone',
    Math.abs(got + 5) < 1.5, `${got.toFixed(2)}st`)
}

// `level` is the whole harmony's
{
  const full = await harmonize({0: 1, 7: 1}, {level: 1})
  const half = await harmonize({0: 1, 7: 1}, {level: 0.5})
  const db   = 20 * Math.log10(rms(half, FROM, FROM + LEN) /
    rms(full, FROM, FROM + LEN))

  check('level 0.5 is -6dB', Math.abs(db + 6) < 0.5, `${db.toFixed(2)}dB`)
}

// An empty chord is silence, not a passthrough: nothing was asked for
{
  const out = await harmonize({})
  check('an empty chord sounds nothing',
    rms(out, FROM, FROM + LEN) < 1e-6)
}

// Nothing is capped: the editor's whole span drawn is the whole span heard.
//
// Asserted on the pipelines built rather than on the spectrum.  A chromatic
// cluster is the one chord a per-note DFT cannot read: every note has another
// note sitting on its harmonics -- 200Hz is the 2nd of the -12st note as well
// as the 1st of the unison -- so taking one out barely moves the bin, and a
// test that read that as "the note is missing" would be measuring the chord
// and not the component.
{
  const d   = await driver('Harmonizer', {}, {voices: 1})
  const src = vowel(40 * BLOCK, F0)
  const bag = {}

  for (let i = 0; i < SPAN; i++) bag[i] = 1
  d.comp.onEdit({data: {notes: bag}})

  for (let b = 0; b < 40; b++) {
    for (let ch = 0; ch < 2; ch++)
      for (let s = 0; s < BLOCK; s++)
        d.inputs.audio[0][ch][s] = src[b * BLOCK + s]
    for (const v of d.ctx.voices) v.live = false
    d.comp.process(d.inputs, d.outputs, d.ctx)
  }

  check(`all ${SPAN} notes get a grain grid`,
    d.comp.chord.length == SPAN && d.comp.notes[0].length == SPAN,
    `${d.comp.chord.length} notes, ${d.comp.notes[0].length} grids`)

  check('...over ONE analysis per channel, shared',
    d.comp.an[0].length == 2 &&
    d.comp.notes[0].every(n => n[0].an === d.comp.an[0][0]))
}

// ...and a big chord is louder than a small one, which a cap would flatten
{
  const four = {}, all = {}
  for (let i = 0; i < 4; i++)    four[semisAt(i)] = 1
  for (let i = 0; i < SPAN; i++) all[semisAt(i)]  = 1

  const db = 20 * Math.log10(
    rms(await harmonize(all), FROM, FROM + LEN) /
    rms(await harmonize(four), FROM, FROM + LEN))

  check('37 notes are louder than 4', 3 < db, `${db.toFixed(1)}dB`)
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
