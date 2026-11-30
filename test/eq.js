// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// EQ: that the curve the view draws is the filter that runs, and that
// everything around the bands -- the idle skip, shift, drive, mix -- leaves the
// signal alone when it is supposed to.
//
// The response is measured with a sine per point (see driver.response): a
// noise-driven bin is Rayleigh distributed and reads several dB off, which is
// enough to hide a band completely.
//
//   test/build.sh && node test/eq.js
import {readFileSync} from 'fs'
import {join, dirname} from 'path'
import {fileURLToPath} from 'url'
import {driver, response} from './lib/driver.js'
import {peak, finite, dftMag} from './lib/measure.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const BLOCK = 128
const RATE  = 48000

// The driver builds components directly, so nothing has attached the FFT's WASM
// -- and the EQ holds two of them
const FFT = (await import(join(WORK, 'algo/FFT.js'))).default
FFT.attach(await WebAssembly.compile(readFileSync(join(WORK, 'algo/pffft.wasm'))))

const {bandParams, bandDb} = await import(join(WORK, 'algo/svfMag.js'))
const {eqSnapshot, eqPorts, eqDefaults, eqMerge} =
  await import(join(WORK, 'engine/eqFile.js'))
const {eqCurve} = await import(join(WORK, 'engine/eqCurve.js'))
const {DROP_COMP, DROPPABLE} = await import(join(WORK, 'engine/mediaDrop.js'))
const {default: PRESETS, FLAT} = await import(join(WORK, 'engine/eqPresets.js'))
const {buildConfig} = await import(join(WORK, 'engine/strips.js'))
const {configFor}   = await import(join(WORK, 'engine/faces.js'))
const {bandHue, bandCount} = await import(join(WORK, 'algo/eqBands.js'))
const {helpRef} = await import(join(WORK, 'engine/helpRef.js'))

// Every band off but one, so a measurement is that band alone.  `n` is how many
// the component has, which is not always eight (see the EQ4 section).
const one = (type, freq, res = 1, gain = 0, rest = {}, n = 8) => {
  const v = {...rest, type0: type, freq0: freq, res0: res, gain0: gain}
  for (let i = 1; i < n; i++) v[`type${i}`] = 'off'
  return v
}

const allOff = () => {
  const v = {}
  for (let i = 0; i < 8; i++) v[`type${i}`] = 'off'
  return v
}

const sine = f => (ch, s, b) => Math.sin(2 * Math.PI * f * (b * BLOCK + s) / RATE)


console.log('\nEQ: every band off is a wire')
{
  const d   = await driver('EQ', allOff())
  const out = d.run(40, sine(500))
  let worst = 0

  // The input the driver fed, rebuilt: what the output has to equal exactly
  for (let i = 0; i < out[0].length; i++) {
    const want = Math.sin(2 * Math.PI * 500 * i / RATE)
    worst = Math.max(worst, Math.abs(out[0][i] - Math.fround(want)))
  }

  check('output is the input, sample for sample', !worst, `max ${worst}`)
  check('finite', finite(out))
}


console.log('\nEQ: a gain band at 0dB is transparent')
{
  // Not the idle path -- the driver's ports carry no `constant` flag, so these
  // bands all run.  An RBJ bell at 0dB is unity, and has to measure as one.
  for (const f of [50, 200, 1000, 5000, 15000]) {
    const db = await response('EQ', {}, f)
    check(`defaults at ${String(f).padStart(5)}Hz`, Math.abs(db) < 0.02,
      `${db.toFixed(4)}dB`)
  }
}


