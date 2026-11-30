// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import GridAction from './GridAction.js'


export default class PanGridAction extends GridAction {
  type = 'pan'


  onStart(e) {
    this.x = e.clientX
    this.y = e.clientY
    e.preventDefault()
  }


  onMove(e) {
    const grid = this.grid
    const dx   = e.clientX - this.x
    const dy   = e.clientY - this.y
    grid.panX += dx
    grid.panY += dy
    this.x = e.clientX
    this.y = e.clientY
    grid.constrainPan()
  }
}