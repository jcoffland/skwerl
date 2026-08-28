// Auto Tune, driven directly.  The output pitch is traced with the same YIN
// tracker the component detects with -- verified against synthetic truth in
// pitchtrack.js -- but BAND-LIMITED around the expected note: a wide-open
// tracker reads a shifter's faint octave content as pitch, and the 300c
// "wobble" that shows up is the measurement's, not the audio's.  Vibrato
// checks also keep the note inside one semitone: a vibrato straddling a snap
// boundary makes the target itself alternate, which is real autotune warble
// and not a settling failure.
//
//   test/build.sh && node test/autotune.js
import {readFileSync}  from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'
import {driver}         from './driver.js'
import {dftMag, cents}  from './measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

await installGlobals()
const {default: PitchTracker} =
  await import(join(here, '.work/algo/PitchTracker.js'))
const {BYPASS} = await import(join(here, '.work/algo/quantize.js'))

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


const saw = ph => {
  let x = 0
  for (let k = 1; k <= 24; k++) x += Math.sin(2 * Math.PI * k * (ph % 1)) / k
  return x * 0.5
}

// A steady note, stateless in (b, s) -- the driver feeds channels separately
const tone = f => (ch, s, b) => saw((b * BLOCK + s) * f / RATE)

// ±30c vibrato at 5.5Hz on 222Hz: inside the A semitone, top to bottom
const vib = (ch, s, b) => {
  const t = (b * BLOCK + s) / RATE
  return saw((222 * t - 222 * 0.0175 *
    Math.cos(2 * Math.PI * 5.5 * t) / (2 * Math.PI * 5.5)) % 1)
}

// A wobble of `depth` cents at `rate` Hz around `f0`, as an integrated phase
const wobble = (f0, depth, rate) => {
  const dev = f0 * (2 ** (depth / 1200) - 1) / (2 * Math.PI * rate)
  return (ch, s, b) => {
    const t = (b * BLOCK + s) / RATE
    return saw((f0 * t - dev * Math.cos(2 * Math.PI * rate * t)) % 1)
  }
}

// The boundary between A3 and A#3: a quarter tone up from 220
const EDGE = 220 * 2 ** (1 / 24)


// Strongest harmonic series on a ±120c grid around `want`, settled half only
function combF0(x, want) {
  const from = x.length >> 1
  let best = 0, bestF = want

  for (let c = -120; c <= 120; c += 2) {
    const f = want * 2 ** (c / 1200)
    let e = 0
    for (let k = 1; k * f < 5000 && k <= 8; k++)
      e += dftMag(x, from, x.length - from, k * f)
    if (best < e) {best = e; bestF = f}
  }
  return bestF
}


// Pitch trace of the settled tail: centre and vibrato depth, in cents
function trace(x, lo, hi) {
  const t     = new PitchTracker(RATE, lo, hi)
  const notes = []

  for (let b = 0; b * BLOCK < x.length; b++) {
    t.push(x.subarray(b * BLOCK, (b + 1) * BLOCK))
    if (40000 < b * BLOCK && t.freq)
      notes.push(69 + 12 * Math.log2(t.freq / 440))
  }

  const mean  = notes.reduce((a, b) => a + b, 0) / notes.length
  const depth = Math.sqrt(
    notes.reduce((a, n) => a + (n - mean) ** 2, 0) / notes.length)
  return {center: 440 * 2 ** ((mean - 69) / 12), depth: depth * 100 * Math.SQRT2}
}


const rms = (x, from = 0) => {
  let s = 0
  for (let i = from; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / (x.length - from))
}


console.log('\nAuto Tune: a flat note lands on the scale, in every mode')
for (const mode of ['psola', 'stft', 'pvdr']) {
  // 225Hz sits 39c above A3; chromatic pulls it down to 220
  const d = await driver('AutoTune', {mode})
  const [L] = d.run(500, tone(225))
  const c = cents(combF0(L, 220), 220)

  // The dry saw's rms is 0.445 whatever its pitch
  const dB = 20 * Math.log10(rms(L, L.length >> 1) / 0.445)
  check(`${mode}: 225Hz -> 220Hz`, Math.abs(c) <= 5, `${c.toFixed(1)}c`)
  check(`${mode}: level survives`, -5 <= dB && dB <= 1, `${dB.toFixed(1)}dB`)
}


