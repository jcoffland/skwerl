import Connection        from './Connection.js'
import {moveTo, sizeTo} from './layout.js'
import {normalizeCompound} from './Compound.js'
import {faceLeaf}        from './CompoundMap.js'


export default class ComponentGraph {
  // adopt: wrap an already-populated graph (a compound sub-editor) without
  // re-loading it; normal top-level graphs start empty and are filled by load().
  constructor(graph = {}, adopt = false) {
    this.listeners = []
    this.graph = graph
    this.graph.components  = graph.components  || {}
    this.graph.connections = graph.connections || []

    if (!adopt && (Object.keys(this.graph.components).length ||
      this.graph.connections.length))
      throw TypeError('Graph must be loaded with Graph.load()')
  }


  addListener(listener) {this.listeners.push(listener)}


  removeListener(listener) {
    const i = this.listeners.indexOf(listener)
    if (i != -1) this.listeners.splice(i, 1)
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
  onSetValue(data) {}
  onEdit(data) {}


  // Look up a component config by id.  Flat by default (the worker stores
  // compound leaves as path-keyed entries); the UI graph overrides this to walk
  // into nested compound configs, so a face control edited from outside a
  // compound (id `cid/inner`) resolves to the inner config it keeps nested.
  _resolveComp(id) {return this.graph.components[id]}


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

    // Upgrade compounds to the current face model (idempotent): control proxies
    // that drive an inner input become wireable external inputs.
    if (config.type == 'compound') normalizeCompound(config)

    try {
      this.onAddComponent(id, config)
      this.graph.components[id] = config
      this.onCommand('add-comp', data)
    } catch (e) {console.log('Failed to add component', id, config, e)}
  }


  delComponent(id) {
    const comp = this.graph.components[id]

    const remove = this.graph.connections.filter(
      con => Connection.connectedTo(con, id))
    if (remove.length) this.onCommand('begin-block', `delete ${comp.type}`)
    for (const con of remove) this.delConnection(con)

    delete this.graph.components[id]

    this.onDelComponent(id, comp)
    this.onCommand('del-comp', id)
    if (remove.length) this.onCommand('end-block')
  }


  // Resolved rather than looked up flat: a compound's face is resized from
  // INSIDE it, where it answers to '' (see CompGraphHistory._resolveComp,
  // App.resizeActiveFace).
  rszComponent(data) {
    const {id, width, height, oldWidth, oldHeight} = data
    const comp = this._resolveComp(id)
    if (!comp) throw `Component ${id} not found.`

    sizeTo(comp, width, height)
    this.onRszComponent(id, width, height, oldWidth, oldHeight)
    this.onCommand('rsz-comp', data)
  }


  movComponents(data) {
    for (const [id, pos] of Object.entries(data)) {
      const comp = this.graph.components[id]
      if (!comp) throw `Component ${id} not found.`

      moveTo(comp, pos.endX, pos.endY)
    }

    this.onMovComponents(data)
    this.onCommand('mov-comps', data)
  }


  addConnection(con) {
    if (!Connection.valid(con) || !this.graph.components[con.srcID] ||
      !this.graph.components[con.dstID] ||
      !this.graph.components[con.srcID].outputs[con.srcPort] ||
      !this.graph.components[con.dstID].inputs[con.dstPort])
      return console.log('Attempt to add invalid connection', con)

    try {
      this.graph.connections.push(con)
      this.onAddConnection(con)
      this.onCommand('add-con', con)
    } catch (e) {console.log('Failed to add connection', con, e)}
  }


  delConnection(con) {
    if (!Connection.valid(con))
      return console.log('Attempt to delete invalid connection', con)

    this.graph.connections =
      this.graph.connections.filter(c => !Connection.equals(c, con))
    this.onDelConnection(con)
    this.onCommand('del-con', con)
  }


  // `sib` names a port of the component the element `port` shows, rather than
  // what the element itself drives: a view setting something it draws around --
  // a scope's window, a keyboard's scale, a plot's range.  Addressed by
  // (component, element, port) and never by the leaf's path, so a face element
  // re-pointed or a library restructured cannot strand it; the element resolves
  // to its leaf again on load (see CompoundMap.faceLeaf).
  setValue(data) {
    const {id, port, sib, key = 'value', start, end} = data

    const comp = this._resolveComp(id)
    if (!comp) throw `Component ${id} not found`

    const target = sib == undefined ? comp : faceLeaf(comp, port)
    const name   = sib ?? port

    if (name != undefined) {
      const p = target.inputs?.[name]
      if (!p) throw `Input ${name} on component ${id} not found`

      p[key] = end

    } else target[key] = end

    //console.log(`Set ${id}.inputs.${name}.${key}=${end}`)

    // A linked compound stores its face and nothing else, so a sibling write
    // made through one has nowhere else to live (see refConfig).  Kept for
    // every compound, since a save takes only what its own kind needs
    // (see CompoundMap.faceOwn).
    //
    // Its own key and NOT `state[port]`: that one is the hoist's, rebuilt from
    // the leaf on every face edit and replaced outright by an expansion, so a
    // record left there is one nothing can rely on finding.
    if (sib != undefined && comp.type == 'compound')
      (((comp.writes ??= {})[port] ??= {})[sib] ??= {})[key] = end

    this.onSetValue({...data, key})
    this.onCommand('set-value', data)
  }


  // Base does not apply the patch; each subclass applies it once to the
  // config it owns (see onEdit) since patch ops are not idempotent.
  applyEdit(data) {
    if (!this._resolveComp(data.id)) throw `Component ${data.id} not found`

    this.onEdit(data)
    this.onCommand('edit', data)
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
    case 'edit':        this.applyEdit(data);      break
    default:            this.onCommand(cmd, data); break
    }
  }
}