console.log('\nEQ: the idle skip is transparent')
{
  // The same 0dB -> +12dB move twice: once where the band was SKIPPED until it
  // happened, and once where it ran at unity throughout.  A skip that is
  // audible is a skip these two disagree about -- there is nothing else the
  // flag changes, and a bound on the step alone cannot tell a click from the
  // ramp it is supposed to be riding.
  const run = async marked => {
    const d = await driver('EQ', one('bell', 1000, 1, 0))

    // What the engine reports on a port nothing is modulating, and so what
    // decides whether the band is skipped at all
    if (marked) {
      for (const port of ['trim', 'mix', 'shift'])
        d.inputs[port].constant = true
      for (let i = 0; i < 8; i++)
        for (const row of ['freq', 'res', 'gain'])
          d.inputs[`${row}${i}`].constant = true
    }

    return d.run(200, sine(1000), b => {if (b == 100) d.set('gain0', 12)})
  }

  const skipped = await run(true)
  const always  = await run(false)
  const at      = 100 * BLOCK
  let worst = 0

  for (let i = 0; i < skipped[0].length; i++)
    worst = Math.max(worst, Math.abs(skipped[0][i] - always[0][i]))

  check('skipped and always-running agree', worst < 1e-12,
    `max ${worst.toExponential(2)}`)
  check('...and the band did come back', 1.5 < peak(skipped[0].subarray(at + 4000)),
    `peak ${peak(skipped[0].subarray(at + 4000)).toFixed(3)}`)
  check('finite', finite(skipped))
}


console.log('\nEQ: the drawn curve is the filter that runs')
{
  // Every type, at a frequency where the band is doing something, measured
  // against what svfMag draws for the same parameters
  const CASES = [
    ['bell',  1000, 1,   12], ['bell',  1000, 4,  -12], ['bell', 300, 0.7, 6],
    ['ls',     200, 1,   12], ['hs',    4000, 1,  -12], ['ls',   500, 1.5, -9],
    ['lp12',  1000, 1,    0], ['lp24',  1000, 2,    0], ['lp6',  800, 1,   0],
    ['hp12',   500, 1,    0], ['hp24',   500, 0.7,  0], ['hp18', 300, 1,   0],
    ['bp',    1000, 2,    0], ['notch', 1000, 4,    0], ['lp18', 2000, 1,  0],
  ]

  for (const [type, freq, res, gain] of CASES) {
    const p = bandParams(type, freq, res, gain)
    let worst = 0, at = 0

    // A null is a null: comparing dB at the bottom of a notch is comparing two
    // numbers that are both -Infinity in theory and numerical noise in fact
    const floor = db => Math.max(-60, db)

    for (const f of [80, 250, 700, freq, 2000, 6000, 12000]) {
      const got  = floor(await response('EQ', one(type, freq, res, gain), f))
      const want = floor(bandDb(p, f))
      const err  = Math.abs(got - want)
      if (worst < err) {worst = err; at = f}
    }

    check(`${type} ${freq}Hz res ${res} ${gain}dB`, worst < 0.2,
      `max ${worst.toFixed(3)}dB at ${at}Hz`)
  }
}


console.log('\nEQ: shift moves every band together')
{
  for (const [st, ratio] of [[12, 2], [-12, 0.5], [7, 2 ** (7 / 12)], [0, 1]]) {
    const v = one('bell', 1000, 4, 18, {shift: st})
    const want = bandDb(bandParams('bell', 1000 * ratio, 4, 18), 1000 * ratio)
    const got  = await response('EQ', v, 1000 * ratio)

    check(`${String(st).padStart(3)}st puts the peak at ${Math.round(1000 * ratio)}Hz`,
      Math.abs(got - want) < 0.3, `${got.toFixed(2)}dB want ${want.toFixed(2)}`)
  }

  // ...and the unshifted centre is no longer the peak
  const off = await response('EQ', one('bell', 1000, 4, 18, {shift: 12}), 1000)
  check('the old centre is left behind', off < 6, `${off.toFixed(2)}dB`)
}


