// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {elLeaf} from '../components/uiElement.js'


// The component a view is drawing, for everything besides the one thing the
// element itself is bound to: a scope's window, a keyboard's scale, a plot's
// range.  On a class component's face that is the component; on a compound's
// face it is the leaf the element stands for, whose ports the hoist publishes
// under the element (see CompoundMap.faceLeaf).
//
// So a view reads `leaf.inputs.x` where it would have read `comp.inputs.x`, and
// draws the same thing wherever it is put.  It still ADDRESSES `comp` -- an
// edit or a value names this component and this element, never a path inside
// it (see the `sib` half of ComponentGraph.setValue).
export default {
  computed: {
    leaf() {return elLeaf(this.comp, this.ui)},
  },


  methods: {
    // Set a port of that component which this element does not itself drive.
    // Undoable, and correct on a compound's face, where the port has no name on
    // the face at all.  A no-op is dropped rather than filling the undo stack:
    // a gesture that ends where it started is not an edit.
    setSib(sib, end, start = this.leaf.inputs[sib]?.value) {
      if (start === end) return
      this.$root.command('set-value',
        {id: this.compID, port: this.port, sib, start, end})
    },
  },
}
