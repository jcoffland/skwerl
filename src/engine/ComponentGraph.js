const connectedTo = (con, id) => {
  return con[0].startsWith(`${id}.`) || con[1].startsWith(`${id}.`)
}


const conEq = (a, b) => {return a[0] == b[0] && a[1] == b[1]}


export default class ComponentGraph {
  constructor(graph = {}) {
    this.listeners = []
    this.graph = graph
    this.graph.components  = graph.components  || {}
    this.graph.connections = graph.connections || []

    if (Object.keys(this.graph.components).length ||
      this.graph.connections.length)
      throw TypeError('Graph must be loaded with Graph.load()')
  }


  addListener(listener) {this.listeners.push(listener)}


  static parsePath(path) {
    const [id, ...rest] = path.split('.')
    return [id, rest.join('.')]
  }


  static parseConnection(con) {
    return ComponentGraph.parsePath(
      con[0]).concat(ComponentGraph.parsePath(con[1]))
  }


  onCommand(cmd, data) {
    for (const listener of this.listeners)
      listener(cmd, data)
  }


  onReset(oldComponents, oldConnections) {}
  onAddComponent(id, config) {}
  onDelComponent(id, oldComp) {}
  onRszComponent(id, width, height, oldWidth, oldHeight) {}
  onMovComponents(id, newPos, oldPos) {}
  onAddConnection(con) {}
  onDelConnection(oldCon) {}
  onSetValue(id, port, newVal, oldVal) {}


  reset() {
    const oldComps = this.graph.components
    const oldCons  = this.graph.connections
    this.graph.components  = {}
    this.graph.connections = []

    this.onReset(oldComps, oldCons)
    this.onCommand('reset')
  }


  load(graph = {}) {
    this.onCommand('begin-load')
    this.reset()

    // Add components
    for (let [id, config] of Object.entries(graph.components || {}))
      this.addComponent({id, config})

    // Make connections
    for (const con of (graph.connections || []))
      this.addConnection(con)

    this.onCommand('end-load')
  }


  addComponent(data) {
    const {id, config} = data

    if (this.graph.components[id]) throw `Component ${id} exists.`
    this.graph.components[id] = config

    this.onAddComponent(id, config)
    this.onCommand('add-comp', data)
  }


  delComponent(id) {
    const remove = this.graph.connections.filter(con => connectedTo(con, id))
    if (remove.length) this.onCommand('begin-block')
    for (const con of remove) this.delConnection(con)

    const comp = this.graph.components[id]
    delete this.graph.components[id]

    this.onDelComponent(id, comp)
    this.onCommand('del-comp', id)
    if (remove.length) this.onCommand('end-block')
  }


  rszComponent(data) {
    const {id, width, height, oldWidth, oldHeight} = data
    const comp  = this.graph.components[id]
    comp.width  = width
    comp.height = height
    this.onRszComponent(id, width, height, oldWidth, oldHeight)
    this.onCommand('rsz-comp', data)
  }


  movComponents(data) {
    for (const [id, pos] of Object.entries(data)) {
      const comp = this.graph.components[id]
      if (!comp) throw `Component ${id} not found.`

      comp.x = pos.endX
      comp.y = pos.endY
    }

    this.onMovComponents(data)
    this.onCommand('mov-comps', data)
  }


  addConnection(con) {
    this.graph.connections.push(con)
    this.onAddConnection(con)
    this.onCommand('add-con', con)
  }


  delConnection(con) {
    this.graph.connections = this.graph.connections.filter(c => !conEq(c, con))
    this.onDelConnection(con)
    this.onCommand('del-con', con)
  }


  setValue(data) {
    const {id, port, start, end} = data

    const comp = this.graph.components[id]
    if (!comp) throw `Component ${id} not found`

    const p = comp.inputs[port]
    if (!p) throw `Input ${port} on component ${id} not found`

    p.value = end
    //console.log(`Set ${id}.inputs.${port}.value=${end}`)

    this.onSetValue(id, port, end, start)
    this.onCommand('set-value', data)
  }


  command(cmd, data) {
    switch (cmd) {
    case 'reset':       this.reset();              break
    case 'load':        this.load(data);           break
    case 'add-comp':    this.addComponent(data);   break
    case 'del-comp':    this.delComponent(data);   break
    case 'rsz-comp':    this.rszComponent(data);   break
    case 'mov-comps':   this.movComponents(data);  break
    case 'add-con':     this.addConnection(data);  break
    case 'del-con':     this.delConnection(data);  break
    case 'set-value':   this.setValue(data);       break
    default:            this.onCommand(cmd, data); break
    }
  }
}
