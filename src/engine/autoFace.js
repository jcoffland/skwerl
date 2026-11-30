// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The face a component gets when nobody has designed one: what it SHOWS across
// the top, what SETS it flowing underneath.
//
// This is what makes a face file an override instead of a requirement.  A class
// declares its ports and its state and is usable on the grid at once, and a
// file is written only where the automatic answer is not good enough -- so the
// faces on disk are the ones somebody designed, and a port added to a component
// later still arrives with a control on it (see faces.js).
//
// Ports are not laid out here.  Every port with no element of its own already
// gets one down the edge, whatever the rest of the face came from (see
// portConfig.normalizeConfig), so this says only what goes INSIDE the box.

// Cells.  The knob pitch is the one the hand-laid faces settled on; a picker is
// wider and shorter, being a word rather than a dial.
import {layoutOf, layoutFor} from './layout.js'

const KNOB = {w: 0.75, h: 0.75}
const SEL  = {w: 1.25, h: 0.4}
const PAD  = 0.04


// What a port is worth a control for, and which one.  An enum is a picker and a
// port carrying a value is a knob; an audio or signal input with nothing to set
// is a port and nothing more.
//
// The value test is normalizeConfig's own, spelled out because that has not run
// yet: a port DECLARES a range, and `value` is what the range becomes.
export function ctrlKind(cfg) {
  if (cfg.type == 'enum') return 'select'

  return cfg.min != undefined || cfg.max != undefined ||
    cfg.default != undefined || cfg.type == 'scalar' ? 'knob' : null
}


// The elements, and the height they need.  A component keeps whatever height it
// declared when the flow fits inside it, and grows when it does not: a face
// that runs off the bottom of its own box is worse than a taller component.
export function autoFace(config) {
  const width = layoutOf(config).width || 3
  const ui    = []
  let y       = 0

  // A state entry says which view draws it -- nothing can derive that from a
  // bag of bytes -- and one that says nothing is left out rather than guessed
  for (const [name, spec] of Object.entries(config.state || {})) {
    if (!spec?.ui) continue

    const h = spec.h ?? 1
    ui.push({state: name, ui: spec.ui, l: 0, r: 0, t: y, h})
    y += h
  }

  let x = 0, row = 0

  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    const kind = ctrlKind(cfg)
    if (!kind) continue

    const size = kind == 'select' ? SEL : KNOB

    // Wrap where the next one would hang outside the box.  The first in a row
    // goes in whatever the width, since a row has to hold something.
    if (x && width < x + size.w) {
      y  += row
      x   = 0
      row = 0
    }

    ui.push({input: name, ui: kind, l: x + PAD, t: y + PAD,
      w: size.w - 2 * PAD, h: size.h - 2 * PAD})

    x  += size.w
    row = Math.max(row, size.h)
  }

  const at  = layoutFor(config)
  at.height = Math.max(at.height || 2, Math.ceil(y + row))

  return ui
}
