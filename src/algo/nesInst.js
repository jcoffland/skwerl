// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// An NES instrument preset: layers, each a target channel with the step
// sequences a sound driver plays once a frame (as a FamiTracker instrument
// holds them) and its effects.  The document, and the runner that steps one
// sequence.  See docs/NES_Instrument.md.

import {CPU} from './apu.js'
import {setFile, itemsIn} from '../engine/setFile.js'


// The NTSC frame: 29780.5 CPU cycles, 60.0988Hz
export const FRAME_HZ = CPU / 29780.5

// The sequences, and what each plays where it has no steps.  `pitch` and
// `hipitch` are offsets to the timer period, accumulated a frame at a time;
// `hipitch` counts in sixteens.  `arp` is semitones, read by `mode`.
export const SEQS = ['vol', 'arp', 'pitch', 'hipitch', 'duty']
export const REST = {vol: 15, arp: 0, pitch: 0, hipitch: 0, duty: 0}
export const RANGE = {
  vol: [0, 15], arp: [-127, 127], pitch: [-128, 127], hipitch: [-128, 127],
  duty: [0, 3],
}
export const MAX_STEPS = 256

export const NES_EXT = '.skwerl-nes'

// `absolute` offsets the note, `fixed` replaces it with a note number,
// `relative` accumulates
export const ARP_MODES = ['absolute', 'fixed', 'relative']

// `relative` adds each step to the period, `absolute` sets the offset
export const PITCH_MODES = ['relative', 'absolute']

export const blankSeq = steps => ({steps, loop: -1, release: -1})

export const blankInstrument = () => ({
  name:    null,
  vol:     blankSeq([15]),
  arp:     {...blankSeq([]), mode: 'absolute'},
  pitch:   {...blankSeq([]), mode: 'relative'},
  hipitch: blankSeq([]),
  duty:    blankSeq([2]),
})


const clamp = (x, lo, hi) => x < lo ? lo : hi < x ? hi : x


// What a file holds, made into an instrument this build plays: whole steps in
// range, loop and release points on a step or -1, a known arp mode.  A
// sequence the file does not name is the blank instrument's.
export function instOf(doc) {
  const inst = blankInstrument()
  if (typeof doc?.name == 'string') inst.name = doc.name

  for (const name of SEQS) {
    const s = doc?.[name]
    if (typeof s != 'object' || !s) continue

    const [lo, hi] = RANGE[name]
    const steps = (Array.isArray(s.steps) ? s.steps : []).slice(0, MAX_STEPS)
      .map(v => clamp(Math.round(+v || 0), lo, hi))
    const at = i => Number.isInteger(i) && 0 <= i && i < steps.length ? i : -1

    inst[name] = {steps, loop: at(s.loop), release: at(s.release)}
    if (name == 'arp')
      inst.arp.mode = ARP_MODES.includes(s.mode) ? s.mode : 'absolute'
    if (name == 'pitch')
      inst.pitch.mode = PITCH_MODES.includes(s.mode) ? s.mode : 'relative'
  }

  return inst
}


// --- The preset ------------------------------------------------------------
// The channels a layer can sound on, and how many of each a preset may have:
// what the chip has.  A preset's layers are kept in the chip's order, a
// channel each -- `CHANNELS` -- so the first pulse layer is pulse 1.
export const TARGETS = ['pulse', 'triangle', 'noise', 'dmc']
export const MAX_OF = {pulse: 2, triangle: 1, noise: 1, dmc: 1}
export const CHANNELS = ['pulse', 'pulse', 'triangle', 'noise', 'dmc']
export const MAX_LAYERS = CHANNELS.length

// How velocity meets a layer's volume: FamiTracker scales it; some games'
// drivers hold its first step under the velocity and step down from there
// (Capcom), or take the difference off it (Konami).  `floor` is how low a
// sounding envelope goes, 1 as FamiTracker's, or 0.  A `fade` releases the
// volume as Konami's does: the envelope runs on and a step comes off it every
// `fade` frames, until it is silent; the other sequences release as ever.
export const VOLUME_MODES = ['scale', 'cap', 'subtract']


