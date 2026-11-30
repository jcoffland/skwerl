// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import GridAction from './GridAction.js'
import {clampSize} from '../engine/grow.js'
import {layoutOf, sizeTo} from '../engine/layout.js'


export default class ResizeGridAction extends GridAction {
  type = 'resize'


  constructor(grid, id) {
    super(grid)
    this.id = id
  }


  onStart(e) {
    const at   = layoutOf(this.grid.components[this.id])
    this.start = {x: e.clientX, y: e.clientY, w: at.width, h: at.height}
  }


  onMove(e) {
    const grid         = this.grid
    const {x, y, w, h} = this.start
    const newW = Math.round((e.clientX - x) / grid.scaledGridSize + w)
    const newH = Math.round((e.clientY - y) / grid.scaledGridSize + h)

    const comp   = grid.components[this.id]
    const at     = layoutOf(comp)
    const resize = comp.resize
    // An axis a growing component grows on belongs to the count, not the grip:
    // growSize puts it back anyway (see engine/grow.js), so the grip only moves
    // the other one -- a Lanes is as wide as you like, as tall as it has
    // lanes.
    const grow   = comp.grow
    const held   = clampSize(resize, newW, newH)
    const bounds = {
      x:      at.x,
      y:      at.y,
      width:  grow?.x ? at.width  : held.width,
      height: grow?.y ? at.height : held.height,
    }

    if (grid.canPlaceComponent(bounds, this.id))
      sizeTo(comp, bounds.width, bounds.height)
  }


  onEnd(e) {
    const grid = this.grid
    const id   = this.id
    const at   = layoutOf(grid.components[id])
    const dw   = at.width  - this.start.w
    const dh   = at.height - this.start.h

    if (dh || dw) {
      const data = {
        id,
        width:     at.width,
        height:    at.height,
        oldWidth:  this.start.w,
        oldHeight: this.start.h,
      }
      grid.command('rsz-comp', data)
    }
  }
}