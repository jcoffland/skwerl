// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// FamiTracker's files: a `.fti` instrument and a `.ftm` module, read for their
// 2A03 instruments, their sequences and their DPCM, and a `.fti` written back.
// Laid out as FamiTracker reads them (Dn-FamiTracker's CSeqInstrument,
// CInstrument2A03 and CFamiTrackerDoc::ReadBlock_*); see docs/NES_Instrument.md.
//
// What comes out is FamiTracker's own shape -- its note numbers, its settings,
// 1-based sample slots -- and `instOf` / `dmcOf` turn it into ours.

import {SEQS, instOf as cleanInst, presetOf} from './nesInst.js'
import {bytesToBase64, base64ToBytes} from './util.js'

const INST_2A03 = 1
// Instruments whose module block holds sequences and nothing else of their
// own, so one can be stepped over
const SEQ_ONLY = new Set([2, 6])    // VRC6, S5B

// FamiTracker counts notes from its C-0; MIDI's is 12 below that
export const FT_MIDI = 12

const text = new TextDecoder('latin1')


class Reader {
  constructor(bytes, at = 0, end = bytes.length) {
    this.b   = bytes
    this.v   = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.at  = at
    this.end = end
  }

  need(n) {
    if (this.end < this.at + n) throw new Error('file ends early')
  }

  u8() {
    this.need(1)
    return this.b[this.at++]
  }

  s8() {
    this.need(1)
    return this.v.getInt8(this.at++)
  }

  i32() {
    this.need(4)
    this.at += 4
    return this.v.getInt32(this.at - 4, true)
  }

  str(n) {
    this.need(n)
    return text.decode(this.b.subarray(this.at, this.at += n))
  }

  bytes(n) {
    this.need(n)
    return this.b.slice(this.at, this.at += n)
  }
}


// One DPCM assignment: FamiTracker's note, its 1-based sample slot (0 is
// none), the rate in the low nibble and the loop in the top bit, and the
// level it starts from (-1 leaves it)
const assignment = (note, sample, pitch, delta) =>
  ({note, sample, rate: pitch & 15, loop: !!(pitch & 0x80), delta})


// --- .fti -------------------------------------------------------------------
// {name, type, seqs: {vol, ...: {steps, loop, release, setting}}, dpcm:
// [assignment], samples: [{slot, name, bytes}]}
export function readFTI(bytes) {
  const r = new Reader(new Uint8Array(bytes))
  if (r.str(3) != 'FTI') throw new Error('not a FamiTracker instrument')

  const [maj, min] = r.str(3).split('.').map(Number)
  const version = maj * 10 + min
  if (!(20 <= version && version <= 25))
    throw new Error(`FamiTracker instrument version ${maj}.${min} not read`)

  const type = r.u8()
  const name = r.str(r.i32())
  if (type != INST_2A03 && type) throw new Error('not a 2A03 instrument')

  const seqs = {}
  const count = r.u8()

  for (let i = 0; i < count; i++) {
    if (r.u8() != 1) continue

    const n       = r.i32()
    const loop    = r.i32()
    const release = 20 < version ? r.i32() : -1
    const setting = 22 <= version ? r.i32() : 0
    const steps   = Array.from({length: n}, () => r.s8())
    if (i < SEQS.length) seqs[SEQS[i]] = {steps, loop, release, setting}
  }

  const dpcm = []
  for (let i = r.i32(); i--;) {
    const note = r.u8(), sample = r.u8(), pitch = r.u8()
    dpcm.push(assignment(note, sample, pitch, 24 <= version ? r.s8() : -1))
  }

  // A sample's index is 0-based where an assignment's slot is 1-based
  const samples = []
  for (let i = r.i32(); i--;) {
    const slot = r.i32() + 1
    const sname = r.str(r.i32())
    samples.push({slot, name: sname, bytes: r.bytes(r.i32())})
  }

  return {name, type: INST_2A03, seqs, dpcm, samples}
}


