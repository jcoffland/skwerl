// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive} from 'vue'


export default class GridPortMap {
  constructor() {
    this.dims  = reactive({})
    this.dirty = true
  }


  get bounds() {
    if (this.dirty) this.computeBounds()
    return this._bounds
  }


  computeBounds() {
    this.dirty = false
    if (!Object.keys(this.dims).length) return this._bounds = undefined

    const bounds = this._bounds = {
      min: {x:  Infinity, y:  Infinity},
      max: {x: -Infinity, y: -Infinity}
    }

    for (const comp of Object.values(this.dims)) {
      const dims = comp.dims
      bounds.min.x = Math.min(bounds.min.x, dims.x)
      bounds.min.y = Math.min(bounds.min.y, dims.y)
      bounds.max.x = Math.max(bounds.max.x, dims.x + dims.w)
      bounds.max.y = Math.max(bounds.max.y, dims.y + dims.h)
    }
  }


  // `anchor` is where a wire meets the element, in its own coordinates; the
  // middle of it where the element does not say (see UIView.anchor).
  setPortDims(id, name, isOut, dims, anchor) {
    this.addComp(id)
    this.dims[id][isOut ? 'outputs' : 'inputs'][name] = {...dims, anchor}
  }


  delPortDims(id, name, isOut) {
    if (this.dims[id]) delete this.dims[id][isOut ? 'outputs' : 'inputs'][name]
  }


  addComp(id) {
    if (!this.dims[id]) this.dims[id] = {inputs: {}, outputs: {}}
  }


  setCompDims(id, dims) {
    this.addComp(id)
    this.dims[id].dims = dims
    this.dirty = true
  }


  delComp(id) {
    delete this.dims[id]
    this.dirty = true
  }


  getPortPosition(id, name, isOut) {
    const comp = this.dims[id]
    if (!comp) return
    const port = comp[isOut ? 'outputs' : 'inputs'][name]
    if (!port) return

    const at = port.anchor ?? {x: port.w / 2, y: port.h / 2}

    return {
      x: comp.dims.x + port.x + at.x + 14,
      y: comp.dims.y + port.y + at.y + 17.5,
    }
  }


  findNearByPort(target, minDist = 20) {
    let nearestPort
    let nearestDist = minDist

    for (const [id, comp] of Object.entries(this.dims))
      for (let out = 0; out < 2; out++) {
        const ports = Object.keys(comp[out ? 'outputs' : 'inputs'])

        for (let i = 0; i < ports.length; i++) {
          const port = ports[i]
          const pos  = this.getPortPosition(id, port, out)
          if (!pos) continue

          const dx = pos.x - target.x
          const dy = pos.y - target.y
          if (minDist < Math.abs(dx) || minDist < Math.abs(dy)) continue

          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist < nearestDist) {
            nearestPort = {id, port, out, pos}
            nearestDist = dist
          }
        }
      }

    return nearestPort
  }
}