// Where channel `c`'s layer is in `layers`, or -1 for none: the nth pulse
// is pulse n
export function layerAt(layers, c) {
  const target = CHANNELS[c]
  const nth    = CHANNELS.slice(0, c).filter(t => t == target).length
  return layers.findIndex((l, i) => l.target == target &&
    layers.slice(0, i).filter(m => m.target == target).length == nth)
}

// FamiTracker's 2A03 effects a played note has a use for: its letter, what x
// and y range over, what a new one starts at, and the channels each means
// anything on.  `fine` is centred on 0x80, as FamiTracker's Pxx is.
const PT  = ['pulse', 'triangle']
const PN  = ['pulse', 'noise']
const PTN = ['pulse', 'triangle', 'noise']
const ALL = TARGETS
export const FX = {
  'arp':        {ft: '0', x: [0, 15], y: [0, 15], start: [4, 7], on: PTN},
  'slide-up':   {ft: '1', x: [0, 255], start: [8], on: PT},
  'slide-down': {ft: '2', x: [0, 255], start: [8], on: PT},
  'porta':      {ft: '3', x: [0, 255], start: [16], on: PT},
  'vibrato':    {ft: '4', x: [0, 15], y: [0, 15], start: [6, 4], on: PT},
  'tremolo':    {ft: '7', x: [0, 15], y: [0, 15], start: [6, 4], on: PN},
  'vol-slide':  {ft: 'A', x: [0, 15], y: [0, 15], start: [0, 2], on: PN},
  'fine':       {ft: 'P', x: [0, 255], def: 0x80, start: [0x88], on: PT},
  'duty':       {ft: 'V', x: [0, 3], start: [2], on: PN},
  'cut':        {ft: 'S', x: [0, 255], start: [8], on: ALL},
  'delay':      {ft: 'G', x: [0, 255], start: [2], on: ALL},
  'sweep-up':   {ft: 'H', x: [0, 7], y: [0, 7], start: [3, 2], on: ['pulse']},
  'sweep-down': {ft: 'I', x: [0, 7], y: [0, 7], start: [3, 2],
    on: ['pulse']},
}

// A DMC layer is one sample, played on any note: its bytes, base64, the
// rate, whether it loops and the level it starts from (-1 leaves it)
export const blankLayer = (target = 'pulse') => target == 'dmc'
  ? {target, bytes: '', rate: 15, loop: false, delta: -1, fx: []}
  : {target, ...blankInstrument(), name: undefined, fx: []}

export const blankPreset = () => ({name: null, layers: [blankLayer()]})


// A layer's effects: known types, each once, in range
function fxOf(list, target) {
  const seen = new Set
  return (Array.isArray(list) ? list : []).filter(e => {
    const spec = FX[e?.type]
    if (!spec || seen.has(e.type) || !spec.on.includes(target)) return false
    seen.add(e.type)
    return true
  }).map(e => {
    const spec = FX[e.type]
    const val  = (r, v, d = 0) => r ? clamp(Math.round(+v || d), r[0], r[1]) : 0
    return {type: e.type, x: val(spec.x, e.x ?? spec.def, spec.def),
      ...(spec.y ? {y: val(spec.y, e.y)} : {})}
  })
}


function keyed(doc) {
  const [, k] = Object.entries(doc.keys ?? {})
    .sort((a, b) => a[0] - b[0])[0] ?? [, {sample: doc.sample | 0}]
  return {...k, bytes: doc.samples[k.sample]?.bytes}
}


// `off` is a layer switched off: kept, and silent
function layerOf(doc) {
  const target = TARGETS.includes(doc?.target) ? doc.target : 'pulse'
  const fx  = fxOf(doc?.fx, target)
  const off = doc?.off ? {off: true} : {}

  if (target == 'dmc') {
    // A key map of samples, as a layer once held: its lowest key's
    const d = Array.isArray(doc.samples) ? keyed(doc) : doc
    return {target, bytes: typeof d.bytes == 'string' ? d.bytes : '',
      rate: clamp(Math.round(d.rate ?? 15), 0, 15), loop: !!d.loop,
      delta: clamp(Math.round(d.delta ?? -1), -1, 127), fx, ...off}
  }

  const {name, ...seqs} = instOf(doc)
  return {target, ...seqs, fx, ...off}
}