console.log('\nEQ: shift is per voice')
{
  // What a voice stack under a key-tracked EQ comes to, and what the view has to
  // draw a line each for: one wire, a different value per voice, eight bands
  // moved by it.  `response` reads voice 0 alone, so this drives the component.
  const d = await driver('EQ', one('bell', 1000, 4, 18), {voices: 2})
  d.set('shift', 0, 0)
  d.set('shift', 12, 1)

  // 2kHz, where voice 1's band has moved to and voice 0's is an octave below
  const w = 2 * Math.PI * 2000 / RATE
  const top = [0, 0]

  for (let b = 0; b < 300; b++) {
    for (let vo = 0; vo < 2; vo++)
      for (let ch = 0; ch < 2; ch++)
        for (let s = 0; s < BLOCK; s++)
          d.inputs.audio[vo][ch][s] = Math.sin(w * (b * BLOCK + s))

    for (const v of d.ctx.voices) v.live = false
    d.comp.process(d.inputs, d.outputs, d.ctx)

    if (200 <= b)
      for (let vo = 0; vo < 2; vo++)
        top[vo] = Math.max(top[vo], peak(d.outputs.audio[vo][0]))
  }

  const db = top.map(p => 20 * Math.log10(p))

  check('the shifted voice is boosted at 2kHz', 17 < db[1],
    `${db[1].toFixed(2)}dB`)
  check('...and the unshifted one is not', db[0] < 3, `${db[0].toFixed(2)}dB`)
  check('so the two voices are different curves', 14 < db[1] - db[0],
    `${(db[1] - db[0]).toFixed(2)}dB apart`)
}


console.log('\nEQ: mix blends against the dry input')
{
  const V = one('bell', 1000, 4, 18)

  for (const [mix, want] of [[1, 18], [0, 0]]) {
    const db = await response('EQ', {...V, mix}, 1000)
    check(`mix ${mix} gives ${want}dB`, Math.abs(db - want) < 0.05,
      `${db.toFixed(3)}dB`)
  }

  // Half way is half the way in amplitude, not in dB: 1 + (10^(18/20) - 1)/2
  const half = 20 * Math.log10(1 + (Math.pow(10, 18 / 20) - 1) / 2)
  const got  = await response('EQ', {...V, mix: 0.5}, 1000)
  check(`mix 0.5 gives ${half.toFixed(2)}dB`, Math.abs(got - half) < 0.1,
    `${got.toFixed(3)}dB`)
}


console.log('\nEQ: trim is a plain gain in dB, both ways')
{
  // What the knob says is what it does, at every level: nothing here saturates,
  // so the same dB comes back whatever goes in
  for (const db of [-24, -12, -6, -1, 0, 1, 6, 12, 24, 34])
    for (const amp of [0.01, 1.0]) {
      const d = await driver('EQ', {...allOff(), trim: db})
      const w = 2 * Math.PI * 1000 / RATE
      const out = d.run(64, (ch, s, b) => amp * Math.sin(w * (b * BLOCK + s)))
      const got = 20 * Math.log10(peak(out[0].subarray(4096)) / amp)

      check(`${String(db).padStart(3)}dB at ${amp} in`, Math.abs(got - db) < 0.05,
        `${got.toFixed(3)}dB`)
    }

  const at0 = await response('EQ', {...allOff(), trim: 0}, 1000)
  check('0dB is exactly transparent', !at0, `${at0}dB`)
}


