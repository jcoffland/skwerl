import ComponentGraph from './ComponentGraph.js'
import Connection     from './Connection.js'
import Patch          from './Patch.js'
import {hoistConfig, pubState} from './CompoundMap.js'
import {buildFace, buildFaces} from './faces.js'

const deepCopy = o => JSON.parse(JSON.stringify(o))


export default class CompGraphHistory extends ComponentGraph {
  constructor(graph = {}, adopt = false) {
    super(graph, adopt)
    this._inLoad    = false
    this._inUndo    = false
    this._inRedo    = false
    this._transient = false
    this._undo      = []
    this._redo      = []
    this._blockDesc = []
  }


  // Edits between begin/end-transient apply to the graph but are not recorded
  // on the undo/redo stacks -- used for live, throwaway edits (e.g. a wire cut
  // while dragging) so putting things back leaves no trace
  _push(cmd, data, desc) {
    if (this._inLoad || this._transient) return

    //console.log('push', this._inUndo ? 'redo' : 'undo', cmd, desc)

    // Store it
    const stack = this._inUndo ? this._redo : this._undo
    stack.push([cmd, data, desc])

    // Clear redo if we've moved on
    if (!this._inUndo && !this._inRedo) this._redo.length = 0

    // Limit size
    if (600 < stack.length) stack.splice(0, 100)
  }


  set history(hist) {
    this._undo = hist.undo || []
    this._redo = hist.redo || []
  }


  get history() {return {undo: this._undo, redo: this._redo}}


  onCommand(cmd, data) {
    switch (cmd) {
    case 'begin-load':  this._inLoad = true;       break
    case 'end-load':    this._inLoad = false;      break
    case 'begin-undo':  this._inUndo = true;       break
    case 'end-undo':    this._inUndo = false;      break
    case 'begin-redo':  this._inRedo = true;       break
    case 'end-redo':    this._inRedo = false;      break
    case 'begin-transient': this._transient = true;  break
    case 'end-transient':   this._transient = false; break

    case 'begin-block':
      this._push('end-block')
      this._blockDesc.push(data)
      break

    case 'end-block':
      this._push('begin-block', this._blockDesc.pop())
      break
    }

    super.onCommand(cmd, data)
  }


  onReset(oldComps, oldCons) {
    const graph = {
      components:  deepCopy(oldComps),
      connections: deepCopy(oldCons)
    }
    this._push('load', graph, 'load project')
  }


  // A class component's face is laid out HERE, over whatever schema arrived --
  // a project's, a paste's, or the one the worker echoed back after rebuilding
  // the ports from the class.  So a designed face reaches every instance of it,
  // a layout saved by an older build is replaced rather than restored, and the
  // audio thread never has a say in how anything looks (see engine/faces.js).
  //
  // A compound has no class to lay one out from -- its own face is authored and
  // arrives with it -- but its INTERNALS do, and they arrive nested here rather
  // than through a call of their own (see buildFaces).
  onAddComponent(id, config) {
    buildFaces(config)
    this._push('del-comp', id, config.type)
  }


  onDelComponent(id, oldComp) {
    if (!oldComp) return
    const config = deepCopy(oldComp)
    this._push('add-comp', {id, config}, oldComp.type)
  }


  onRszComponent(id, width, height, oldWidth, oldHeight) {
    const desc = this._resolveComp(id).type
    const data = {
      id,
      width:     oldWidth,
      height:    oldHeight,
      oldWidth:  width,
      oldHeight: height,
    }
    this._push('rsz-comp', data, desc)
  }


  onMovComponents(data) {
    const revData = {}
    for (const [id, pos] of Object.entries(data))
      revData[id] = {
        startX: pos.endX,
        startY: pos.endY,
        endX:   pos.startX,
        endY:   pos.startY,
      }

    this._push('mov-comps', revData)
  }


  onAddConnection(con) {this._push('del-con', con, Connection.toString(con))}
  onDelConnection(con) {this._push('add-con', con, Connection.toString(con))}


