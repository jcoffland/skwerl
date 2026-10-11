// PM-6: six operators on the DX7's algorithms, playing preset documents.
//
//   node test/pm6.js        (regenerate test/.work first: test/build.sh)
//
// The engine is msfa's arithmetic, so a check that re-runs that arithmetic
// proves nothing.  The oracles here come from elsewhere: the carriers of each
// algorithm off the DX7's own chart, sideband levels from Bessel functions,
// and levels in dB worked out by hand from the published tables (noted at each
// check).  Every preset is built in code.
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: PM6}  = await import(join(WORK, 'audio/PM6.js'))
const {initPreset}    = await import(join(WORK, 'algo/SyxFile.js'))
const {algoGraph, algoLayout} = await import(join(WORK, 'ui/pm6Algo.js'))

const RATE = 48000, BLOCK = 128, TAU = 2 * Math.PI
const db = r => 20 * Math.log10(r)
const hz = key => 440 * 2 ** ((key - 69) / 12)


// A preset: INIT VOICE with `fn` applied to it
function preset(fn) {
  const v = initPreset()
  fn?.(v)
  return v
}

// A PM-6's data with a bank per preset, each file resolved as MediaResolve
// hands it over, the first bank on show
const doc = presets => ({banks: presets.map(() => ({src: 'x'})), bank: 0,
  _banks: presets.map(p => ({_presets: [p]}))})

// Every operator at the given levels, OP1 first
const levels = (v, ls) => ls.forEach((l, i) => v.ops[i].level = l)


// `secs` of one voice playing `key`, gate high from sample `at` and released
// at `off` seconds if given.  `presets` are the banks; `pick` drives the bank
// input when it is not null.  Returns channel 0 and whether the engine's voice
// was still live at the end.
function play(presets, {key = 69, vel = 1, secs = 0.5, at = 0, off, pick = null,
  bright = 0, data = doc(presets)} = {}) {
  const ctx = {voices: [{active: true}], rate: RATE, invRate: 1 / RATE}
  const pm  = new PM6(ctx)
  pm.onEdit({data})

  const blocks = Math.ceil(secs * RATE / BLOCK)
  const note   = [0, 1, 2, 3].map(() => new Float32Array(BLOCK))
  const inputs = {note: [note], bright: [bright],
    bank: Object.assign([new Float32Array(BLOCK).fill(pick ?? 0)],
      {connected: pick != null})}
  const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
  const res = new Float32Array(blocks * BLOCK)
  const end = off == null ? Infinity : Math.round(off * RATE)

  note[1].fill(hz(key))
  note[2].fill(vel)

  for (let b = 0; b < blocks; b++) {
    for (let s = 0; s < BLOCK; s++) {
      const n = b * BLOCK + s
      note[0][s] = at <= n && n < end ? 1 : 0
    }
    ctx.voices[0].live = false
    pm.process(inputs, {audio: [out]}, ctx)
    res.set(out[0], b * BLOCK)
  }

  return {x: res, live: ctx.voices[0].live}
}


// Magnitude at `f`, Hann-windowed over `x` from `from` seconds for `len`
function mag(x, f, from = 0.25, len = 8192) {
  const a = Math.round(from * RATE)
  let re = 0, im = 0
  for (let i = 0; i < len; i++) {
    const w = (0.5 - 0.5 * Math.cos(TAU * i / len)) * x[a + i]
    re += w * Math.cos(TAU * f * i / RATE)
    im -= w * Math.sin(TAU * f * i / RATE)
  }
  return 2 * Math.hypot(re, im) / (len / 2)      // a sine's amplitude
}

const peak = (x, from, to) => {
  let m = 0
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++)
    m = Math.max(m, Math.abs(x[i]))
  return m
}


// Bessel J_n by its series, enough terms for an index under 4
function bessel(n, x) {
  let s = 0, f = 1
  for (let k = 1; k <= n; k++) f *= k
  let fk = 1
  for (let k = 0; k < 30; k++) {
    if (k) fk *= k
    let fnk = f
    for (let j = n + 1; j <= n + k; j++) fnk *= j
    s += (k % 2 ? -1 : 1) * (x / 2) ** (2 * k + n) / (fk * fnk)
  }
  return s
}


