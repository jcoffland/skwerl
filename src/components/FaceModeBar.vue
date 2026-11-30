<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// What MODE the thing on screen is in, and what becomes of it -- over the grid
// rather than in the face panel.
//
// It was in the panel's toolbar, beside the layout tools, and that put the one
// control that says "your clicks move elements instead of working them" on a
// panel that can be scrolled away, collapsed, or on another tab.  The mode
// outlives the panel, so it is said where the mode APPLIES: the grid is what
// changes behaviour when Edit UI goes on, so the toggle belongs over the grid.
//
// Only while there is something to be in a mode ABOUT -- inside a compound, or
// editing a library entry.  At the project root there is no face to lay out,
// and a permanently greyed-out corner is not information.
//
// A class face keeps its own row in the panel: it is not a mode at all (a class
// face is only ever being laid out) and what becomes of it -- a file under
// src/faces -- is a dev-only decision with five buttons of its own.
import {SaveIcon, XIcon, PencilIcon} from '@lucide/vue'


export default {
  name:       'FaceModeBar',
  components: {SaveIcon, XIcon, PencilIcon},

  computed: {
    editing() {return this.$root.uiEdit},

    // Nothing to say at the project root.  `classFace` is the panel's, not
    // this bar's, and it can be up with no compound open at all.
    shown() {return !!this.$root.compoundStack?.length},

    // The compound being edited IS a library entry (one level deep with a
    // library edit open), so what becomes of it is the LIBRARY's question:
    // saving writes the entry, and closing without it loses the work.  A
    // compound inside the project loses nothing either way -- its Save keeps
    // the edits and closes, its Cancel puts them back (see App.saveCompound).
    onLib() {return this.$root.onLibRoot},
  },
}
</script>


<template lang="pug">
.face-mode-bar.fe-tools(v-if="shown", v-help="'ui.FaceModeBar'")
  //- What becomes of the work, where the work is.  The same pair either way --
  //- keep it and close, or close and ask -- so one editor does not end
  //- differently from the other for being a library entry.
  template(v-if="onLib")
    .fe-tool(title="Save the library component and close the editor",
      @click="$root.saveLibEdit()")
      SaveIcon(:size="16")
    //- Asks before dropping work: closing is not the same decision as
    //- discarding, and only one of them is safe to take silently
    .fe-tool(title="Close the editor", @click="$root.askLibEdit()")
      XIcon(:size="16")
    .fe-sep

  template(v-else)
    .fe-tool(title="Keep the changes and close this compound",
      @click="$root.saveCompound()")
      SaveIcon(:size="16")
    //- Esc is this button: one level, asking if anything was changed
    .fe-tool(title="Close this compound (Esc)", @click="$root.exitCompound()")
      XIcon(:size="16")
    .fe-sep

  //- The mode itself.  The hint only in the mode that needs explaining: with
  //- the pencil lit, what a press does is evident from what it does.
  span.fe-hint(v-if="!editing") controls are live
  .fe-tool(:class="{active: editing}",
    title="Edit the face: move elements, and drag them in from the graph",
    @click="$root.toggleUIEdit()")
    PencilIcon(:size="16")
</template>


<style lang="stylus">
// Over the grid's top-right corner, clear of the canvas rather than in the
// layout: the graph scrolls and zooms under it and this stays put.  Its own
// background, since whatever is behind it is the user's own patch.
.face-mode-bar
  position absolute
  z-index 20
  top 6px
  right 6px
  gap 2px
  padding 3px 5px
  background #0e0e0eee
  border 1px solid #2a2a2a
  border-radius 4px

  .fe-hint
    margin-right 3px
</style>
