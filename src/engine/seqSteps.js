// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {beatsFor, DIVISIONS} from './MusicalTime.js'

// A Beat Seq's pattern as it USED to be, read for what it plays as now.
//
//   {steps: 16, div: '1/16', vels: [], lens: []}
//
// `steps` steps of `div` each, repeating; `vels` 0-1, 0 a rest; `lens` 0-1 of
// a step, default 1.  A sequence is events now, a one-row piano roll's pattern
// (see engine/kinds/SeqKind.js, docs/Clip_Kinds.md), and nothing writes this
// shape any more -- a project, a library entry and a `.skwerl-seq` holding it
// are converted as they are read (see upgrade.js, SeqKind.patternsOf).

export const BLANK_STEPS = () => ({steps: 16, div: '1/16', vels: [], lens: []})


// Beats a step.  A division this build does not know is a 16th, which is what
// a Beat Seq played with none at all.
export const stepBeats = seq => beatsFor(seq?.div) ?? 0.25


// The division nearest a step of `beats`, for a step length that was never one
// of them.  Nearest by RATIO: a 16th is as far from a 32nd as from an 8th.
export function nearestDiv(beats) {
  const far = div => Math.abs(Math.log(beatsFor(div) / beats))

  return 0 < beats ? DIVISIONS.reduce((a, b) => far(b) < far(a) ? b : a)
    : '1/16'
}


// Whether a pattern is in this shape
export const isSteps = p => !!p && !Array.isArray(p.notes) &&
  (0 < p.steps || Array.isArray(p.vels))


const clamp01 = v => Number.isFinite(+v) ? Math.max(0, Math.min(1, +v)) : 0


// What it plays, as events: step i with a velocity is one at i steps, as long
// as its length says, and its loop is the steps at their size -- in bars of
// `beats`, the song's, which is the one thing the pattern cannot say itself.
// A rest is nothing at all, and so is a step of no length, which raised no
// gate either.
export function stepsToEvents(seq, beats = 4) {
  const sb    = stepBeats(seq)
  const steps = Math.max(1, Math.round(+seq?.steps || 1))
  const notes = []

  for (let i = 0; i < steps; i++) {
    const vel = clamp01(seq?.vels?.[i])
    const len = seq?.lens?.[i] == undefined ? 1 : clamp01(seq.lens[i])
    if (0 < vel && 0 < len) notes.push({t: i * sb, dur: len * sb, vel})
  }

  return {notes, play: {from: 0, bars: steps * sb / (0 < beats ? beats : 4)}}
}