console.log('\nAuto Tune: what is already right is left alone')
{
  const d = await driver('AutoTune')
  const [L] = d.run(500, tone(233.08))
  const c = cents(combF0(L, 233.08), 233.08)
  check('A#3 stays A#3', Math.abs(c) <= 5, `${c.toFixed(1)}c`)

  const d2 = await driver('AutoTune', {amount: 0})
  const [L2] = d2.run(500, tone(225))
  const c2 = cents(combF0(L2, 225), 225)
  check('amount 0 is a passthrough', Math.abs(c2) <= 5, `${c2.toFixed(1)}c`)
}


console.log('\nAuto Tune: the scale and root steer the snap')
{
  // C4 is not in D major; its nearest degree is C#4
  const d = await driver('AutoTune', {scale: 'Major', root: 2})
  const [L] = d.run(500, tone(261.63))
  const c = cents(combF0(L, 277.18), 277.18)
  check('C4 -> C#4 in D major', Math.abs(c) <= 5, `${c.toFixed(1)}c`)
}


console.log('\nAuto Tune: a wired target overrides the scale')
{
  const d = await driver('AutoTune')
  d.inputs.target.connected = true
  d.inputs.target[0].fill(261.63)
  const [L] = d.run(500, tone(225))
  const c = cents(combF0(L, 261.63), 261.63)
  check('225Hz hard-tuned to C4', Math.abs(c) <= 5, `${c.toFixed(1)}c`)
}


console.log('\nAuto Tune: retune is the character knob')
{
  const hard = await driver('AutoTune', {retune: 0.001})
  const slow = await driver('AutoTune', {retune: 0.12})
  const h = trace(hard.run(700, vib)[0], 150, 350)
  const s = trace(slow.run(700, vib)[0], 150, 350)

  // The detector's ~27ms group delay leaves some of a 5.5Hz vibrato behind
  // even at instant retune -- the correction chases the wiggle one frame
  // late.  Real hard-tune behaves the same way; what matters is the gap to
  // the slow setting.
  check('hard retune flattens vibrato', h.depth <= 15,
    `${h.depth.toFixed(0)}c of 30c`)
  check('hard retune centres the note', Math.abs(cents(h.center, 220)) <= 3,
    `${h.center.toFixed(1)}Hz`)
  check('slow retune spares vibrato', 15 <= s.depth,
    `${s.depth.toFixed(0)}c of 30c`)
  check('slow retune still centres it', Math.abs(cents(s.center, 220)) <= 5,
    `${s.center.toFixed(1)}Hz`)
}


console.log('\nAuto Tune: the target is sticky on a snap boundary')
{
  // ±15c at 4Hz right on the A/A# boundary: whichever degree is nearest
  // alternates all the way through the note
  const w     = wobble(EDGE, 15, 4)
  const loose = await driver('AutoTune', {lock: 0, hold: 0})
  const tight = await driver('AutoTune')            // 20c, held 20ms
  const l = trace(loose.run(700, w)[0], 150, 350)
  const t = trace(tight.run(700, w)[0], 150, 350)

  // Which of the two it holds is whichever the note started nearest, so the
  // centre is checked against both
  const onDegree = Math.min(Math.abs(cents(t.center, 220)),
    Math.abs(cents(t.center, 220 * 2 ** (1 / 12))))

  check('unlocked, the target flips', 50 <= l.depth, `${l.depth.toFixed(0)}c`)
  check('lock keeps the one it has', t.depth <= 20, `${t.depth.toFixed(0)}c`)
  check('and keeps it in tune', onDegree <= 8, `${onDegree.toFixed(1)}c off`)

  // ±40c clears any lock worth setting, so what is left is the dwell: a 4Hz
  // wobble is on the far side for 125ms and never holds a win for 200
  const wide = wobble(EDGE, 40, 4)
  const brief = await driver('AutoTune', {lock: 0, hold: 0})
  const dwell = await driver('AutoTune', {lock: 0, hold: 0.2})
  const b = trace(brief.run(700, wide)[0], 150, 350)
  const h = trace(dwell.run(700, wide)[0], 150, 350)

  check('no hold, the target flips', 50 <= b.depth, `${b.depth.toFixed(0)}c`)
  check('hold outlasts the wobble', h.depth <= 45, `${h.depth.toFixed(0)}c`)
}