console.log('one carrier')
{
  // INIT VOICE: OP1 alone on algorithm 1, every level 99.  Full level is a gain
  // of 2 out of the EG (msfa: level 3840 microsteps over 14 doublings), and
  // PM-6 puts that at an eighth: 0.25.
  const {x} = play([preset()])
  const a = mag(x, 440)
  check('a sine at the key', Math.abs(a - 0.25) < 0.005, a.toFixed(4))
  check('nothing at its octave', mag(x, 880) < 1e-3,
    mag(x, 880).toExponential(1))
}


console.log('the carriers of each algorithm, from the DX7 chart')
{
  const CARRIERS = [[1, 3], [1, 3], [1, 4], [1, 4], [1, 3, 5], [1, 3, 5],
    [1, 3], [1, 3], [1, 3], [1, 4], [1, 4], [1, 3], [1, 3], [1, 3], [1, 3],
    [1], [1], [1], [1, 4, 5], [1, 2, 4], [1, 2, 4, 5], [1, 3, 4, 5],
    [1, 2, 4, 5], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5], [1, 2, 4], [1, 2, 4],
    [1, 3, 6], [1, 2, 3, 5], [1, 2, 3, 6], [1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5, 6]]

  const bad = []
  for (let alg = 1; alg <= 32; alg++)
    for (let op = 0; op < 6; op++) {
      // One operator up, the rest silent: it is heard only if it is a carrier
      const v = preset(v => {
        v.algorithm = alg
        levels(v, [0, 0, 0, 0, 0, 0])
        v.ops[op].level = 99
      })
      const heard = 0.1 < peak(play([v], {secs: 0.1}).x, 0.05, 0.1)
      if (heard != CARRIERS[alg - 1].includes(op + 1))
        bad.push(`${alg}:OP${op + 1}`)
    }
  check('every algorithm', !bad.length, bad.join(' '))

  // ...and every modulator modulates: everything up, then that one down.  Up,
  // because a modulator feeding a silent modulator is heard by nobody.
  const deaf = []
  for (let alg = 1; alg <= 32; alg++) {
    const base = preset(v => {
      v.algorithm = alg
      levels(v, [1, 2, 3, 4, 5, 6].map(o =>
        CARRIERS[alg - 1].includes(o) ? 99 : 70))
    })
    const ref = play([base], {secs: 0.1}).x

    for (let op = 0; op < 6; op++) {
      if (CARRIERS[alg - 1].includes(op + 1)) continue
      const v = structuredClone(base)
      v.ops[op].level = 0
      const x = play([v], {secs: 0.1}).x
      let d = 0
      for (let i = 2400; i < 4800; i++) d = Math.max(d, Math.abs(x[i] - ref[i]))
      if (d < 0.01) deaf.push(`${alg}:OP${op + 1}`)
    }
  }
  check('every modulator reaches a carrier', !deaf.length, deaf.join(' '))

  // ...and the face draws the same: its carriers are the chart's, and no two
  // operators share a place
  const drawn = [], stacked = []
  for (let alg = 1; alg <= 32; alg++) {
    const g = algoGraph(alg), lay = algoLayout(alg)
    const lit = [1, 2, 3, 4, 5, 6].filter(op => g.carrier[op])
    if (lit.join() != CARRIERS[alg - 1].join()) drawn.push(alg)
    const at = new Set([1, 2, 3, 4, 5, 6].map(op =>
      lay.row[op] + ',' + lay.col[op]))
    if (at.size < 6) stacked.push(alg)
  }
  check('the diagram lights the chart\'s carriers', !drawn.length,
    drawn.join(' '))
  check('...and overlaps nothing', !stacked.length, stacked.join(' '))
}


console.log('a modulator, against Bessel')
{
  // OP2 into OP1 on algorithm 1, OP2 FIXED at 100Hz (coarse 2 = 10^2) so the
  // sidebands land apart from each other around a 440Hz carrier.  OP2 at
  // level 70: 63 << 6 + 98 << 5 - 4256 = 2912 microsteps, a gain of
  // 2^(2912/256 - 14), and a gain of 1 swings a whole cycle, so the index is
  // that times 2 pi.
  const v = preset(v => {
    v.ops[1].level = 70
    Object.assign(v.ops[1], {fixed: true, coarse: 2, fine: 0})
  })
  const I = TAU * 2 ** (2912 / 256 - 14)
  const {x} = play([v])

  const c = mag(x, 440)
  const errs = [1, 2, 3].map(n => {
    const want = Math.abs(bessel(n, I) / bessel(0, I))
    const up   = mag(x, 440 + 100 * n) / c
    const down = mag(x, 440 - 100 * n) / c
    return Math.max(Math.abs(db(up / want)), Math.abs(db(down / want)))
  })
  check(`sidebands 1-3 at index ${I.toFixed(3)}`, Math.max(...errs) < 0.3,
    errs.map(e => e.toFixed(2) + 'dB').join(' '))
}


