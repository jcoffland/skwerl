// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// FM-4: four operators and the matrix between them, in one component.
//
// The point of it being one component is the ordering, so that is what is
// tested hardest: every link closes on the previous SAMPLE.  Patched out of
// oscillators the same matrix is a graph full of cycles, and a cycle costs a
// whole block wherever the compiler cuts it -- 128 samples, most of a cycle at
// a few hundred Hz.  The feedback check below is against BOTH references, so it
// says which one the component is rather than only that it makes a sound.
//
//   node test/fm4.js        (regenerate test/.work first: test/build.sh)
import {readFileSync} from 'fs'
import {join, dirname} from 'path'
import {fileURLToPath} from 'url'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const here = dirname(fileURLToPath(import.meta.url))
await installGlobals()

const {default: AudioComponent} = await import(join(WORK, 'engine/AudioComponent.js'))

const RATE = 48000, TAU = Math.PI * 2, LEN = 1 << 15
const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

const eq = (name, got, want) =>
  check(name, got === want, got === want ? `${got}` : `${want} -> ${got}`)


async function play(inputs, note = 36, blocks = 400) {
  const e = new Engine({rate: RATE})
  await e.load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      fm:   {type: 'FM4', x: 2, y: 0,
        inputs: Object.fromEntries(
          Object.entries(inputs).map(([k, v]) => [k, {value: v}]))},
      out:  {type: 'AudioOut', x: 8, y: 0},
    },
    connections: [con('midi', 'note', 'fm', 'note'),
      con('fm', 'audio', 'out', 'audio')],
  })

  return e.run(blocks, {0: en => en.noteOn(note, 1)})[0]
}

const mag = (s, f) => {
  let re = 0, im = 0
  const w = TAU * f / RATE
  for (let i = 0; i < s.length; i++) {
    const win = 0.5 - 0.5 * Math.cos(TAU * i / s.length)
    re += s[i] * win * Math.cos(w * i)
    im -= s[i] * win * Math.sin(w * i)
  }
  return Math.hypot(re, im)
}

// Harmonics of f0, in dB below the loudest
const parts = (x, f0, n = 12) => {
  const seg = x.subarray(1 << 14, (1 << 14) + LEN)
  const m = []
  for (let k = 1; k <= n; k++) m.push(mag(seg, k * f0))
  const pk = Math.max(...m)
  return m.map(v => 20 * Math.log10(v / pk))
}

const F36 = 440 * Math.pow(2, (36 - 69) / 12)     // 65.406 Hz


console.log('the face')
{
  const face = JSON.parse(readFileSync(join(here, '../src/faces/FM4.json'), 'utf8'))
  const cfg  = AudioComponent.getConfig('FM4')
  const bad  = []

  for (const el of face.ui) {
    const name = el.input ?? el.output
    if (!name) continue        // a label names nothing
    if (!(el.input ? cfg.inputs[name] : cfg.outputs[name])) bad.push(name)
  }

  check('every element names a port that exists', !bad.length,
    bad.join(', ') || `${face.ui.length} elements`)

  // ...and the other way: a control with no way to reach it is a control
  // nobody can set (the matrix is 20 cells, so this is worth counting)
  const drawn = new Set(face.ui.map(el => el.input).filter(Boolean))
  const missing = Object.keys(cfg.inputs)
    .filter(p => !drawn.has(p) && p != 'note' && p != 'ext')

  check('every control is on the face', !missing.length,
    missing.join(', ') || `${drawn.size} drawn`)
}


console.log('\nnothing in the matrix')
{
  const db = parts(await play({}), F36)
  check('one operator alone is a sine', db.slice(1).every(v => v < -60),
    db.slice(1, 5).map(v => v.toFixed(0)).join(' '))
}


console.log('\none cell')
{
  // B at 2:1 into A.  Sidebands at f0(1 +- 2k), so the odd harmonics -- and
  // the depth follows the cell, which is what a matrix number means.
  const soft = parts(await play({ratio1: 2, m0b: 100, k: 1}), F36)
  const hard = parts(await play({ratio1: 2, m0b: 400, k: 1}), F36)

  check('a cell makes sidebands', -40 < soft[2], `${soft[2].toFixed(1)} dB`)
  check('...on the odd harmonics only', soft[1] < -60 && soft[3] < -60,
    `2nd ${soft[1].toFixed(0)}, 4th ${soft[3].toFixed(0)}`)
  check('...and a bigger cell makes more', soft[2] < hard[2] - 6,
    `${soft[2].toFixed(1)} -> ${hard[2].toFixed(1)} dB`)

  // K multiplies the whole grid, so 4x the cell and 4x K land together
  const viaK = parts(await play({ratio1: 2, m0b: 100, k: 4}), F36)
  check('K scales the grid', Math.abs(viaK[2] - hard[2]) < 0.5,
    `cell ${hard[2].toFixed(2)} vs K ${viaK[2].toFixed(2)}`)
}