// --- .ftm -------------------------------------------------------------------
// {version, instruments: [{index, name, seqs, dpcm}], samples: [{slot, name,
// bytes}], skipped}: the 2A03 instruments in index order, each with its
// sequences resolved, and the module's DPCM samples.  `skipped` counts what
// was not a 2A03 instrument, or could not be stepped over.
export function readFTM(bytes) {
  const b = new Uint8Array(bytes)
  const r = new Reader(b)

  let head = r.str(18)
  if (head != 'FamiTracker Module') {
    r.at = 0
    head = r.str(21)
    if (head != 'Dn-FamiTracker Module')
      throw new Error('not a FamiTracker module')
  }

  const version = r.i32()
  if (version < 0x0420) throw new Error('FamiTracker module too old to read')

  const blocks = {}
  while (r.at + 3 <= b.length) {
    if (text.decode(b.subarray(r.at, r.at + 3)) == 'END') break
    const id   = r.str(16).replace(/\0.*$/, '')
    const ver  = r.i32()
    const size = r.i32()
    r.need(size)
    blocks[id] = {ver, r: new Reader(b, r.at, r.at + size)}
    r.at += size
  }

  const seqs    = readSequences(blocks.SEQUENCES)
  const {list, skipped} = readInstruments(blocks.INSTRUMENTS, seqs)
  const notes   = readPatterns(blocks.PATTERNS, readColumns(blocks), version)
  for (const inst of list) inst.notes = notes[inst.index] ?? [0, 0, 0, 0, 0]

  const samples = readSamples(blocks['DPCM SAMPLES'])
  return {version, instruments: list, samples, skipped}
}


// The 2A03 sequences, by `${type}:${index}`
function readSequences(block) {
  const out = new Map()
  if (!block) return out
  const {ver, r} = block
  if (ver < 3) throw new Error('FamiTracker sequences too old to read')

  const order = []
  for (let i = r.i32(); i--;) {
    const index = r.i32()
    const type  = r.i32()
    const n     = r.u8()
    const loop  = r.i32()
    let release = -1, setting = 0
    if (ver == 4) {
      release = r.i32()
      setting = r.i32()
    }

    const seq = {steps: Array.from({length: n}, () => r.s8()),
      loop: loop == n ? -1 : loop, release, setting}
    out.set(`${type}:${index}`, seq)
    order.push(seq)
  }

  // Version 5 wrote release points for every slot, version 6 for each one
  // written, after them all
  if (ver == 5)
    for (let i = 0; i < 128; i++)
      for (let t = 0; t < 5; t++) {
        const release = r.i32(), setting = r.i32()
        const seq = out.get(`${t}:${i}`)
        if (seq?.steps.length) Object.assign(seq, {release, setting})
      }
  else if (6 <= ver)
    for (const seq of order) {
      seq.release = r.i32()
      seq.setting = r.i32()
    }

  return out
}


function readInstruments(block, seqs) {
  const list = []
  let skipped = 0
  if (!block) return {list, skipped}
  const {ver, r} = block

  for (let i = r.i32(); i--;) {
    const index = r.i32()
    const type  = r.u8()

    if (type != INST_2A03 && !SEQ_ONLY.has(type)) {
      // Nothing after it can be found without knowing its layout
      skipped += i + 1
      break
    }

    const used = []
    r.i32()                                  // a count, always read as 5
    for (let s = 0; s < 5; s++) used.push([r.u8(), r.u8()])

    const dpcm = []
    if (type == INST_2A03) {
      const one = note => {
        const sample = r.u8(), pitch = r.u8()
        const delta  = 5 < ver ? r.s8() : -1
        if (sample) dpcm.push(assignment(note, sample, pitch, delta))
      }

      if (7 <= ver) for (let n = r.i32(); n--;) one(r.u8())
      else for (let n = 0; n < (ver == 1 ? 6 : 8) * 12; n++) one(n)
    }

    const name = r.str(r.i32())

    if (type != INST_2A03) {
      skipped++
      continue
    }

    const iseqs = {}
    used.forEach(([on, at], s) => {
      const seq = on && seqs.get(`${s}:${at}`)
      if (seq) iseqs[SEQS[s]] = seq
    })
    list.push({index, name, seqs: iseqs, dpcm})
  }

  list.sort((a, b) => a.index - b.index)
  return {list, skipped}
}


// The effect columns of each channel of each track, `${track}:${channel}`,
// which a pattern written before block version 6 needs to be read at all
function readColumns(blocks) {
  const cols = new Map
  const {PARAMS: params, HEADER: header} = blocks
  if (!params || !header) return cols

  const p = params.r
  p.at += params.ver == 1 ? 4 : 1           // a speed, or the expansion chip
  const channels = p.i32()

  const {ver, r} = header
  const tracks = ver == 1 ? 1 : r.u8() + 1
  if (3 <= ver) for (let t = 0; t < tracks; t++) while (r.u8());    // names

  for (let c = 0; c < channels; c++) {
    r.u8()                                   // its type, unused
    for (let t = 0; t < tracks; t++) cols.set(`${t}:${c}`, r.u8())
  }

  return cols
}