// What a file holds, made into a preset this build plays.  A version 1 file
// -- one instrument, no target -- is one pulse layer.  Layers past what the
// chip has of a channel are dropped, the rest put in the chip's order.  A
// `group` an older file has is the library folder's business, and dropped.
export function presetOf(doc) {
  const name = typeof doc?.name == 'string' ? doc.name : null
  const src  = Array.isArray(doc?.layers) ? doc.layers : [doc ?? {}]
  const used = {}
  // Said only where not FamiTracker's own
  const volume = VOLUME_MODES.includes(doc?.volume) && doc.volume != 'scale'
    ? {volume: doc.volume} : {}
  const fade = clamp(Math.round(+doc?.fade || 0), 0, 255)
  const floor = doc?.floor === 0 ? {floor: 0} : {}

  const layers = src.map(layerOf).filter(l => {
    used[l.target] = (used[l.target] ?? 0) + 1
    return used[l.target] <= MAX_OF[l.target]
  }).sort((a, b) => TARGETS.indexOf(a.target) - TARGETS.indexOf(b.target))

  return {name, ...volume, ...(fade ? {fade} : {}), ...floor,
    layers: layers.length ? layers : [blankLayer()]}
}


// Every preset a file holds, a set (see engine/setFile.js) -- or, written
// before that, one preset or a list of them as `presets`.  One with no name is
// named `name`, the file's, and numbered where there are several.
export function presetsOf(doc, name = null) {
  const list = itemsIn(doc, d => Array.isArray(d?.presets) ? d.presets : [d])
    .map(presetOf)
  if (!list.length) list.push(presetOf({}))

  return list.map((p, i) => p.name || !name ? p
    : {...p, name: list.length == 1 ? name : `${name} ${i + 1}`})
}


// A preset as a file, or a list of them as one file of banks: a set either way
export const nesFile = p => setFile('nes', 3, [].concat(p).map(presetOf))


// One sequence's place, per voice.  `pos` is the next step to play, -1 once
// the sequence has ended, and `at` the step last played; `wrapped` says it has
// looped since the release, which is a tail that never ends by itself, and
// `fresh` that it ended on the last frame and nothing has said so since.
export class SeqState {
  constructor() {this.reset()}

  reset() {
    this.pos     = 0
    this.at      = -1
    this.value   = 0
    this.wrapped = false
    this.fresh   = false
  }


  get ended() {return this.pos < 0}


  // One frame: the step at the pointer, then the pointer moved on, exactly as
  // FamiTracker's CSeqInstHandler::UpdateInstrument does it.  Held, a sequence
  // loops at its release point where its loop lies before it, and waits there
  // where it does not.  At its end it loops where the loop is at or after the
  // release (or there is no release), and otherwise ends, holding its last
  // step.
  tick(seq, released) {
    const n = seq.steps.length
    if (!n || this.pos < 0) return this.value

    const {loop, release} = seq
    const at = this.at = Math.min(this.pos, n - 1)
    this.value = seq.steps[at]
    let pos = at + 1

    if (pos == release + 1 || n <= pos) {
      if (loop != -1 && !(released && release != -1) && loop < release)
        pos = loop
      else if (n <= pos) {
        pos = loop != -1 && release <= loop ? loop : -1
        if (released && 0 <= pos) this.wrapped = true
        this.fresh = pos < 0
      }
      else if (!released) pos--
    }

    this.pos = pos
    return this.value
  }


  // The key went up: back to the release point, which plays again and then
  // goes on -- an ended sequence too, as FamiTracker's does
  release(seq) {
    const {release} = seq
    if (0 <= release && release < seq.steps.length) this.pos = release
  }
}
