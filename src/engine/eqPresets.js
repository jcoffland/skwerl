// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {BANDS}  from '../algo/eqBands.js'
import {FORMAT} from './eqFile.js'

// The EQ's built-in settings, in the same shape a `.skwerl-eq` file holds (see
// eqFile.js) -- a preset is a file that happens to ship with the app.
//
// An entry says only what it CHANGES: it is landed over the component's own
// defaults (see eqFile.eqMerge), so a band it leaves out is `off` at the default
// frequency and a global it does not mention is where the class puts it.  That
// is what makes picking one predictable -- nothing carries over from whatever
// was set before.
//
// `Flat` is therefore the empty entry: the defaults alone, read off the ports,
// so it cannot fall behind a change to them.

const band = (type, freq, res = 1, gain = 0) => ({type, freq, res, gain})

// Padded to BANDS with bands that are OFF, so the ones an entry does not use are
// switched off rather than left at their default -- a default band is
// transparent, but it still has a dot in the graph to say it is there.
//
// To the most an EQ has, not to what the component in hand has: a component with
// fewer takes as many of them as it has ports for (see eqFile.eqMerge).
const preset = (bands, globals = {}) => ({
  eq: FORMAT, ...globals,
  bands: [...bands, ...Array.from({length: BANDS - bands.length},
    () => ({type: 'off'}))],
})


export const FLAT = 'Flat'

export default {
  [FLAT]: null,

  'Low Cut': preset([band('hp24', 80)]),

  'High Cut': preset([band('lp24', 8000)]),

  'Rumble & Hiss': preset([band('hp12', 40), band('lp12', 16000)]),

  'Smile': preset([
    band('ls', 120, 1, 6), band('bell', 800, 0.8, -3), band('hs', 8000, 1, 6),
  ]),

  'Air': preset([band('hs', 10000, 0.9, 4)]),

  'De-Mud': preset([band('bell', 300, 1.2, -5), band('bell', 180, 2, -2)]),

  'Telephone': preset([
    band('hp24', 400), band('bell', 1500, 1.5, 6), band('lp24', 3000),
  ]),

  'Kick Punch': preset([
    band('bell', 60, 1.4, 5), band('bell', 350, 1.2, -4),
    band('bell', 3500, 1.5, 3), band('hp12', 25),
  ]),

  'Vocal Presence': preset([
    band('hp12', 90), band('bell', 400, 1.2, -3),
    band('bell', 3000, 1, 3), band('hs', 9000, 0.9, 2),
  ]),
}
