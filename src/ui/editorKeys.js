// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {typing, ownsKeys} from './keys.js'
import {ctrlKey, extend} from './pointer.js'


// An editor with a stack of its own claims Ctrl-Z for it while it has the
// keyboard.  Which stack Ctrl-Z means is decided by WHERE the keyboard is --
// the same rule the whole app follows (see App.undo and ui/editHost.js) -- so
// the whole of it is: be focusable, take focus when opened and when pressed in,
// and stop the key before it reaches App's handler on `document`.
//
// Four editors had four versions of this.  Two were identical to the line; the
// face editor's let a text field's Ctrl-Z through to the face and answered no
// Shift-Z at all; and the wave editor never claimed the keyboard, so Ctrl-Z
// inside it undid the patch behind it instead.
//
// The host supplies `hostUndo`/`hostRedo` -- which an `editHost` already has
// (see ui/editHost.js and ui/docEditor.js) -- and its root element carries:
//
//     .my-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
export default {
  mounted() {
    // Opened means focused, so Ctrl-Z is THIS editor's from the first keystroke.
    // Without it an editor only claimed the keyboard once something in it had
    // been clicked: open the panel, press Ctrl-Z, and the graph undid instead,
    // which is not what the editor in front of you should do.
    //
    // After the render flush, and only when it is actually on show -- these
    // mount inside a `v-show`n tab, and one that came up on a tab nobody is
    // looking at must not take the keyboard off the grid.  (It was a
    // `setTimeout` waiting on a hidden-for-a-tick measure that no longer
    // happens; see ui/elBox.js.)
    this.$nextTick(() => {
      if (!this.$el?.offsetParent) return
      this.$el.focus({preventScroll: true})
      this.claimKeys()
    })
  },


  beforeUnmount() {
    // By value: what the root holds is its reactive copy
    if (this.$root.keyScope?.join() == this.undoScope?.join())
      this.$root.keyScope = null
  },


  methods: {
    // ...and what the menu bar's Undo means, which is not a keystroke: the
    // editor last pressed in, until the grid is (see App.keyScope).  One with
    // a stack of its own that is not the document's -- a class face, a file
    // in the wave editor -- has no scope, and the bar means the grid.
    claimKeys() {this.$root.keyScope = this.undoScope ?? null},


    // Whether this editor's stack is what Ctrl-Z means right now.  It usually
    // is; the face editor is the exception, since a COMPOUND's face edits are
    // commands on its sub-editor's history, which App's undo already reaches.
    keysMine() {return true},


    onKeys(e) {
      if (!ctrlKey(e) || !this.keysMine()) return

      const k = e.key.toLowerCase()
      if (k != 'z' && k != 'y') return
      if (typing(e.target)) return    // a text field keeps its native undo

      e.preventDefault()
      e.stopPropagation()             // App's own handler is on `document`

      if (k == 'y' || extend(e)) this.hostRedo()
      else this.hostUndo()
    },


    // A press anywhere in the editor claims the keyboard for it -- unless a
    // child already took it (a lane view focuses itself for Delete), or the
    // press landed on a control that answers keys itself, which focusing the
    // root would take them away from.
    //
    // Focus follows the pointer into the EDITOR rather than onto any one thing:
    // a face is dragged, and what was last pressed is an element, which is not
    // something that can hold focus.
    takeFocus(e) {
      this.claimKeys()
      if (ownsKeys(e.target)) return
      if (!this.$el.contains(document.activeElement) ||
          document.activeElement == document.body)
        this.$el.focus({preventScroll: true})
    },
  },
}