console.log('\nthe same settings at another pitch')
{
  // The deviation follows the modulator's frequency, so the TIMBRE does not
  // move with the note.  A fixed number of Hz would make the top octave a sine.
  const set = {ratio1: 2, m0b: 200, k: 1}
  const lo  = parts(await play(set, 36), F36)
  const hi  = parts(await play(set, 48), F36 * 2)

  let worst = 0
  for (let k = 0; k < 8; k++)
    if (-45 < lo[k] || -45 < hi[k]) worst = Math.max(worst, Math.abs(lo[k] - hi[k]))

  check('an octave up is the same timbre', worst < 1.5, `${worst.toFixed(2)} dB`)
}


console.log('\nfeedback, which is why this is one component')
{
  // A into itself.  The oracle is the recurrence a real FM operator has -- the
  // previous SAMPLE -- against the one a patched matrix is stuck with, the
  // previous block.  They are wildly different spectra, so this says which.
  //
  // The reference takes its depth as cell/999 and not as a round 0.5, because
  // feedback FM at this depth is genuinely touchy: 0.5 against 0.5005 moves the
  // second harmonic 5dB.  An oracle a thousandth away from the thing it is
  // judging would be measuring that instead.
  const CELL = 500
  const beta = CELL / 999
  const got  = parts(await play({m0a: CELL, k: 1, fm: 1}), F36)

  // Advance THEN sample, which is the order an operator runs in: `delay` counts
  // back from the output that drives the advance, so 1 is the previous sample.
  const ref = delay => {
    const hist = new Float64Array(1 << 16)
    const buf  = new Float32Array(1 << 16)
    let ph = 0

    for (let n = 0; n < buf.length; n++) {
      const back = delay <= n ? hist[n - delay] : 0
      ph = ph + (F36 + beta * F36 * back) / RATE
      ph -= Math.floor(ph)
      buf[n] = hist[n] = Math.sin(TAU * ph)
    }

    return parts(buf, F36)
  }

  const one = ref(1), blk = ref(128)
  const dist = a => {
    let d = 0, n = 0
    for (let k = 0; k < 8; k++) {
      if (a[k] < -55 && got[k] < -55) continue
      d += Math.abs(a[k] - got[k]); n++
    }
    return d / n
  }

  const dOne = dist(one), dBlk = dist(blk)
  check('the loop closes on the previous SAMPLE', dOne < 1.5,
    `${dOne.toFixed(2)} dB from the 1-sample reference`)
  check('...and not on the previous block', 6 < dBlk,
    `${dBlk.toFixed(2)} dB from the 1-block reference`)
}


console.log('\nthe FM switch')
{
  // For ONE modulator the two are the same model -- integrating a sine gives a
  // cosine, so they differ only by the modulator's phase and the MAGNITUDE
  // spectrum is identical.  That is why a single-operator recording cannot say
  // which a synth uses, and why this checks the waveform instead.
  //
  // With the CARRIER high enough that no sideband folds through DC.  Where they
  // do fold, a reflected one lands on top of another and the sum depends on
  // exactly the modulator phase these two differ by -- so the magnitudes part
  // company there for a reason that is not the arithmetic.
  const set = {ratio0: 8, ratio1: 1, m0b: 400, k: 2}
  const dbP = parts(await play({...set, fm: 0}), F36)
  const dbF = parts(await play({...set, fm: 1}), F36)

  let worst = 0
  for (let k = 0; k < 8; k++)
    if (-45 < dbP[k] || -45 < dbF[k]) worst = Math.max(worst, Math.abs(dbP[k] - dbF[k]))

  check('one modulator: the same magnitude spectrum', worst < 1.5,
    `${worst.toFixed(2)} dB`)

  // ...and the waveforms are NOT the same, which is where the difference lives
  const wP = await play({...set, fm: 0}, 36, 200)
  const wF = await play({...set, fm: 1}, 36, 200)
  let d = 0, n = 0
  for (let i = 1 << 13; i < 1 << 14; i++) {d += (wP[i] - wF[i]) ** 2; n++}
  check('...but not the same waveform', 0.01 < Math.sqrt(d / n),
    `rms difference ${Math.sqrt(d / n).toFixed(3)}`)

  // A cascade is where the magnitudes part company too
  const casc = {ratio1: 2, ratio2: 4, m0b: 400, m1c: 400, k: 2}
  const cP = parts(await play({...casc, fm: 0}), F36)
  const cF = parts(await play({...casc, fm: 1}), F36)
  let cw = 0
  for (let k = 0; k < 8; k++)
    if (-45 < cP[k] || -45 < cF[k]) cw = Math.max(cw, Math.abs(cP[k] - cF[k]))

  check('a cascade tells them apart', 3 < cw, `${cw.toFixed(1)} dB`)
}


