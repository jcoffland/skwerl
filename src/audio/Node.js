// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A relay: one input, one output, nothing in between.  It exists so a fan-out
// can be re-pointed in one move -- put a Node between a gate and the ten things
// it drives, and changing the source is one connection to drag instead of ten.
//
// It is not a DSP node and never runs.  `passthrough` tells the graph to
// resolve straight through it (see AudioGraph._throughRelays), so every
// consumer holds the real producer's buffer: nothing is allocated for it, no
// step is compiled, and each consumer's transfer is chosen from the producer's
// type exactly as if the wire were direct.
//
// Which is also why its ports are typeless.  The types are never consulted --
// audio, signal, scalar or enum, whatever the producer sends is what arrives,
// with no copy and no conversion in between.
export default class Node {
  static get config() {
    return {
      passthrough: true,

      inputs:  {in:  {type: 'auto'}},
      outputs: {out: {type: 'auto'}},
    }
  }
}