console.log('\nAuto Tune: center separates the note from its vibrato')
{
  const hard = await driver('AutoTune', {retune: 0.001, center: 0.3})
  const h = trace(hard.run(700, vib)[0], 150, 350)
  check('vibrato survives a hard retune', 25 <= h.depth,
    `${h.depth.toFixed(0)}c of 30c`)
  check('the note is still centred', Math.abs(cents(h.center, 220)) <= 5,
    `${h.center.toFixed(1)}Hz`)

  // ±60c on the boundary is wider than any lock can hold: only a target taken
  // from the centre stays put, and a hard retune then lands the note on it
  const w = wobble(EDGE, 60, 5.5)
  const inst = await driver('AutoTune', {retune: 0.001})
  const ctr  = await driver('AutoTune', {retune: 0.001, center: 0.3})
  const i = trace(inst.run(700, w)[0], 150, 350)
  const c = trace(ctr.run(700, w)[0], 150, 350)
  const up = 220 * 2 ** (1 / 12)

  check('a wide vibrato drags an instant target',
    25 <= Math.abs(cents(i.center, up)), `${i.center.toFixed(1)}Hz`)
  check('center holds it on one degree',
    Math.abs(cents(c.center, up)) <= 10, `${c.center.toFixed(1)}Hz`)
}


// 0% cannot reach 0c: the shift is built from a pitch the detector read ~12ms
// before the audio PSOLA is applying it to (see PitchTracker), so a 5.5Hz
// vibrato leaves 2*30c*sin(pi*5.5*0.012) = 11c of itself behind whatever the
// depth says.  The same delay is what stops a hard retune flattening one.
console.log('\nAuto Tune: vibrato scales what center separated')
for (const [depth, lo, hi] of [[0, 0, 14], [1, 22, 38], [2, 45, 75]]) {
  const d = await driver('AutoTune',
    {retune: 0.001, center: 0.3, vibrato: depth})
  const t = trace(d.run(700, vib)[0], 150, 350)

  check(`vibrato ${100 * depth}% of a 30c wiggle`,
    lo <= t.depth && t.depth <= hi, `${t.depth.toFixed(0)}c`)
}


console.log('\nAuto Tune: flex spares what is between two degrees')
{
  // 45c above A3 is 5c from the boundary: nine tenths of the way out
  const near = 220 * 2 ** (10 / 1200)
  const far  = 220 * 2 ** (45 / 1200)

  const d1 = await driver('AutoTune', {flex: 1})
  const c1 = cents(combF0(d1.run(500, tone(far))[0], far), far)
  check('a drift is left where it is', Math.abs(c1) <= 10, `${c1.toFixed(1)}c`)

  const d2 = await driver('AutoTune', {flex: 1})
  const c2 = cents(combF0(d2.run(500, tone(near))[0], 220), 220)
  check('what is near a degree still lands', Math.abs(c2) <= 6,
    `${c2.toFixed(1)}c`)

  const d3 = await driver('AutoTune')
  const c3 = cents(combF0(d3.run(500, tone(far))[0], 220), 220)
  check('no flex corrects it all the way', Math.abs(c3) <= 5,
    `${c3.toFixed(1)}c`)
}


console.log('\nAuto Tune: a bypassed degree is a target that is left alone')
{
  const notes = new Array(12).fill(1)
  notes[9] = BYPASS                         // A, where 225Hz would land

  const d = await driver('AutoTune', {scale: 'Custom'})
  d.comp.onEdit({data: {notes}})
  const c = cents(combF0(d.run(500, tone(225))[0], 225), 225)
  check('225Hz stays 225Hz', Math.abs(c) <= 5, `${c.toFixed(1)}c`)

  notes[9] = 1
  const d2 = await driver('AutoTune', {scale: 'Custom'})
  d2.comp.onEdit({data: {notes}})
  const c2 = cents(combF0(d2.run(500, tone(225))[0], 220), 220)
  check('in scale, it snaps again', Math.abs(c2) <= 5, `${c2.toFixed(1)}c`)
}


