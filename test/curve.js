// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// portScale is what every knob and MIDI mapping maps through, so unifying it
// with the DSP's curve has to leave it alone.  Compares the new implementation
// against the old one, verbatim, over every port config in the codebase.
//
//   node test/curve.js
import {curve, posOf, valueAt} from '../src/engine/portCurve.js'
import * as neu from '../src/engine/portScale.js'

// ---- the previous portScale.js, kept here as the reference ----------------
const oStep = cfg => cfg.step || 0.000001
const oLo   = cfg => cfg.min  || 0
const oHi   = cfg => cfg.max  || 1

const oRound = (cfg, value) =>
  cfg.step == undefined ? value : Math.round(value / oStep(cfg)) * oStep(cfg)

const oClamp = (cfg, value) =>
  oRound(cfg, Math.max(oLo(cfg), Math.min(oHi(cfg), value ?? 0)))

function oToPercent(cfg, value) {
  const min = oLo(cfg), max = oHi(cfg)
  value = Math.max(min, Math.min(max, value))

  if (cfg.scale == 'log') {
    const sMin = min + 1
    return (Math.log2(value + 1) - Math.log2(sMin)) / Math.log2((max + 1) / sMin)
  }

  if (cfg.scale == 'ratio') {
    const lMin = Math.log(min)
    return (Math.log(value) - lMin) / (Math.log(max) - lMin)
  }

  return (value - min) / (max - min)
}

function oFromPercent(cfg, percent) {
  const min = oLo(cfg), max = oHi(cfg)
  let value

  if (cfg.scale == 'log') {
    const sMin = min + 1
    value = sMin * Math.pow(2, percent * Math.log2((max + 1) / sMin)) - 1

  } else if (cfg.scale == 'ratio') {
    const lMin = Math.log(min)
    value = Math.exp(lMin + percent * (Math.log(max) - lMin))

  } else value = percent * (max - min) + min

  return oClamp(cfg, value)
}

// ---- every port config that actually exists ------------------------------
globalThis.sampleRate = 48000
const R = (await import('./.work/engine/ComponentRegistry.js')).default

const configs = []
for (const [name, klass] of Object.entries(R)) {
  const cfg = klass?.config
  for (const [port, p] of Object.entries(cfg?.inputs ?? {})) {
    if (p.type == 'enum' || p.min == undefined && p.max == undefined) continue
    configs.push({id: `${name}.${port}`, cfg: p})
  }
}
// plus synthetic edge cases
for (const [id, cfg] of Object.entries({
  'synth.ratio':      {min: 1 / 32, max: 32, scale: 'ratio'},
  'synth.ratioMin0':  {min: 0, max: 100, scale: 'ratio'},
  'synth.ratioNeg':   {min: -5, max: 5, scale: 'ratio'},
  'synth.logMin0':    {min: 0, max: 8, scale: 'log'},
  'synth.maxZero':    {min: -60, max: 0},
  'synth.maxZeroLog': {min: -60, max: 0, scale: 'log'},
  'synth.degenerate': {min: 5, max: 5},
  'synth.stepped':    {min: 0, max: 10, step: 0.5},
  'synth.lin':        {min: 0, max: 1, scale: 'lin'},
})) configs.push({id, cfg})

let diffs = 0, worstP = 0, worstV = 0, changed = []

for (const {id, cfg} of configs) {
  const min = cfg.min ?? 0, max = cfg.max ?? 1
  let dp = 0, dv = 0

  for (let k = 0; k <= 200; k++) {
    const p = k / 200
    const value = min + (max - min) * p

    const a = oToPercent(cfg, value), b = neu.toPercent(cfg, value)
    if (isFinite(a) || isFinite(b)) dp = Math.max(dp, Math.abs(a - b) || 0)

    const c = oFromPercent(cfg, p), d = neu.fromPercent(cfg, p)
    if (isFinite(c) || isFinite(d)) dv = Math.max(dv, Math.abs(c - d) || 0)
  }

  worstP = Math.max(worstP, dp)
  worstV = Math.max(worstV, dv)

  // 1e-9 of a position, or a relative 1e-9 of the range, is float noise
  const tolV = 1e-9 * Math.max(1, Math.abs(max - min))
  if (1e-9 < dp || tolV < dv) {changed.push({id, dp, dv}); diffs++}
}