console.log('\nthe external column')
{
  // Noise spreads the carrier into a skirt rather than adding partials, so the
  // measure is how much of the energy is still IN the carrier -- a harmonic
  // grid cannot see a continuum.
  //
  // And it takes real depth.  White noise integrates into a phase random walk
  // of a few thousandths of a cycle, so a cell that is plenty between two
  // operators does almost nothing here (0.49 against 0.50 below).  Which is
  // why a noise source for this wants a low-pass in front of it.
  const noise = async inputs => {
    const e = new Engine({rate: RATE})
    await e.load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        n:    {type: 'Noise', x: 0, y: 2},
        fm:   {type: 'FM4', x: 2, y: 0, inputs: Object.fromEntries(
          Object.entries(inputs).map(([k, v]) => [k, {value: v}]))},
        out:  {type: 'AudioOut', x: 8, y: 0},
      },
      connections: [con('midi', 'note', 'fm', 'note'),
        con('n', 'audio', 'fm', 'ext'), con('fm', 'audio', 'out', 'audio')],
    })

    const seg = e.run(400, {0: en => en.noteOn(36, 1)})[0]
      .subarray(1 << 14, (1 << 14) + LEN)
    let r = 0
    for (const v of seg) r += v * v

    // 1 would be a pure tone if the window did not halve it, so 0.5 is `all of
    // it in the carrier`
    return (mag(seg, F36) / (seg.length / 2)) / (Math.sqrt(r / seg.length) * Math.SQRT2)
  }

  const off = await noise({m0x: 0, k: 1})
  const on  = await noise({m0x: 999, k: 10})

  check('with the column down the tone is clean', 0.48 < off, off.toFixed(3))
  check('...and noise through `x` spreads it', on < 0.2,
    `${off.toFixed(3)} -> ${on.toFixed(3)}`)
}


console.log('\nmoving a control mid-note')
{
  // A click is a sample-to-sample jump far bigger than the waveform's own
  // slope, so the measure is the worst step around the change against the
  // worst step while nothing is moving.  Nothing about "sounds smooth" needs
  // to be taken on trust.
  const BLK = 128
  const jump = async (port, from, to) => {
    const e = new Engine({rate: RATE})
    await e.load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        fm:   {type: 'FM4', x: 2, y: 0, inputs: {
          ratio1: {value: 2}, m0b: {value: 400}, k: {value: 4},
          [port]: {value: from}}},
        out:  {type: 'AudioOut', x: 8, y: 0},
      },
      connections: [con('midi', 'note', 'fm', 'note'),
        con('fm', 'audio', 'out', 'audio')],
    })

    const AT = 200
    const x = e.run(400, {0: en => en.noteOn(36, 1),
      [AT]: en => en.setValue('fm', port, to)})[0]

    // The change lands on a block boundary, so the click is ONE known sample.
    // Comparing windows either side measures the waveform's own slope instead,
    // which is much larger and hides it.
    const at = AT * BLK
    const step = Math.abs(x[at] - x[at - 1])

    let w = 0
    for (let i = at - 960; i < at - 1; i++)
      w = Math.max(w, Math.abs(x[i + 1] - x[i]))

    return {step, normal: w}
  }

  for (const [port, from, to] of [
    ['m0b', 0, 999], ['k', 1, 20], ['mod1', 1, 0], ['out0', 1, 0],
  ]) {
    const r = await jump(port, from, to)
    check(`${port} moves without a step`, r.step <= r.normal,
      `step at the change ${r.step.toFixed(4)}, ` +
      `biggest before it ${r.normal.toFixed(4)}`)
  }
}


console.log('\nlevels')
{
  const quiet = await play({out0: 0})
  let peak = 0
  for (const v of quiet.subarray(1 << 14)) peak = Math.max(peak, Math.abs(v))
  check('an operator at zero out is silent', peak < 1e-6, `${peak}`)

  const both = await play({ratio1: 2, out1: 1})
  const db   = parts(both, F36)
  check('a second operator at level is heard', -12 < db[1],
    `2nd ${db[1].toFixed(1)} dB`)
}


done('fm4')
