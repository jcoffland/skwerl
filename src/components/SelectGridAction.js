// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import GridAction from './GridAction.js'
import {layoutOf} from '../engine/layout.js'


export default class SelectGridAction extends GridAction {
  type = 'select'


  // `ui` bands over the UI ELEMENTS a face is built from rather than over the
  // components, which is what the band means while a face is being laid out
  // (see Grid.onPointerDown, GraphPane.faceSel)
  constructor(grid, ui = false) {
    super(grid)
    this.ui = ui
  }


  get style() {
    const {x, y, width, height} = this.box
    if (!width || !height) return {}

    return {
      left:   `${x}px`,
      top:    `${y}px`,
      width:  `${width}px`,
      height: `${height}px`
    }
  }


  onStart(e) {
    const grid     = this.grid
    this.start     = grid.getRelativeCoords(e)
    this.box       = {x: this.start.x, y: this.start.y, width: 0, height: 0}
    this.from      = {x: e.clientX, y: e.clientY}   // window px, for the UI band
    this.selection = new Set(this.ui ? grid.faceSel.keys : grid.selection)
  }


  onMove(e) {
    const grid  = this.grid
    const pos   = grid.getRelativeCoords(e)
    const start = this.start
    const minX  = Math.min(start.x, pos.x)
    const minY  = Math.min(start.y, pos.y)
    const maxX  = Math.max(start.x, pos.x)
    const maxY  = Math.max(start.y, pos.y)

    this.box = {
      x:      minX,
      y:      minY,
      width:  maxX - minX,
      height: maxY - minY
    }

    if (this.ui) return this.selectUI(e)

    // Update selection from box bounds
    const selection = new Set([...this.selection])

    for (const [id, comp] of Object.entries(grid.components)) {
      const at = layoutOf(comp)
      const cl = at.x * grid.gridSize
      const ct = at.y * grid.gridSize
      const cr = cl + at.width  * grid.gridSize
      const cb = ct + at.height * grid.gridSize

      if (!(maxX < cl || cr < minX || maxY < ct || cb < minY))
        selection.add(id)
    }

    grid.selection = selection
  }


  // Elements are placed by the DOM and not by the graph -- they sit inside
  // components, at whatever size the component gives them -- so they are hit
  // tested where they are DRAWN, in window px, as the face editor's own band
  // does.  Only the ones a face can take carry a key (see UIView).
  selectUI(e) {
    const f    = this.from
    const l    = Math.min(f.x, e.clientX), r = Math.max(f.x, e.clientX)
    const t    = Math.min(f.y, e.clientY), b = Math.max(f.y, e.clientY)
    const keys = new Set(this.selection)

    for (const el of document.querySelectorAll('[data-ui-key]')) {
      const box = el.getBoundingClientRect()
      if (!(box.right < l || r < box.left || box.bottom < t || b < box.top))
        keys.add(el.dataset.uiKey)
    }

    this.grid.faceSel.keys = keys
  }
}