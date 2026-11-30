// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {clamp, glides} from '../engine/portScale.js'

// How long after the last wheel notch a gesture commits
export const SETTLE = 350


// A gesture over a view that drives its component's ports: live to the worker
// while it runs, and one undo entry when it lands.
//
// LIVE, because a value that waits for the ~30Hz echo lags the hand -- so
// `send` pushes to the worker and into the port's own value, so the picture and
// the column of numbers both move with the gesture.  The value goes with them:
// it is what an undo puts back.
//
// ONE entry, because a step per pointermove would fill the history with a
// single drag.  `hold` records what a port was worth before the gesture touched
// it, and `commit` turns whatever actually moved into one block -- so a drag
// that ends where it started is not an edit at all.
//
// The host brings `leaf` and `setSib` (elemLeaf, which liveInputs carries) and
// names the undo block with the `gestureLabel` option.
export default {
  // Not reactive: a gesture in progress owes an EDIT, not a render
  created() {
    this.from    = null    // what the ports were when the gesture started
    this.settleT = null
  },


  // Whatever gesture is still settling owes an edit, and this is the last
  // moment it can be made: the value has already reached the worker, so
  // dropping it here would be a change with nothing to undo it by
  beforeUnmount() {this.commit()},


  unmounted() {clearTimeout(this.settleT)},


  methods: {
    send(port, val) {
      const cfg = this.leaf.inputs[port]
      if (!cfg) return

      val = clamp(cfg, val)
      this.$root.engine.sendValue(cfg._index, val, glides(cfg))
      cfg.value = val
    },


    // What the gesture is going to have to put back, recorded once
    hold(...ports) {
      this.from ??= {}
      for (const port of ports)
        this.from[port] ??= this.leaf.inputs[port]?.value
    },


    // A gesture with no end of its own -- a wheel -- lands once it stops
    settle() {
      clearTimeout(this.settleT)
      this.settleT = setTimeout(() => this.commit(), SETTLE)
    },


    commit() {
      clearTimeout(this.settleT)

      const from = this.from
      this.from  = null
      if (!from) return

      const moved = Object.keys(from).filter(p =>
        from[p] != undefined && from[p] != this.leaf.inputs[p]?.value)
      if (!moved.length) return

      this.$root.command('begin-block', this.$options.gestureLabel)

      for (const port of moved)
        this.setSib(port, this.leaf.inputs[port].value, from[port])

      this.$root.command('end-block')
    },
  },
}