console.log('levels')
{
  const sustain = v => mag(play([v], {secs: 0.6}).x, 440, 0.4)

  // L3 50 against 99: scaleOut 78 >> 1 = 39 against 63 >> 1... 127 >> 1 = 63,
  // 24 steps of 64 microsteps, 6 doublings
  const full = sustain(preset())
  const half = sustain(preset(v => v.ops[0].eg.levels[2] = 50))
  check('EG level 50 is 36.1dB down', Math.abs(db(half / full) + 36.12) < 0.2,
    db(half / full).toFixed(2))

  // Output level 80 against 99: 108 against 127, 19 x 32 microsteps
  const ol = sustain(preset(v => v.ops[0].level = 80))
  const want = -19 * 32 / 256 * db(2)
  check('output level 80', Math.abs(db(ol / full) - want) < 0.2,
    `${db(ol / full).toFixed(2)} want ${want.toFixed(2)}`)

  // Velocity sensitivity 7: velocity 127 adds 224 microsteps, 64 takes 448
  const sens = preset(v => v.ops[0].velSens = 7)
  const hard = mag(play([sens], {vel: 1}).x, 440)
  const soft = mag(play([sens], {vel: 64 / 127}).x, 440)
  check('velocity 127 against 64', Math.abs(db(hard / soft) - 15.80) < 0.2,
    db(hard / soft).toFixed(2))

  // Right depth 30, -lin, break point C3: key 96 is 40 past it plus the
  // 17-key offset, group 13, 13 x 30 x 329 >> 12 = 31 units down
  const sc = preset(v => Object.assign(v.ops[0].scale.right,
    {depth: 30, curve: '-lin'}))
  const lo = mag(play([sc], {key: 48}).x, hz(48))
  const hi = mag(play([sc], {key: 96}).x, hz(96))
  check('level scaling at key 96', Math.abs(db(hi / lo) + 31 * 32 / 256 *
    db(2)) < 0.3, db(hi / lo).toFixed(2))

  // Bright raises only the modulator: the Bessel ratio moves, the carrier's
  // level with no modulator does not
  const mod = preset(v => {v.ops[1].level = 60; v.ops[1].fixed = true
    v.ops[1].coarse = 2})
  const r = b => {const x = play([mod], {bright: b}).x
    return mag(x, 540) / mag(x, 440)}
  check('bright widens a modulator', r(0) * 1.5 < r(8), `${r(0).toFixed(3)} ` +
    `-> ${r(8).toFixed(3)}`)
  const solo = mag(play([preset()], {bright: 8}).x, 440)
  check('...and leaves a carrier', Math.abs(solo - full) < 1e-3,
    solo.toFixed(4))
}


console.log('envelope')
{
  // A slow attack is slower; a release ends the voice, then it is not live
  const fast = play([preset()], {secs: 0.05}).x
  const slow = play([preset(v => v.ops[0].eg.rates[0] = 50)], {secs: 0.05}).x
  check('rate 99 attacks in under 5ms', 0.2 < peak(fast, 0.004, 0.005),
    peak(fast, 0.004, 0.005).toFixed(3))
  check('rate 50 is still rising at 50ms', peak(slow, 0.045, 0.05) < 0.2,
    peak(slow, 0.045, 0.05).toFixed(3))

  const rel = preset(v => v.ops[0].eg.rates[3] = 70)
  const held = play([rel], {secs: 0.3})
  const gone = play([rel], {secs: 2, off: 0.2})
  check('live while held', held.live)
  check('released, decayed', peak(gone.x, 1.9, 2) < 1e-4,
    peak(gone.x, 1.9, 2).toExponential(1))
  check('...and no longer live', !gone.live)

  // A note starts on its own sample, not on a tick
  const late = play([preset()], {secs: 0.01, at: 37}).x
  let before = 0
  for (let i = 0; i < 37; i++) before = Math.max(before, Math.abs(late[i]))
  check('silent before its sample', !before)
  check('sounding after it', 0 < peak(late, 38 / RATE, 120 / RATE))
}