console.log('\nEQ: a band can be assigned to one component of the pair')
{
  // Two tones at the same frequency: one centred, one hard out of phase.  In
  // the M/S basis one is pure mid and the other pure side; in L/R one is both
  // channels and the other is the two channels opposed.  So a band on one
  // component has to move that component and leave the other EXACTLY alone.
  const V = one('bell', 1000, 4, 18)
  const w = 2 * Math.PI * 1000 / RATE

  // The pair a `pan` feeds, and how to read one component back out of it
  const feed = pan => (ch, s, b) =>
    (pan == 'b' && ch ? -1 : 1) * Math.sin(w * (b * BLOCK + s))

  const readOut = (basis, comp) => (L, R, i) => basis == 'ms'
    ? (comp == 'b' ? (L[i] - R[i]) / 2 : (L[i] + R[i]) / 2)
    : (comp == 'b' ? R[i] : L[i])

  const at = async (basis, dom, pan) => {
    const d = await driver('EQ', {...V, basis, dom0: dom})
    const [L, R] = d.run(256, feed(pan))
    const read = readOut(basis, pan)

    const got = new Float32Array(L.length)
    for (let i = 0; i < L.length; i++) got[i] = read(L, R, i)

    const ref = new Float32Array(Array.from({length: 8192 + 16384},
      (_, i) => Math.sin(w * i)))

    // Full scale either way: L = R = sin has a mid of sin, and L = -R = sin a
    // side of sin, so a component is never the half its 1/2 in the encode
    // makes it look
    return 20 * Math.log10(dftMag(got, 8192, 16384, 1000, RATE) /
      dftMag(ref, 8192, 16384, 1000, RATE) + 1e-30)
  }

  for (const basis of ['ms', 'lr'])
    for (const [dom, pan, want] of [
        ['both', 'a', 18], ['both', 'b', 18],
        ['a',    'a', 18], ['a',    'b',  0],
        ['b',    'a',  0], ['b',    'b', 18]]) {
      const got = await at(basis, dom, pan)

      check(`${basis} ${dom.padEnd(4)} on the ${dom == pan || dom == 'both'
        ? 'same' : 'other'} component: ${want}dB`,
        Math.abs(got - want) < 0.06, `${got.toFixed(3)}dB`)
    }

  // The other half of leaving it alone: what no band touched has to come back
  // through the rotation unchanged -- and the idle path has to make the same
  // trip, or an EQ with every band off stops being a wire
  for (const basis of ['ms', 'lr'])
    for (const dom of ['a', 'b'])
      for (const V2 of [one('bell', 1000, 4, 18), allOff()]) {
        const d = await driver('EQ', {...V2, basis, dom0: dom})
        const [L, R] = d.run(24, (ch, s, b) =>
          (ch ? 0.4 : 0.9) * Math.sin(w * (b * BLOCK + s)))

        // The component the band was NOT on
        const other = dom == 'a' ? 'b' : 'a'
        const read  = readOut(basis, other)
        const gain  = basis == 'ms'
          ? (other == 'b' ? (0.9 - 0.4) / 2 : (0.9 + 0.4) / 2)
          : (other == 'b' ? 0.4 : 0.9)

        let worst = 0

        for (let b = 0; b < 24; b++)
          for (let s = 0; s < BLOCK; s++) {
            const i = b * BLOCK + s
            worst = Math.max(worst,
              Math.abs(read(L, R, i) - gain * Math.sin(w * i)))
          }

        const bands = V2.type0 == 'off' ? 'idle' : 'one band'
        check(`${basis} ${dom} (${bands}): the other is untouched`,
          worst < 2e-6, `worst ${worst.toExponential(1)}`)
      }
}


console.log('\nEQ: bands on the pair pay nothing for the basis switch')
{
  // Filtering the mid and the side by the SAME curve is filtering L and R by
  // it, so an EQ whose bands are all on the pair must be bit-identical in
  // either basis -- no rotation, no round trip, no difference at all.
  const V = one('bell', 1000, 4, 18)
  const w = 2 * Math.PI * 1000 / RATE
  const play = async basis => {
    const d = await driver('EQ', {...V, basis})
    return d.run(24, (ch, s, b) =>
      (ch ? 0.4 : 0.9) * Math.sin(w * (b * BLOCK + s)))
  }

  const [aL, aR] = await play('lr')
  const [bL, bR] = await play('ms')
  let worst = 0

  for (let i = 0; i < aL.length; i++)
    worst = Math.max(worst, Math.abs(aL[i] - bL[i]), Math.abs(aR[i] - bR[i]))

  check('M/S with every band on the pair is bit-identical to L/R',
    worst == 0, `worst ${worst.toExponential(1)}`)
}