// The notes each instrument plays on each of the 2A03's channels -- pulse 1,
// pulse 2, triangle, noise, DPCM -- by its index: what says which channel it
// was made for.  A note that names no instrument is not counted.
function readPatterns(block, cols, fileVersion) {
  const out = []
  if (!block) return out
  const {ver, r} = block
  if (ver == 1) r.i32()                      // the pattern length

  while (r.at < r.end) {
    const track   = 1 < ver ? r.i32() : 0
    const channel = r.i32()
    r.i32()                                  // the pattern
    const fx = fileVersion == 0x200 ? 1 : 6 <= ver ? 4
      : (cols.get(`${track}:${channel}`) ?? 0) + 1

    for (let i = r.i32(); i--;) {
      if (fileVersion == 0x200 || 6 <= ver) r.u8()
      else r.i32()                           // the row

      const note = r.u8()
      r.u8()                                 // the octave
      const inst = r.u8()
      r.u8()                                 // the volume
      for (let n = 0; n < fx; n++) if (r.u8() || ver < 6) r.u8()

      // 1-12 are notes; 13-15 a halt, a release, an echo
      if (1 <= note && note <= 12 && inst < 64 && channel < 5)
        (out[inst] ??= [0, 0, 0, 0, 0])[channel]++
    }
  }

  return out
}


function readSamples(block) {
  const out = []
  if (!block) return out
  const {r} = block

  for (let i = r.u8(); i--;) {
    const slot = r.u8() + 1
    const name = r.str(r.i32())
    out.push({slot, name, bytes: r.bytes(r.i32())})
  }

  return out
}


// --- .fti, written ----------------------------------------------------------
// FamiTracker's instrument file, 2.4: what it writes itself, and what it reads
// back.  `samples` are the ones `ft.dpcm` names, by slot.
export function writeFTI(ft, samples = []) {
  const out = []
  const u8  = x => out.push(x & 255)
  const i32 = x =>
    out.push(x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >>> 24) & 255)
  const str = s => {for (const c of s) u8(c.charCodeAt(0))}

  str('FTI2.4')
  u8(INST_2A03)
  const name = (ft.name ?? '').slice(0, 127)
  i32(name.length)
  str(name)

  u8(SEQS.length)
  for (const s of SEQS) {
    const seq = ft.seqs[s]
    if (!seq?.steps.length) {
      u8(0)
      continue
    }

    u8(1)
    i32(seq.steps.length)
    i32(seq.loop)
    i32(seq.release)
    i32(seq.setting ?? 0)
    seq.steps.forEach(u8)
  }

  const dpcm = ft.dpcm ?? []
  i32(dpcm.length)
  for (const a of dpcm) {
    u8(a.note)
    u8(a.sample)
    u8(a.rate | (a.loop ? 0x80 : 0))
    u8(a.delta)
  }

  const used = samples.filter(s => dpcm.some(a => a.sample == s.slot))
  i32(used.length)
  for (const s of used) {
    i32(s.slot - 1)
    i32(s.name.length)
    str(s.name)
    i32(s.bytes.length)
    s.bytes.forEach(u8)
  }

  return new Uint8Array(out)
}


// --- Into ours --------------------------------------------------------------
const ARP_MODE   = ['absolute', 'fixed', 'relative', 'absolute']
const PITCH_MODE = ['relative', 'absolute', 'relative']

// A FamiTracker instrument as an NES Instrument bank.  A fixed arpeggio counts
// in FamiTracker's notes, a 64-step volume in quarters of ours, and an arp
// scheme (0.5 beta) is read for its offsets alone.  A sequence it does not
// have is empty, not a blank instrument's: FamiTracker's duty is then 0.
export function instOf(ft, name = ft.name) {
  const seq = (s, f = v => v) => s ? {steps: s.steps.map(f), loop: s.loop,
    release: s.release} : {steps: [], loop: -1, release: -1}
  const {vol, arp, pitch, hipitch, duty} = ft.seqs
  const mode = ARP_MODE[arp?.setting] ?? 'absolute'
  const scheme = v => (v & 63) < 37 ? v & 63 : (v & 63) - 64
  const arpOf  = {
    fixed:    v => v + FT_MIDI,
    absolute: v => arp.setting == 3 ? scheme(v) : v,
  }

  return cleanInst({
    name,
    vol:     seq(vol, vol?.setting == 1 ? v => Math.round(v / 4) : undefined),
    arp:     arp ? {...seq(arp, arpOf[mode]), mode} : undefined,
    pitch:   pitch ? {...seq(pitch), mode: PITCH_MODE[pitch.setting] ??
      'relative'} : undefined,
    hipitch: seq(hipitch),
    duty:    seq(duty),
  })
}


// What a FamiTracker instrument file is, by its magic: `fti`, `ftm` or null
export function ftKind(bytes) {
  const head = text.decode(new Uint8Array(bytes).subarray(0, 21))
  if (head.startsWith('FTI')) return 'fti'
  if (head.startsWith('FamiTracker Module') ||
    head.startsWith('Dn-FamiTracker Module')) return 'ftm'
  return null
}


