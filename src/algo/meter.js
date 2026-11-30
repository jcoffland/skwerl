// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A meter's ballistics: it rises to this block's level at once and falls from
// it slowly.
//
// State reaches the UI about every 67ms (see engine/Updater.js) and carries
// whatever the one 2.7ms block it found there held, so a level that is only
// this block's is a 4% sample of the signal -- a kick lands in the gap more
// often than not, and the meter misses beats.  A release long enough to outlive
// that gap is what makes every hit visible.  Below the display's own -60dB
// floor there is nothing left to draw, so it stops there rather than creeping
// down through the denormals.

const rate   = globalThis.sampleRate ?? 48000
const hConst = Math.exp(-_BLOCK_ / (0.25 * rate))   // 250ms release

export const hold = (level, block, min = 1e-6) => {
  const held = level * hConst
  return held < min ? block : Math.max(block, held)
}