console.log('\nAuto Tune: transpose and the tuning reference move the grid')
{
  const d = await driver('AutoTune', {transpose: 7})
  const up = 220 * 2 ** (7 / 12)
  const c = cents(combF0(d.run(500, tone(220))[0], up), up)
  check('220Hz up a fifth', Math.abs(c) <= 5, `${c.toFixed(1)}c`)

  // A=432 puts the A below 220 at 216, which is 32c down
  const d2 = await driver('AutoTune', {ref: 432})
  const c2 = cents(combF0(d2.run(500, tone(220))[0], 216), 216)
  check('A=432 pulls 220Hz to 216Hz', Math.abs(c2) <= 5, `${c2.toFixed(1)}c`)
}


console.log('\nAuto Tune: track says how periodic is pitched')
{
  let seed = 7
  const noisy = (ch, s, b) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return saw((b * BLOCK + s) * 225 / RATE) + (seed / 0x3fffffff - 1) * 0.35
  }

  const heard = async track => {
    const d = await driver('AutoTune', {track})
    let n = 0
    d.run(400, noisy, () => {if (d.outputs.detect[0][0]) n++})
    return n
  }

  const strict = await heard(0.05)
  const loose  = await heard(0.9)
  check('strict hears little of it', strict <= 40, `${strict}/400 blocks`)
  check('loose hears it', 300 <= loose, `${loose}/400 blocks`)
}


console.log('\nAuto Tune: one detector, both channels')
{
  const d = await driver('AutoTune')
  const [L, R] = d.run(400, vib)
  let maxD = 0
  for (let i = 0; i < L.length; i++)
    maxD = Math.max(maxD, Math.abs(L[i] - R[i]))
  check('identical channels stay identical', !maxD, `${maxD}`)
}


console.log('\nAuto Tune: every element explains itself')
{
  const work = p => import(join(here, '.work', p))

  const {default: AutoTune} = await work('audio/AutoTune.js')
  const {normalizeConfig}   = await work('engine/portConfig.js')
  const {elHelp}            = await work('components/uiElement.js')
  const {renderMarkdown}    = await work('algo/markdown.js')
  const {parseHelp}         = await import(join(here, '../src/help/parse.js'))
  const {splitRef}          = await work('engine/helpRef.js')

  // What the elements ask for, answered from the file itself -- the same
  // lookup the UI does (see src/help/index.js), with one file to look in
  const file = parseHelp(
    readFileSync(join(here, '../src/help/en/AutoTune.md'), 'utf8'))

  // The port dots the worker adds are elements too, so normalize first.  The
  // type is what says which file answers for it, and buildConfig is what
  // usually puts it there (see helpWho).
  const comp = normalizeConfig({...AutoTune.config, type: 'AutoTune'})

  const text = el => {
    for (const c of elHelp(comp, el)) {
      if (c.text != undefined) return c.text
      const t = file[splitRef(c.ref).key]
      if (t != undefined) return t
    }
  }
  const name = el => el.label ?? el.input ?? el.output ?? el.state ?? el.ui
  const bare = comp.ui.filter(el => !text(el))

  check('component help', !!file[''])
  check(`all ${comp.ui.length} face elements`, !bare.length,
    bare.map(name).join(' '))

  // Markdown that renders to nothing is help that is not there
  const empty = comp.ui.filter(el =>
    renderMarkdown(text(el), true).length < 40)
  check('none of it renders empty', !empty.length, empty.map(name).join(' '))
}


console.log('\nAuto Tune: unvoiced audio passes untouched')
{
  const d = await driver('AutoTune')
  let seed = 1
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return (seed / 0x3fffffff - 1) * 0.2
  }
  const [L] = d.run(400, noise)
  const level = rms(L, 10000) / 0.1155

  check('noise keeps its level', 0.9 < level && level < 1.1, level.toFixed(2))
  check('no pitch is reported', !d.outputs.freq[0][BLOCK - 1])
  check('output finite', L.every(Number.isFinite))
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