// The channel a FamiTracker instrument was made for: the one its module
// plays it on most, else what its name or its contents say, else a pulse
const CHANNEL = ['pulse', 'pulse', 'triangle', 'noise', 'dmc']

export function targetOf(ft) {
  const on = {}
  ft.notes?.forEach((n, c) => on[CHANNEL[c]] = (on[CHANNEL[c]] ?? 0) + n)
  const most = Object.keys(on).sort((a, b) => on[b] - on[a])[0]
  if (on[most]) return most

  const seqs = SEQS.some(s => ft.seqs[s]?.steps.length)
  if (ft.dpcm.length && (!seqs || /dpcm|dmc/i.test(ft.name))) return 'dmc'
  if (/\btri/i.test(ft.name)) return 'triangle'
  if (/noise|hi-?hat|snare|cymbal|crash/i.test(ft.name)) return 'noise'
  return 'pulse'
}


// A DPCM instrument's samples, a DMC layer each: every sample its keys play,
// lowest key first, at the rate, loop and level that key plays it with
function dmcLayers(ft, samples) {
  const seen = new Set
  return [...ft.dpcm].sort((a, b) => a.note - b.note).flatMap(a => {
    const s = samples.find(s => s.slot == a.sample)
    if (!s || seen.has(s.slot)) return []
    seen.add(s.slot)
    return [{name: s.name.replace(/\.dmc$/i, ''), layer: {target: 'dmc',
      bytes: bytesToBase64(s.bytes), rate: a.rate, loop: a.loop,
      delta: a.delta}}]
  })
}


// A FamiTracker instrument as presets: one layer, on the channel it was made
// for -- or, made for the DMC, a preset a sample it plays
export function presetsOfFT(ft, samples, name = ft.name) {
  const target = targetOf(ft)
  if (target != 'dmc')
    return [presetOf({name, layers: [{...instOf(ft), target}]})]

  const dmc = dmcLayers(ft, samples)
  return dmc.map(d => presetOf({name: 1 < dmc.length ? d.name : name,
    layers: [d.layer]}))
}


// The NES Instrument presets a FamiTracker file holds: those of a `.fti`, or
// of every 2A03 instrument of a `.ftm` in index order
export function banksOfFT(bytes, name = '') {
  if (ftKind(bytes) == 'fti') {
    const ft = readFTI(bytes)
    return presetsOfFT(ft, ft.samples, ft.name || name)
  }

  const {instruments, samples} = readFTM(bytes)
  if (!instruments.length) return [presetOf({})]
  return instruments.flatMap(ft => presetsOfFT(ft, samples))
}


// The `.fti` files a module holds, one a 2A03 instrument with the DPCM it
// uses: [{name, bytes}], named for the module's own slot number
export function ftiOfFTM(bytes) {
  const {instruments, samples} = readFTM(bytes)

  return instruments.map(ft => ({
    name: `${ft.index.toString(16).toUpperCase().padStart(2, '0')} ${ft.name}`,
    bytes: writeFTI(ft, samples),
  }))
}


// --- Out of ours ------------------------------------------------------------
// An NES Instrument bank as FamiTracker's instrument, for `writeFTI`.  No
// DPCM: that is an NES DMC's.
export function ftOf(inst) {
  const seqs = {}

  for (const name of SEQS) {
    const s = inst?.[name]
    if (!s?.steps.length) continue

    const fixed = name == 'arp' && s.mode == 'fixed'
    const setting = name == 'arp' ? Math.max(0, ARP_MODE.indexOf(s.mode))
      : name == 'pitch' && s.mode == 'absolute' ? 1 : 0

    seqs[name] = {steps: fixed ? s.steps.map(v => v - FT_MIDI) : s.steps,
      loop: s.loop, release: s.release, setting}
  }

  return {name: inst?.name ?? '', seqs, dpcm: []}
}


// A preset as one FamiTracker instrument: the sequences of its first tone
// layer switched on, and its DMC layer's sample on every key FamiTracker has
// -- what a FamiTracker instrument holds of the two
export function ftOfPreset(preset) {
  const tone = preset.layers?.find(l => l.target != 'dmc' && !l.off)
  const dmc  = preset.layers?.find(l => l.target == 'dmc' && !l.off)
  const ft   = ftOf({...tone, name: preset.name})

  if (dmc?.bytes) {
    ft.dpcm = Array.from({length: 96}, (_, note) => ({note, sample: 1,
      rate: dmc.rate, loop: dmc.loop, delta: dmc.delta}))
    ft.samples = [{slot: 1, name: preset.name || 'sample',
      bytes: base64ToBytes(dmc.bytes)}]
  }

  return ft
}