console.log('\nEQ: nothing saturates')
{
  // The tanh is gone, so a loud input plus a big trim comes out LOUD, not
  // clipped -- and clean.  h3 is the tell: the old drive stage put it at -10dB.
  //
  // On an exact DFT bin, or the answer is the window's and not the EQ's: 300Hz
  // is 102.4 cycles of a 16384 frame, and a rectangular window leaks that
  // across to the third harmonic at -57dB -- which reads as distortion that
  // is not there, and hides any real distortion above it.
  const LEN = 16384
  const F   = Math.round(300 * LEN / RATE) * RATE / LEN
  const d   = await driver('EQ', {...allOff(), trim: 12})
  const out = d.run(200, (ch, s, b) =>
    0.9 * Math.sin(2 * Math.PI * F * (b * BLOCK + s) / RATE))

  const top = peak(out[0].subarray(8192))
  const f1  = dftMag(out[0], 8192, LEN, F, RATE)
  const f3  = dftMag(out[0], 8192, LEN, 3 * F, RATE)
  const h3  = 20 * Math.log10(f3 / f1)

  check('a loud input is passed, not clipped', 3.5 < top, `peak ${top.toFixed(3)}`)
  check('...and stays clean', h3 < -100, `h3 ${h3.toFixed(0)}dB`)
  check('finite', finite(out))
}


console.log('\nEQ: eight bands at once')
{
  const v = {}
  for (let i = 0; i < 8; i++) v[`gain${i}`] = i & 1 ? -9 : 9

  const freqs = [60, 150, 350, 800, 1600, 3200, 6400, 12000]
  const types = ['ls', 'bell', 'bell', 'bell', 'bell', 'bell', 'bell', 'hs']
  const ps    = types.map((t, i) => bandParams(t, freqs[i], 1, v[`gain${i}`]))

  // The bands are in series, so the curve is the sum of them in dB
  let worst = 0, at = 0
  for (const f of [40, 100, 250, 600, 1200, 2400, 5000, 9000, 16000]) {
    const want = ps.reduce((s, p) => s + bandDb(p, f), 0)
    const got  = await response('EQ', v, f)
    const err  = Math.abs(got - want)
    if (worst < err) {worst = err; at = f}
  }

  check('the chain is its bands summed in dB', worst < 0.2,
    `max ${worst.toFixed(3)}dB at ${at}Hz`)
}


console.log('\nEQ settings: the file format round-trips')
{
  // The EQ keeps its settings in port values, so a save reads them and a load
  // puts them back -- no data subtree, and so none of the media mixins
  const comp  = buildConfig('EQ', {spectrum: true})
  // trim/mix/shift/basis, and type/dom/freq/res/gain each
  const PORTS = 4 + 5 * 8

  const snap  = eqSnapshot(comp)
  const pairs = eqPorts(snap, comp)

  check('every port is in the snapshot', pairs.length == PORTS,
    `${pairs.length} of ${PORTS}`)

  let same = true
  for (const [port, value] of pairs)
    if (comp.inputs[port].value !== value) same = false
  check('...and each comes back as it went in', same)

  // Defaults are read off the ports rather than copied, so Flat cannot drift
  check('the defaults are the ports\' own',
    eqPorts(eqDefaults(comp), comp).length == PORTS)

  // The half of a setting that makes it worth saving: an air shelf on the side
  // has to come back on the side, or it is a stereo shelf doing something the
  // setting never did
  comp.inputs.basis.value = 'ms'
  comp.inputs.dom0.value  = 'b'
  comp.inputs.type0.value = 'hs'

  const ms = eqPorts(eqSnapshot(comp), comp)
  const at = port => ms.find(([p]) => p == port)?.[1]

  check('a domain survives the round trip',
    at('basis') == 'ms' && at('dom0') == 'b', `${at('basis')} ${at('dom0')}`)

  // ...and a file written before domains existed lands on the pair, because
  // everything lands over the component's own defaults (see ui/eqApply.js)
  const old = eqSnapshot(comp)
  delete old.basis
  old.bands.forEach(b => delete b.dom)

  const back = eqPorts(eqMerge(eqDefaults(comp), old), comp)
  const was  = port => back.find(([p]) => p == port)?.[1]

  check('...and an older file comes back on the pair',
    was('basis') == 'lr' && was('dom0') == 'both', `${was('basis')} ${was('dom0')}`)
}


