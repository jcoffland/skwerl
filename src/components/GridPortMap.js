export default class GridPortMap {
  constructor() {
    this.dims = {}
  }


  setPortDims(id, name, isOut, dims) {
    this.addComp(id)
    this.dims[id][isOut ? 'outputs' : 'inputs'][name] = dims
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
  }


  delComp(id) {delete this.dims[id]}


  getPortPosition(id, name, isOut) {
    const comp = this.dims[id]
    if (!comp) return
    const port = comp[isOut ? 'outputs' : 'inputs'][name]
    if (!port) return

    return {
      x: comp.dims.x + port.x + port.w / 2 + 14,
      y: comp.dims.y + port.y + port.h / 2 + 17.5,
    }
  }


  findNearByPort(target, minDist = 20) {
    let nearestPort
    let nearestDist = minDist

    for (const [id, comp] of Object.entries(this.dims)) {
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
    }

    return nearestPort
  }
}