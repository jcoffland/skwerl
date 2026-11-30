// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {parse, stemName} from './MediaRegistry.js'
import {presetsOf} from '../algo/nesInst.js'
import {banksOfFT, ftKind} from '../algo/famitracker.js'

// What the `nes` kind's files hold, for whatever opens one: a `.skwerl-nes` is
// one preset or several, a FamiTracker `.fti` one and a `.ftm` every 2A03
// instrument it has (see algo/famitracker.js, docs/NES_Instrument.md).

// Told by the magic, so a FamiTracker file named anything still reads
export const isFTM = path => /\.ftm$/i.test(path)


// The NES Instrument banks a file fills, named for the file where it says
// nothing itself
export async function nesBanks(uri) {
  const name  = stemName(parse(uri).path)
  const bytes = await registry.bytes(uri)

  if (ftKind(bytes)) return banksOfFT(bytes, name)
  return presetsOf(await registry.json(uri), name)
}