console.log('pitch')
{
  // The strongest bin in a coarse sweep, refined
  const pitchOf = x => {
    let best = 0, bf = 0
    for (let f = 50; f < 4000; f *= 1.002) {
      const m = mag(x, f)
      if (best < m) {best = m; bf = f}
    }
    return bf
  }
  const near = (name, got, want, cents = 5) => check(name,
    Math.abs(1200 * Math.log2(got / want)) < cents, got.toFixed(1))

  near('coarse 2', pitchOf(play([preset(v => v.ops[0].coarse = 2)]).x), 880)
  near('coarse 0 is half', pitchOf(play([preset(v => v.ops[0].coarse = 0)]).x),
    220)
  near('fine 50', pitchOf(play([preset(v => v.ops[0].fine = 50)]).x), 660)
  near('transpose +12', pitchOf(play([preset(v => v.transpose = 12)]).x), 880)
  near('fixed 10^2.5', pitchOf(play([preset(v => Object.assign(v.ops[0],
    {fixed: true, coarse: 2, fine: 50}))]).x), 10 ** 2.5)

  // Detune +7 at A4 is about a cent a step (msfa, measured off a DX7)
  const up = pitchOf(play([preset(v => v.ops[0].detune = 7)]).x)
  check('detune +7 sharpens a few cents', 3 < 1200 * Math.log2(up / 440) &&
    1200 * Math.log2(up / 440) < 12, (1200 * Math.log2(up / 440)).toFixed(1))

  // A pitch EG rising an octave (level 82 is +32/32) and falling back.  Its
  // rates are real time and slow: 99 is 255/21.3 octaves a second, so the
  // octave takes ~84ms, and 50 brings it back at 41/21.3.
  const pe = preset(v => Object.assign(v.pitchEG,
    {rates: [99, 50, 99, 99], levels: [82, 50, 50, 50]}))
  const {x} = play([pe], {secs: 1.5})
  const at = (t, f) => mag(x, f, t, 1024)
  check('pitch EG goes up', at(0.08, 880) > 4 * at(0.08, 440))
  near('...and comes back to the key', pitchOf(x.subarray(RATE)), 440)
}


console.log('feedback')
{
  const fb = (f, level = 99) => play([preset(v => {
    v.algorithm = 32
    levels(v, [0, 0, 0, 0, 0, level])
    v.feedback = f
  })]).x

  const harm = x => [1, 2, 3, 4].map(k => mag(x, 440 * k))
  const h0 = harm(fb(0)), h5 = harm(fb(5)), h7 = harm(fb(7))
  check('no feedback, a sine', h0[1] / h0[0] < 1e-3)
  check('feedback grows harmonics', h5[1] / h5[0] < h7[1] / h7[0] &&
    0.1 < h5[1] / h5[0], `${(h5[1] / h5[0]).toFixed(3)} ` +
    `${(h7[1] / h7[0]).toFixed(3)}`)

  // Below the point where it turns to noise -- which at 7 and full level it
  // does, as on a DX7 -- the two-sample average keeps it periodic: nearly all
  // the energy between the first four harmonics is on them
  const tone = x => {
    let on = 0, off = 0
    for (let f = 220; f < 1980; f += 10) {
      const m = mag(x, f) ** 2
      if (Math.abs(f / 440 - Math.round(f / 440)) * 440 < 15) on += m
      else off += m
    }
    return off / on
  }
  check('feedback 5 at full level is a tone', tone(fb(5)) < 0.01,
    tone(fb(5)).toExponential(1))
  check('feedback 7 at level 85 is a tone', tone(fb(7, 85)) < 0.01,
    tone(fb(7, 85)).toExponential(1))
}


