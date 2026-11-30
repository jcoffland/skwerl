// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The song timeline, shared by the transport bar and the Automation editor.
//
// Everything here works in the song's own unit -- beats when its end is set in
// bars, seconds when it is set in time.  That is what the transport counts and
// what a seek is given in, so nothing has to convert to talk to the engine.
// The other unit is derived at the tempo running now: exact while it holds, an
// estimate once the graph owns it, the same caveat a length in bars carries
// everywhere else (see renderSong.estimateFrames).
//
// A `view` is {timed, bpm, beats, pulses, start, end}: which unit, the tempo,
// how LONG a bar is in beats, how many pulses are COUNTED in it, and the range
// on show.  The last two differ for any signature that is not over 4 -- 6/8 is
// three beats and six pulses -- so measuring and counting take different
// fields (see MusicalTime.barBeats).

// Bars a song with no end shows at a time; it has no scale of its own, so the
// window pages as the head passes its edge.
export const WINDOW_BARS = 32

// How long a curve that has to have a length gets when the song cannot say --
// one drawn in a patch with no end (see fixLaneBars)
export const LANE_BARS = 32

// Where a bar's length and its count come from.  Re-exported so the timeline's
// callers have one import, and defined once in MusicalTime so the two cannot
// drift apart the way `sigTop` and this did.
export {barBeats, barPulses} from './MusicalTime.js'

export const unitsPerBeat = v => v.timed ? 60 / v.bpm : 1
export const unitsPerBar  = v => v.beats * unitsPerBeat(v)

export const secondsAt = (v, pos) => v.timed ? pos : pos * 60 / v.bpm
export const beatAt    = (v, pos) => v.timed ? pos * v.bpm / 60 : pos
export const spanOf    = v => v.end - v.start

// Position <-> x within a plot of width `w`
export const xOf  = (v, pos, w) => (pos - v.start) / spanOf(v) * w
export const posOf = (v, x, w) => v.start + x / w * spanOf(v)

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Nearest step, a bar unless the caller has a grid of its own -- an Automation
// editor snaps to whatever note division its bar is set to, in the song's unit.
// Callers pass the raw position through instead when Alt is held, which is how
// snap is dropped everywhere else (see the Curve editor).  `round` is
// Math.floor for what is WRITTEN, which lands in the step it is written in.
export const snapPos = (v, pos, q = unitsPerBar(v), round = Math.round) =>
  round(pos / q) * q


// m:ss.mmm
export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)

  return `${m}:${(sec - m * 60).toFixed(3).padStart(6, '0')}`
}


// bar.beat, both counted from 1 as every sequencer shows them.  The beat is the
// signature's own pulse, not a quarter note: 7/8 counts 1 to 7, where counting
// the beats it LASTS would read 1 to 4 with a half-length last one.
// The downbeat is the BAR and nothing after it.  Counting the pulse from one
// means a bar LINE reads as `N.1`, so the line the ruler labels 90 never says
// 90 under the pointer: hovering across it stepped 89.4 -> 90.1 (Joseph,
// 2026-09-20).  Every other pulse still carries one, which is what says a
// position is off the line.
export function fmtBar(v, pos) {
  const beats  = Math.max(0, beatAt(v, pos))
  const bar    = Math.floor(beats / v.beats)
  const pulses = v.pulses || v.beats
  const pulse  = Math.floor((beats / v.beats - bar) * pulses)

  return pulse ? `${bar + 1}.${pulse + 1}` : `${bar + 1}`
}


// What the ruler can fit: labels every `step` bars -- the smallest power of two
// that keeps them `minPx` apart -- plus bar and beat lines while those are far
// enough apart to read as lines rather than as fill.
export const ticks = (v, w, minPx) =>
  tickStep(unitsPerBar(v) / spanOf(v) * w, v.pulses || v.beats, minPx)


// ...from how many px a bar is and how many beats are counted in one, which is
// all an editor's ruler has (see editor/chrome.paintRuler).  Beat lines are the
// counted pulses, so a bar of 6/8 gets six and not three.
export function tickStep(bar, pulses, minPx = 46) {
  let step = 1
  while (0 < bar && bar * step < minPx) step *= 2

  return {step, bars: 8 <= bar, beats: 8 <= bar / pulses}
}


// LEGACY.  An Automation lane used to be one curve with a length of its own, in
// bars, kept with the shape; it is a list of clips now (see upgrade.fixLaneClips
// and docs/Automation_Clips.md).  A lane drawn before lanes had a length -- or
// loaded from a file that does not say -- spanned the whole song instead, so
// that is the length its points cover and the length it is given here, before
// the conversion turns it into a clip of exactly that length.  Walks compound
// internals, since an Automation can be inside one.
//
// Idempotent, and the only place a lane length appears from nowhere.  It needs
// the song, which is why it runs from upgradeProject and not with the rest of
// the per-component upgrades.
export function fixLaneBars(components, bars) {
  for (const config of Object.values(components || {})) {
    if (config.data?.graph) fixLaneBars(config.data.graph.components, bars)
    if (config.type != 'Automation') continue

    for (const lane of config.data?.curves || [])
      if (lane?.points?.length && !(0 < lane.bars)) lane.bars = bars
  }
}


export function viewRange(v, pos, length) {
  if (length) return {start: 0, end: length}

  const win = WINDOW_BARS * unitsPerBar(v)
  const at  = Math.max(0, Math.floor(pos / win)) * win

  return {start: at, end: at + win}
}