console.log(`${configs.length} port configs compared against the old portScale`)
console.log(`  worst position difference ${worstP.toExponential(2)}`)
console.log(`  worst value difference    ${worstV.toExponential(2)}`)

if (changed.length) {
  console.log(`\n${changed.length} config(s) changed:`)
  for (const c of changed)
    console.log(`  ${c.id.padEnd(24)} pos ${c.dp.toExponential(2)}` +
      `  value ${c.dv.toExponential(2)}`)
}

// ---- the DSP must agree with the control, which was the point -------------
console.log('\nDSP curve vs control curve (geometric ports):')
for (const id of ['synth.ratio', 'synth.logMin0']) {
  const cfg = configs.find(c => c.id == id).cfg
  const c   = curve(cfg)
  let worst = 0
  for (let k = 0; k <= 200; k++) {
    const pos = k / 200
    const viaCurve   = valueAt(c, pos)
    const viaControl = neu.fromPercent(cfg, pos)
    worst = Math.max(worst, Math.abs(viaCurve - viaControl) /
      Math.max(1e-9, Math.abs(viaControl)))
  }
  console.log(`  ${id.padEnd(24)} max rel diff ${worst.toExponential(2)}`)
}

// ---- the DSP's two forms of its own curve must agree ----------------------
// `_buildBlockScaler` inlines the arithmetic `_buildScaler` calls per sample.
// That duplication is the optimization, so this is what keeps it honest.
const {default: BufferEngine} = await import('./.work/engine/BufferEngine.js')

const be   = new BufferEngine({voices: []})
const src  = new Float32Array(128)
const dst  = new Float32Array(128)
for (let i = 0; i < 128; i++) src[i] = -1.5 + 3 * i / 127   // past both clamps

let worstS = 0
const drifted = []

// Every mode, and for offset every depth: raw and scale ignore `mod`, so the
// pairs that repeat cost a rebuild and nothing else.  A value away from the
// default too, since scale's whole span is where the control is set.
const CASES = []
for (const modMode of [undefined, 'raw', 'offset', 'scale'])
  for (const mod of [undefined, 1, 0.5, -1])
    CASES.push({modMode, mod})

for (const {id, cfg} of configs)
  for (const {modMode, mod} of CASES)
    for (const at of [0, 0.4]) {
      const value = neu.fromPercent(cfg, at)
      const c = {...cfg, mod, modMode, value}
      const {one, block} = be._scaler(c)

      dst.fill(0)
      block(dst, src)

      // fround because `block` writes into the port's Float32Array while `one`
      // hands back an f64 -- the engine rounds both, so the test must too.
      let worst = 0
      for (let i = 0; i < 128; i++) {
        const want = Math.fround(one(src[i]))
        const rel  = Math.abs(want - dst[i]) / Math.max(1e-12, Math.abs(want))
        if (worst < rel) worst = rel
      }

      worstS = Math.max(worstS, worst)
      if (1e-12 < worst)
        drifted.push(`${id} mode=${modMode} mod=${mod} at=${at} ` +
          `rel ${worst.toExponential(2)}`)
    }

console.log(`\nblock scaler vs per-sample scaler over ${configs.length} configs:`)
console.log(`  worst relative difference ${worstS.toExponential(2)}`)
for (const d of drifted) console.log(`  DRIFTED  ${d}`)

// The ports the unification deliberately changes: a declared `max: 0` was read
// as a max of 1 by the old `cfg.max || 0`, so their ranges were simply wrong.
// Anything else moving is a regression.
const EXPECTED = new Set(['Compressor.thresh', 'synth.maxZero',
  'synth.maxZeroLog'])

process.exitCode = drifted.length ||
  changed.some(c => !EXPECTED.has(c.id)) ? 1 : 0
