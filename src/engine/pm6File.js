// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {parse} from './MediaRegistry.js'
import Syx from '../algo/SyxFile.js'
import {copiesOf} from './carry.js'
import {setFile, itemsIn} from './setFile.js'

// PM-6 presets on file: either a `.skwerl-pm6`, the preset documents as a set
// (see setFile.js; before that, `{pm6: 1, presets}`), which is what a bank is
// KEPT as, or a DX7 `.syx` read as it is.  Both live
// under the `pm6` kind, and only the extension tells them apart (see
// docs/PM6.md, "The media kind").

export const PM6_EXT = '.skwerl-pm6'

export const isPm6Doc = path => !!path && path.endsWith(PM6_EXT)

// Compact: a preset is a page of numbers nobody reads by eye
export const pm6File = presets => setFile('pm6', 2, presets, 0)


export async function readPresets(uri) {
  if (!isPm6Doc(parse(uri).path)) return Syx.parse(await registry.bytes(uri))
    .presets
  return itemsIn(await registry.json(uri), f => f?.presets ?? [])
}


// The PM-6 banks a file fills: a copy of each preset it holds -- one for a
// library preset, 32 for a DX7 bank dump -- named as the preset is, else for
// the file (see carry.copiesOf)
export const banksOf = uri => copiesOf(uri)