console.log('\nEQ settings: every preset lands in full')
{
  const comp = buildConfig('EQ', {spectrum: true})

  // Every port the EQ has, off the defaults rather than counted here: the
  // absolute number is pinned once by the round-trip check above, and a second
  // copy of it is a second thing to forget when a port is added.  Not circular
  // -- the presets are what is under test, and the defaults are read straight
  // off the ports.
  const PORTS = eqPorts(eqDefaults(comp), comp).length

  for (const [name, body] of Object.entries(PRESETS)) {
    // Exactly as the panel lands one: over the class's own defaults
    const pairs = eqPorts(eqMerge(eqDefaults(comp), body ?? {}), comp)
    const bad   = []

    for (const [port, value] of pairs) {
      const cfg = comp.inputs[port]
      if (cfg.type == 'enum') {
        if (!cfg.choices.includes(value)) bad.push(port)
      } else if (value < cfg.min || cfg.max < value) bad.push(port)
    }

    // Short of the full set means a value was silently dropped -- a typo in a
    // type name, or a band left out, neither of which says anything on screen
    check(`${name.padEnd(16)} ${pairs.length}/${PORTS} ports`,
      pairs.length == PORTS && !bad.length, bad.join(' '))
  }
}


console.log('\nEQ settings: a bad file cannot land a bad value')
{
  const comp = buildConfig('EQ', {spectrum: true})

  const junk = {
    eq: 1, trim: 999, mix: -5, shift: 'wat',
    bands: [
      {type: 'zzz', freq: 1e9, res: 0, gain: 500},
      {type: 'bell', freq: 440, res: 2, gain: 3},
      ...Array.from({length: 20}, () => ({type: 'bell', freq: 1000})),
    ],
  }

  const got = Object.fromEntries(eqPorts(junk, comp))

  check('an out-of-range number is clamped', got.trim == 34, `${got.trim}`)
  check('...at both ends', got.mix === 0, `${got.mix}`)
  check('a non-number is left alone', got.shift === undefined)
  check('an unknown filter type is left alone', got.type0 === undefined)
  check('...while its siblings still land', got.freq0 == 20000 &&
    got.res0 == 0.1 && got.gain0 == 24, `${got.freq0} ${got.res0} ${got.gain0}`)
  check('a good band lands', got.type1 == 'bell' && got.freq1 == 440)
  check('bands past the eighth are dropped', got.freq8 === undefined)
}


console.log('\nEQ settings: the curve a preview draws')
{
  const COLS = 160
  // Where a frequency lands along the curve, and the dB there
  const at = (c, f) => c.db[Math.round(Math.log(f / 20) / Math.log(1000) *
    (COLS - 1))]

  const bell = (freq, gain, rest = {}) => ({
    ...rest,
    bands: [{type: 'bell', freq, res: 4, gain}],
  })

  const flat = eqCurve({bands: [{type: 'off'}]}, COLS)
  check('a flat setting is a flat line', !flat.range && !flat.bands,
    `range ${flat.range}, ${flat.bands} bands`)

  const one = eqCurve(bell(1000, 12), COLS)
  check('a +12dB bell peaks at +12dB', Math.abs(one.range - 12) < 0.1,
    `${one.range.toFixed(2)}dB`)
  check('...at its own frequency', Math.abs(at(one, 1000) - 12) < 0.3,
    `${at(one, 1000).toFixed(2)}dB`)
  check('...and nowhere else', Math.abs(at(one, 100)) < 0.5 &&
    Math.abs(at(one, 10000)) < 0.5)

  // shift moves where every band IS, so the preview has to show it moved
  const up = eqCurve(bell(1000, 12, {shift: 12}), COLS)
  check('shift moves the curve', Math.abs(at(up, 2000) - 12) < 0.4,
    `${at(up, 2000).toFixed(2)}dB at 2kHz`)
  check('...and leaves the old centre', at(up, 1000) < 6,
    `${at(up, 1000).toFixed(2)}dB at 1kHz`)

  // A level is not a response
  const lvl = eqCurve({...bell(1000, 12), trim: 24, mix: 0.5}, COLS)
  check('trim and mix are not in it', Math.abs(lvl.range - one.range) < 1e-6)

  // A band this build cannot draw is left out rather than drawn as something
  // else -- a confidently wrong preview is worse than a band missing
  const bad = eqCurve({bands: [{type: 'zzz', freq: 1000, gain: 12},
    {type: 'bell', freq: 1000, res: 4, gain: 12}]}, COLS)
  check('an unknown type is left out', bad.bands == 1, `${bad.bands} bands`)
  check('...and the rest still draws', Math.abs(bad.range - 12) < 0.1,
    `${bad.range.toFixed(2)}dB`)
}


