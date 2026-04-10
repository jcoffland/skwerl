<script>
const portsEqual = (a, b) => {
  return a?.id == b?.id && a?.port == b?.port && a?.out == b?.out
}


export default {
  name: 'GridPortSnap',


  data() {
    return {
      snapPort: null,
    }
  },


  methods: {
    updateSnapPort(e) {
      this.snapPort = null

      if (!this.action || this.action.type == 'connect') {
        const pos  = this.getRelativeCoords(e)
        const port = this.findNearByPort(pos.x, pos.y)

        if (port && (this.action?.type != 'connect' || !port.out))
          this.snapPort = port
      }
    },


    findNearByPort(x, y, minDist = 20) {
      let nearestPort
      let nearestDist = minDist

      for (const [id, comp] of Object.entries(this.components)) {
        for (let out = 0; out < 2; out++) {
          const ports = Object.keys(comp[out ? 'outputs' : 'inputs'])

          for (let i = 0; i < ports.length; i++) {
            const port = ports[i]
            const pos  = this.getPortPosition(id, port, out)
            if (!pos) continue

            const dx = pos.x - x
            const dy = pos.y - y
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
    },


    isPortActive(port) {return portsEqual(port, this.snapPort)},
  }
}
</script>