  // The inverse carries `sib` with it: what it undoes is the sibling port, not
  // the element it was set through (see ComponentGraph.setValue).
  onSetValue(data) {
    const {id, port, sib, key, start, end} = data
    const desc = [id, sib ?? port, key].filter(v => v != undefined).join('.')
    this._push('set-value', {...data, start: end, end: start}, desc)
  }


  // Resolve `cid/inner[/deeper]` into the config the UI keeps nested inside the
  // compound, so a face control driven from outside the compound (or an edit
  // replayed by undo) lands on the same config the proxy renders.
  _resolveComp(id) {
    if (id === '') return this._self   // the sub-editor's own compound (face edit)
    const parts = id.split('/')
    let comp = this.graph.components[parts[0]]
    for (let i = 1; i < parts.length && comp; i++)
      comp = comp.data?.graph?.components?.[parts[i]]
    return comp
  }


  // An edit naming an element of a compound belongs to what that element
  // publishes: the UI addresses the interface, and the worker puts the same
  // patch on the leaf behind it (see AudioGraph.onEdit).  Anything else owns
  // its data itself.
  _editTarget(id, port) {
    const comp = this._resolveComp(id)
    if (port == undefined || comp.type != 'compound') return comp

    // The bag the hoist published, which IS the leaf's -- an edit through the
    // face and an edit inside the compound are two names for one thing.  Where
    // there has been no hoist yet the declaration takes the write, which is
    // where a linked instance keeps it anyway (see CompoundMap.pubState).
    const el = pubState(comp, port) ?? ((comp.state ??= {})[port] ??= {})
    el.data ??= {}

    return el
  }


  onEdit({id, port, patch, inverse, desc}) {
    const target = this._editTarget(id, port)
    Patch.apply(target, patch)

    // A strip added or deleted changes the port set, and a face is a function
    // of that -- so it is laid out again rather than carried in the patch,
    // which is what keeps a stale layout off the undo stack (see strips.js,
    // stripEdit).
    if (target.grow && target.type) buildFace(target.type, target)

    // A face edit can add an element or re-point one at another endpoint, so
    // what the face publishes has to be worked out again -- from the internals,
    // which are in reach here (a linked compound's face cannot be edited).  The
    // worker does the same over its own copy.
    if (port == undefined && target.data?.graph)
      hoistConfig(target, id || undefined)

    desc = desc || `edit ${id}`
    this._push('edit', {id, port, patch: inverse, inverse: patch, desc}, desc)
  }


  _do(cb, stack) {
    if (!stack.length) return

    let depth = 0

    do {
      const [cmd, data] = stack.pop()

      switch (cmd) {
      case 'begin-block': depth++; break
      case 'end-block':   depth--; break
      }

      cb(cmd, data)
    } while (stack.length && depth)
  }


  undo(cb = this.command) {
    if (!this._undo.length) throw TypeError('Undo stack empty')
    cb('begin-undo')
    this._do(cb, this._undo)
    cb('end-undo')
  }


  redo(cb = this.command) {
    if (!this._redo.length) throw TypeError('Redo stack empty')
    cb('begin-redo')
    this._do(cb, this._redo)
    cb('end-redo')
  }


  clearHistory() {this._undo.length = this._redo.length = 0}


  _getDesc(undo) {
    const stack = undo ? this._undo : this._redo
    if (!stack.length) return ''

    const [cmd, data, desc] = stack[stack.length - 1]
    switch (cmd) {
    case 'del-comp':    return `${undo ? 'add' : 'delete'} ${desc}`
    case 'add-comp':    return `${undo ? 'delete' : 'add'} ${desc}`
    case 'rsz-comp':    return `resize ${desc}`
    case 'mov-comps':   return 'move'
    case 'add-con':     return `${undo ? 'delete' : 'add'} ${desc}`
    case 'del-con':     return `${undo ? 'add' : 'delete'} ${desc}`
    case 'set-value':   return `set ${desc}`
    case 'edit':        return desc
    case 'begin-block': return data
    }
  }


  get undoState() {
    return {
      canUndo: !!this._undo.length,
      canRedo: !!this._redo.length,
      undoDesc: this._getDesc(true),
      redoDesc: this._getDesc(false),
    }
  }
}