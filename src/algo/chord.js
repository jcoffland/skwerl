// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The lanes of a Chord Maker: what a column means, and the grid it snaps to.
//
// The audio node and its face both read from here, so what is drawn is what is
// heard.  A voice past what is stored takes the lane's `fill` -- unison, and
// the velocity it came in with -- so growing the stack adds voices that change
// nothing until they are moved.

export const LANES = [
  {key: 'pitch', label: 'Pitch',    min: -36, max: 36, step: 1,      fill: 0},
  {key: 'vel',   label: 'Velocity', min: 0,   max: 1,  step: 1 / 32, fill: 1},
]

export const LANE        = Object.fromEntries(LANES.map(l => [l.key, l]))
export const LANE_KEYS   = LANES.map(l => l.key)
export const LANE_LABELS = Object.fromEntries(LANES.map(l => [l.key, l.label]))

// The component's config.data.  A function, so no two instances end up sharing
// one array.
export const defaults = () => ({lane: 'pitch', pitch: [], vel: []})


// Onto the lane's own grid.  Both steps divide a power of two, so the rounding
// is exact and a snapped value never drifts off the grid it was snapped to.
export function snap(lane, v) {
  const {min, max, step} = LANE[lane]
  const s = Math.round(v / step) * step
  return s < min ? min : max < s ? max : s
}


// What each of `n` voices gets in this lane
export const laneVals = (data, lane, n) => {
  const vals = data?.[lane] ?? []
  const fill = LANE[lane].fill
  return Array.from({length: n}, (_, i) => vals[i] ?? fill)
}
