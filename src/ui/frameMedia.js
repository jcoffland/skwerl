// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import mediaHolder from './mediaHolder.js'
import registry    from '../engine/MediaRegistry.js'
import {pointsOf}  from '../algo/CurveShape.js'
import {frameOf}   from '../engine/frameDoc.js'
import {elValue, elDataPath} from '../components/uiElement.js'

const raw = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))


// Open and Save for ONE frame of a curve document, from whichever view is
// drawing it -- so every way a frame is authored has them, and not only drawing
// it (Joseph, 2026-10-01).  The views publish them first on the toolbar (see
// ui/panelTools.js, `00:` keys).
//
// A file keeps the frame AS IT IS -- bars stay bars, an expression stays one --
// with its points beside it for anything that reads a curve as points (see
// engine/mediaSave.SAVABLE.Curve).  One that has points alone, as every curve
// file did before, opens as a drawn frame.
//
// The frame is REPLACED, not merged into: frames of two kinds share no keys,
// and a bars frame loaded over a drawn one kept the drawn one's points.
export default {
  mixins:    [mediaHolder],
  // Where the host owns the file -- an oscillator's table, a document open in
  // its own editor -- it saves the table, so the frame has Open alone: a curve
  // from the library into this frame (Joseph, 2026-10-01; FrameEditor `file`)
  inject:    {fileHosted: {default: false}},
  mediaKind: 'curve',
  mediaType: 'Curve',


  computed: {
    fileTools() {
      return [
        {key: 'open', icon: 'folder-open',
          title: this.fileHosted ? 'Open a curve into this frame'
            : 'Open a curve from the library',
          act: () => this.browsing = 'open'},
        !this.fileHosted && {key: 'save', icon: 'floppy-o',
          title: 'Save this shape to the library',
          act: () => this.saveToLibrary()},
      ].filter(Boolean)
    },
  },


  methods: {
    async mediaData(uri) {
      try {
        const file = await registry.json(uri)
        if (file?.frames?.length) return frameOf(file.frames[0])

        const points = pointsOf(file?.points)
        return points ? {kind: 'spline', points} : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    mediaOps(ui, next, patch, inverse) {
      const at = elDataPath(this.comp, ui)
      patch.push(['set', at, next])
      inverse.push(['set', at, raw(elValue(this.comp, ui))])
    },


    mediaComp() {
      return {type: 'Curve',
        data: {frames: [frameOf(elValue(this.comp, this.ui))]}}
    },
  },
}
