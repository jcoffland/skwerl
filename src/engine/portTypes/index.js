// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Everything the engine has to know about a buffer's shape, one file per type,
// so adding a type is writing one rather than editing six.  What a type owns:
//
//  - what the buffer IS -- `alloc`, `fill`, `copy`, `bad`, `lanes`
//  - how ANOTHER type reads it -- `readChan` for a block of samples, `readOne`
//    for a single value.  Every conversion in the engine wants one or the other.
//  - how IT reads another -- `acc`, the only place a conversion into this shape
//    lives.
//
// Those last two together are what makes a type additive: a new one brings both
// halves of its own conversions and no existing type is touched.  The four here
// are a closed set -- they already interconvert and will not grow -- so a type
// added later needs `acc` for what it accepts and `readChan`/`readOne` for how
// it is read, and nothing else in the engine moves.
//
// Flags, read where the engine asks a question about a type rather than about a
// buffer:
//
//  - `lanes`     Float32Arrays per voice; 0 for a type that is not per sample
//  - `voiced`    does it carry one value per voice at all (see VoiceDomains)
//  - `scaled`    does the port's curve, range and modulation depth apply
//  - `summable`  does a destination ever ADD what arrives to something else
//  - `rank`      how wide, for an auto output following more than one input
//
// A type may also declare `accepts(srcType)` to refuse a source outright
// instead of converting it -- see portTypes/note.js for the only one that does.
import audio     from './audio.js'
import signal    from './signal.js'
import scalar    from './scalar.js'
import note      from './note.js'
import enumType  from './enum.js'
import {portType} from '../portType.js'

const TYPES = {audio, signal, scalar, note, enum: enumType}

export default TYPES

// The module for a port, by its config or by name.  `portType` is what resolves
// an `auto` port to what it was wired to (see portType.js).
export const typeOf = cfg  => TYPES[portType(cfg)]
export const byName = name => TYPES[name]

// An auto output may follow more than one input -- Math's follows both of its
// operands -- and then it is the WIDEST of them: an audio pair times a mono
// envelope is a pair.  Ranked, so the fold does not depend on the order.
export const widest = (a, b) =>
  (TYPES[b]?.rank ?? 0) > (TYPES[a]?.rank ?? 0) ? b : a