console.log('a new document, after a note')
{
  // OP2 a modulator holding its level through the release (L3 = L4, rate 0:
  // a long hold), the carrier done quickly.  Switched to algorithm 32, where
  // OP2 is a carrier: a voice whose note is over must not bring it back.
  const a = preset(v => {
    v.ops[1].level = 99
    Object.assign(v.ops[1].eg,
      {rates: [99, 99, 99, 0], levels: [99, 99, 99, 99]})
    v.ops[0].eg.rates[3] = 99
  })
  const b = preset(v => {v.algorithm = 32; levels(v, [99, 99, 99, 99, 99, 99])})

  const ctx = {voices: [{active: true}], rate: RATE, invRate: 1 / RATE}
  const pm  = new PM6(ctx)
  pm.onEdit({data: doc([a])})
  const note = [0, 1, 2, 3].map(() => new Float32Array(BLOCK))
  note[1].fill(440)
  note[2].fill(1)
  const inputs = {note: [note], bright: [0],
    bank: Object.assign([new Float32Array(BLOCK)], {connected: false})}
  const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
  const run = (blocks, gate) => {
    let m = 0
    for (let i = 0; i < blocks; i++) {
      note[0].fill(gate)
      ctx.voices[0].live = false
      pm.process(inputs, {audio: [out]}, ctx)
      for (const x of out[0]) m = Math.max(m, Math.abs(x))
    }
    return m
  }

  run(50, 1)
  run(400, 0)
  const tail = run(10, 0)
  pm.onEdit({data: doc([b])})
  const after = run(100, 0)
  check('the note is over', tail < 1e-4, tail.toExponential(1))
  check('a new document brings nothing back', after < 1e-4,
    after.toExponential(1))
  check('...and the voice is not live', !ctx.voices[0].live)

  // A note still RELEASING -- its carrier slow -- dies out on its own
  // document instead, over a few milliseconds
  const slow = structuredClone(a)
  slow.ops[0].eg.rates[3] = 30
  pm.onEdit({data: doc([slow])})
  run(50, 1)
  const ringing = run(40, 0)
  pm.onEdit({data: doc([b])})
  const dying = run(4, 0)
  const gone  = run(100, 0)
  check('a releasing note fades out', 1e-3 < ringing && dying <= ringing &&
    gone < 1e-4, `${ringing.toFixed(3)} ${dying.toFixed(3)} ${gone}`)
  check('...and is not live after', !ctx.voices[0].live)

  // A HELD note keeps the preset it started with through a switch, and takes
  // an EDIT of it at once.  Told apart by pitch, on plain sines so a zero
  // crossing is a cycle: `up` is an octave higher.
  const sine = preset()
  const up   = preset(v => v.ops[0].coarse = 2)
  const hz  = () => {
    let n = 0, last = out[0][0]
    for (let i = 0; i < 20; i++) {
      run(1, 1)
      for (const x of out[0]) {if (last < 0 && 0 <= x) n++; last = x}
    }
    return n * RATE / (20 * BLOCK)
  }
  run(50, 0)
  pm.onEdit({data: doc([sine])})
  run(50, 1)
  pm.onEdit({data: doc([up])})
  const kept = hz()
  pm.onEdit({data: {...doc([up]), _edit: 1}})
  const edited = hz()
  check('a held note keeps its preset through a switch',
    Math.abs(kept - 440) < 20, kept.toFixed(0))
  check('...and takes an edit of it', Math.abs(edited - 880) < 40,
    edited.toFixed(0))

  // A stamp counts once: the same one again, with another preset, is a switch
  pm.onEdit({data: {...doc([sine]), _edit: 1}})
  check('...once per stamp', Math.abs(hz() - 880) < 40)
  run(50, 0)
  run(2, 1)
  check('the switch plays from the next note', Math.abs(hz() - 440) < 20)
}


console.log('a bank')
{
  const a = preset()
  const b = preset(v => v.ops[0].coarse = 2)
  const pitch = x => mag(x, 880) < mag(x, 440) ? 440 : 880
  check('the preset on show', pitch(play([a, b]).x) == 440)
  check('the bank input picks', pitch(play([a, b], {pick: 0.75}).x) == 880)

  // A bank plays the preset it names in its file -- one of a DX7 dump's 32
  const file = {banks: [{src: 'x', preset: 1}], bank: 0,
    _banks: [{_presets: [a, b]}]}
  check('a bank plays the preset it names', pitch(play([], {data: file}).x) ==
    880)

  // ...and an audition plays on the bank on show, its first preset
  check('an audition plays on the bank on show',
    pitch(play([], {data: {...doc([a]), _presets: [b, a]}}).x) == 880)
}

done('pm6')