console.log('\nEQ settings: a file can be picked up and dropped')
{
  check('draggable at all', DROPPABLE.has('eq'))
  check('...and empty grid builds an EQ around one', DROP_COMP.eq == 'EQ')
}


console.log('\nEQ4: the same EQ with four bands')
{
  // configFor, not buildConfig: how big it is is LAYOUT and comes with the face
  const eq  = configFor('EQ')
  const eq4 = configFor('EQ4')

  check('four bands where the EQ has eight',
    bandCount(eq4.inputs) == 4 && bandCount(eq.inputs) == 8,
    `${bandCount(eq4.inputs)} of ${bandCount(eq.inputs)}`)
  check('...and half the width',
    eq4.layout.width * 2 == eq.layout.width,
    `${eq4.layout.width} of ${eq.layout.width}`)

  // Four bands over the SAME ramps, not the first four of eight: both ends of
  // both spreads have to land where the eight-band EQ's do, or it reads as half
  // an instrument rather than the whole of a smaller one
  check('the colors run from the same orange to the same pink',
    bandHue(0, 4) == bandHue(0, 8) && bandHue(3, 4) == bandHue(7, 8),
    `${bandHue(0, 4)} to ${bandHue(3, 4)}`)

  const def = (c, i) => c.inputs[`freq${i}`].default
  check('...and the defaults span the same range',
    def(eq4, 0) == def(eq, 0) && def(eq4, 3) == def(eq, 7),
    `${def(eq4, 0)}Hz to ${def(eq4, 3)}Hz`)
  check('...with the middle two between them and in order',
    def(eq4, 0) < def(eq4, 1) && def(eq4, 1) < def(eq4, 2) &&
    def(eq4, 2) < def(eq4, 3), `${def(eq4, 1)}Hz ${def(eq4, 2)}Hz`)
  check('...and a shelf at each end',
    eq4.inputs.type0.default == 'ls' && eq4.inputs.type3.default == 'hs')

  // The DSP is the EQ's, unchanged, so a band has to measure identically
  const at1k = await response('EQ4', one('bell', 1000, 4, 12, {}, 4), 1000)
  const was  = await response('EQ',  one('bell', 1000, 4, 12), 1000)
  check('a band is the band an EQ has', Math.abs(at1k - was) < 1e-9,
    `${at1k.toFixed(3)}dB`)

  // A setting is a LIST of bands, so the two share their files: how many a
  // component has is the component's business at both ends
  check('an EQ writes eight bands', eqSnapshot(eq).bands.length == 8)
  check('...and an EQ4 four', eqSnapshot(eq4).bands.length == 4)

  const PORTS = 4 + 5 * 4
  const land  = eqPorts(eqMerge(eqDefaults(eq4), eqSnapshot(eq)), eq4)
  check(`an EQ's settings land its first four bands on an EQ4`,
    land.length == PORTS, `${land.length} of ${PORTS} ports`)

  // Every preset still lands in full, the ones with more bands than this
  // component has included
  for (const [name, body] of Object.entries(PRESETS)) {
    const pairs = eqPorts(eqMerge(eqDefaults(eq4), body ?? {}), eq4)
    check(`${name.padEnd(16)} ${pairs.length}/${PORTS} ports`,
      pairs.length == PORTS)
  }

  // Documented once: the same ports and the same controls, so the same file
  check(`the help is the EQ's`, helpRef(eq4, 'input.freq') == 'EQ:input.freq',
    helpRef(eq4, 'input.freq'))
}


done('eq')
