// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {KINDS} from './MediaRegistry.js'

// A place is a PURPOSE, not a folder.
//
// A Distortion opening a wavetable should land in the distortion tables and
// still be one click from every wavetable there is; neither a hard filter nor a
// bare kind gives that.  So a call site names what it is FOR, and this says
// which kinds that takes and where it opens.
//
// Central, so two components wanting the same place cannot drift apart -- and
// the folders are ones that already ship, so nothing moves and no `disk:` uri
// in a saved project breaks.
//
// `kinds` is the whole of what the browser will offer, first preselected: an
// element that takes a wavetable must not be shown a curve.  `dir` is a
// preference rather than a filter -- the tree is live, and the sibling folder
// holding every other table is one row away.

export const PLACES = {
  // media/wavetables/distortion ships the chains; media/wavetables/curves, its
  // sibling, ships the single transfer curves.  Both are `.skwerl-wt`.
  distortion: {kinds: ['wavetable'], dir: 'distortion'},
  wavetable:  {kinds: ['wavetable']},
  curve:      {kinds: ['curve']},
  seq:        {kinds: ['seq']},
  // A spread's own, and a sequence saved off one before it had them
  spread:     {kinds: ['spread', 'seq']},
  midi:       {kinds: ['midi']},
  // A Sampler takes either, and the cloud will address the two differently --
  // which is why the kind is in the uri at all (see docs/Media_Library.md)
  sample:     {kinds: ['sample', 'recording']},
  impulse:    {kinds: ['sample', 'recording'], dir: 'reverbs/im'},
  // Where a Sampler's take is saved to, which is the only way one is kept
  take:       {kinds: ['sample'], dir: 'takes'},
  // A LANE takes every kind of clip there is, so opening one offers all of
  // them: what lands is a clip of whatever the file was (see
  // ui/lanes/LanesEditor.mediaData, engine/kinds/).  A whole stack
  // first, which is what the editor's own Save writes and its Open replaces.
  lanes:      {kinds: ['lanes', 'curve', 'seq', 'midi', 'sample', 'recording']},
  eq:         {kinds: ['eq']},
  pm6:        {kinds: ['pm6']},
  nes:        {kinds: ['nes']},
  // A DMC opens its own samples, and audio, which it encodes
  dmc:        {kinds: ['dmc', 'sample', 'recording']},
  project:    {kinds: ['project']},
  library:    {kinds: ['library']},
}


// A place by name, a bare kind as a place of its own, or the whole library.
// The kind form is what a caller that has not been given a place yet gets, so
// adding places is a call site at a time.
export function placeOf(name, kind = null) {
  const p = name && PLACES[name]
  if (p) return {name, dir: '', ...p}
  if (kind) return {name: kind, kinds: [kind], dir: ''}

  return {name: '', kinds: Object.keys(KINDS), dir: ''}
}


// --- Where you were ---------------------------------------------------------
// Kept per PLACE, so a distortion browse and a plain wavetable browse do not
// drag each other around -- and under the place's first kind as well, which is
// the only thing a place used for the very first time has to go on.
//
// What is kept is the node the grid was showing and the folders that were open.
const KEY = 'mediaPlace'

const state = (() => {
  try {return JSON.parse(localStorage.getItem(KEY)) || {}}
  catch (e) {return {}}
})()

const kindKey = place => `kind:${place.kinds[0]}`

export const recall     = place => state[place.name] ?? null
export const recallKind = place => state[kindKey(place)] ?? null


export function remember(place, at, open) {
  const was = {at, open}

  state[place.name]     = was
  state[kindKey(place)] = was

  try {localStorage.setItem(KEY, JSON.stringify(state))}
  catch (e) {}           // a full quota must not break browsing
}
