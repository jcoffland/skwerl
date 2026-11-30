// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// How a component's share of the audio block turns into the ring drawn around
// it.  Log scaled: almost everything in a patch sits under a few percent, and a
// linear ramp would leave the whole grid green and say nothing.
//
// Below MIN there is no ring at all, which is what keeps the grid readable --
// the eye goes to the handful of components that actually cost something.

export const MIN   = 0.003   // share of a block below which nothing is drawn
export const MAX   = 0.30    // ...and at which the ring is fully red
export const STEPS = 24      // quantized, so a jittering value stops repainting
export const SPIKE = 256     // packed above the level

// Share of a report's blocks a component has to spike in before it counts as
// spiking.  The engine decides what a spike is (see BufferEngine's SPIKE_SHARE);
// needing several of them is what tells a component that really does it from a
// stray scheduling hiccup, which lands on whatever step was running.
export const SPIKE_RATE = 0.05


// Level and spike in one integer, so the UI can compare with != and only
// repaint what moved.
export const cpuPack = (share, spike) => {
  if (share < MIN) return 0

  const t = Math.log(share / MIN) / Math.log(MAX / MIN)
  const level = Math.max(1, Math.min(STEPS, Math.round(STEPS * t)))

  return level | (spike ? SPIKE : 0)
}


export const cpuLevel = packed => (packed & (SPIKE - 1)) / STEPS


// Green through amber to red, brighter as it climbs
export const cpuColor = packed => {
  const t = cpuLevel(packed)
  return `hsl(${120 - 120 * t}, 90%, ${40 + 18 * t}%)`
}
