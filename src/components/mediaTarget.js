// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {dragKinds, mediaURIs} from './mediaDrag.js'
import {parse} from '../engine/MediaRegistry.js'
import {MEDIA} from '../ui/uiKinds.js'

// Which kinds a face entry takes, or null for one that takes none -- a knob, or
// a display.  What the entry names, else what the kind of element takes
// anywhere (see ui/uiKinds.js): a compound's face entry names nothing, and it
// draws the same element.
export const entryTakes = e => e?.media ?? (e?.ui && MEDIA[e.ui]) ?? null


// An element that takes a media drag.  What a kind LANDS as belongs to the view
// inside -- `onMediaDrop(uri, uris)` on it -- and what is here is only the
// gesture: which kinds this element takes, whether the drag is one of them, and
// the highlight while it is over.
//
// Shared because a face element is drawn in two places that can be dropped on:
// its cell of the grid (UIView) and the bottom panel (PanelView).  An EQ setting
// dropped on the curve has to work wherever the curve is.
//
// A host supplies two things:
//
//   dropEntry   the face entry, whose `media` says which kinds it takes
//   dropView    the view inside it, which is what actually takes the drop
export default {
  data() {return {dropping: false}},


  computed: {
    // The element does the work through onMediaDrop(uri, uris) on the view
    accepts() {return entryTakes(this.dropEntry)},
  },


  methods: {
    // A media drag this element takes stops here: let it reach the grid too and
    // the drop would also build a second component behind this one.  One item
    // it takes is enough -- the rest are dropped on the way in (see onMediaDrop).
    takes(e) {return dragKinds(e).some(k => this.accepts?.includes(k))},


    onMediaOver(e) {
      if (!this.takes(e)) return

      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      this.dropping = true
    },


    onMediaLeave() {this.dropping = false},


    onMediaDrop(e) {
      if (!this.takes(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.dropping = false

      const uris = mediaURIs(e).filter(u => this.accepts.includes(parse(u).kind))
      this.dropView?.onMediaDrop?.(uris[0], uris)
    },
  },
}
