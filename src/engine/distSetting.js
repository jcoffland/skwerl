// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {clamp} from './portScale.js'
import {docOf, blankFrame} from './frameDoc.js'

// What a Harmonic Distortion SETTING is, as a plain object: its controls, and the
// frame document they read.  One shape for every way a setting moves around,
// which for now is the built-in presets (see distPresets.js).
//
// Not a file, and deliberately not one.  The document IS a file -- `.skwerl-wt`,
// which says what the shapes are and nothing about how they are read, so an
// oscillator can open one too.  A setting names ports, so a file of one would be
// portable nowhere; the shapes are the part worth moving between patches.
//
// A setting therefore lands in BOTH places: the controls are port values and the
// document is `config.data`.  So landing one is a patch AND a `set-value` per
// port -- two commands in one undo block (see ui/distApply.js).

// Everything that is one value for the whole component
export const GLOBAL = ['drive', 'trim', 'mix', 'index', 'bias', 'surge',
  'hyst', 'coerce', 'norm', 'dc', 'link', 'mode', 'os']




// Every control back at its default, which is what the Init preset is built
// from -- so "init" is the class's own idea of it and not a copy that can fall
// behind a change to the ports
export function distDefaults(comp) {
  const out = {}

  for (const port of GLOBAL) out[port] = comp?.inputs?.[port]?.default
  out.frames = [blankFrame()]

  return out
}


// One setting over another: what `over` says wins.  Which is what lets a preset
// state only what it CHANGES and still land as a COMPLETE setting, so nothing
// carries over from whatever was there before.
//
// The document is all or nothing -- a preset either brings its own shapes or
// takes the defaults' -- because half of one document over half of another is
// not a shape anyone asked for.
export function distMerge(base, over) {
  const out = {...base, ...over}

  if (over?.frames) out.frames = docOf(over).frames

  return out
}


// The `[port, value]` pairs a setting comes to on `comp`.
//
// Nothing is guessed at.  A file may name a port this build does not have or a
// mode it has never heard of; every one of those leaves the port where it is
// rather than landing a value it cannot hold.  Numbers are clamped to the port's
// own range.
export function distPorts(settings, comp) {
  const out = []

  const put = (port, value) => {
    const cfg = comp?.inputs?.[port]
    if (!cfg || value == undefined) return

    if (cfg.type == 'enum') {
      if (cfg.choices?.includes(value)) out.push([port, value])

    } else if (Number.isFinite(+value)) out.push([port, clamp(cfg, +value)])
  }

  for (const port of GLOBAL) put(port, settings?.[port])

  return out
}


// ...and the `config.data` half.  The selection goes back to the first frame,
// since a setting arriving is a new document and a selection into the old one
// means nothing.  `eq` is not touched: it is what the equation dialog last
// offered, which is the user's and not the setting's.
export function distData(settings) {
  return {frames: docOf(settings).frames, frame: 0}
}
