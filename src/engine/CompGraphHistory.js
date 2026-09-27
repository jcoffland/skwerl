import ComponentGraph from './ComponentGraph.js'
import Connection     from './Connection.js'
import Patch          from './Patch.js'
import {hoistConfig, pubState, faceStrip} from './CompoundMap.js'
import {buildFace, buildFaces, schemaOnly} from './faces.js'
import {refConfig}  from './Libraries.js'
import {OWNED}      from './portConfig.js'
import History, {commonPath, dataTag} from './History.js'

const deepCopy = o => o === undefined ? o : JSON.parse(JSON.stringify(o))


// What putting a deleted component back needs, and no more.  The worker builds
// a class component from its type, its data and what each input owns, and the
// echo brings back everything the class declares (see AudioComponent,
// AudioGraph.onAddComponent) -- a Console stored 3KB of face for 94 bytes of
// that.  A compound goes as a save stores it (see CompoundMap.faceStrip,
// Libraries.refConfig), its leaves the same way.  No `_` keys: those are
// caches and indices the component it came from was handed.
function kept(c) {
  if (c.type == 'compound') {
    if (c.ref) return refConfig(c)

    const out   = faceStrip(c)
    const graph = out.data.graph
    const comps = Object.fromEntries(Object.entries(graph.components ?? {})
      .map(([id, inner]) => [id, kept(inner)]))
    return {...out, data: {...out.data, graph: {...graph, components: comps}}}
  }

  const out = {...schemaOnly(c), layout: c.layout, inputs: {}}
  delete out.outputs

  // A value at its default is what the rebuild gives anyway
  for (const [port, cfg] of Object.entries(c.inputs ?? {})) {
    const own = OWNED.filter(k => cfg[k] !== undefined &&
      !(k == 'value' && cfg.value === cfg.default))
    if (own.length) out.inputs[port] = Object.fromEntries(own.map(k => [k, cfg[k]]))
  }

  return out
}

const keptCopy = c => JSON.parse(JSON.stringify(kept(c),
  (k, v) => k.startsWith('_') ? undefined : v))


// The UI's copy of a graph, kept in step with the worker's echoes, and the
// one place an inverse can be worked out: it holds the state an edit replaced.
// Each inverse goes to `sink`, the document's history, with what it touched
// and what it did (see History).  One of these holds the whole project,
// compound internals included -- they are nested in their compound's config
// here, where the worker holds them flat by path (see `_graphOf`).
//
// Standing alone it keeps a history of its own, undone into itself, which is
// what a test drives; the app hands it the document's.
export default class CompGraphHistory extends ComponentGraph {
  constructor(graph = {}, adopt = false) {
    super(graph, adopt)
    this._inLoad    = false
    this._transient = false
    // A copy per step, as the worker's echo is one: what goes into the graph
    // must never be the entry's own object (see onEdit)
    this.sink = new History((cmd, data) => this.command(cmd, deepCopy(data)))
  }


  // The history this records into, told which components are still here: a
  // group cancelled after its component went has nothing left to put back
  get sink()  {return this._sink}
  set sink(h) {
    this._sink = h
    h.alive = (cmd, d) => cmd != 'edit' || !!this._resolveComp(d.id)
  }


  // Edits between begin/end-transient apply to the graph but are not recorded
  // -- live, throwaway edits (e.g. a wire cut while dragging) so putting
  // things back leaves no trace
  _push(cmd, data, desc, tags) {
    if (this._inLoad || this._transient) return
    this.sink.push(cmd, data, desc, tags)
  }


  onCommand(cmd, data) {
    switch (cmd) {
    case 'begin-load':  this._inLoad = true;       break
    case 'end-load':    this._inLoad = false;      break
    case 'begin-transient': this._transient = true;  break
    case 'end-transient':   this._transient = false; break

    case 'begin-block': case 'end-block':
    case 'begin-undo': case 'end-undo': case 'begin-redo': case 'end-redo':
      if (!this._inLoad && !this._transient) this.sink.marker(cmd, data)
      break
    }

    super.onCommand(cmd, data)
  }


  onReset(oldComps, oldCons) {
    const graph = {
      components:  deepCopy(oldComps),
      connections: deepCopy(oldCons)
    }
    this._push('load', graph, 'load project', [''])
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
    this._push('del-comp', id, `add ${config.type}`, [id])
  }


  onDelComponent(id, oldComp) {
    if (!oldComp) return
    this._push('add-comp', {id, config: keptCopy(oldComp)},
      `delete ${oldComp.type}`, [id])
  }


  // A compound's box is its face's as well, so it is also the compound's own
  // data: its face resized from inside it is a step there (see App.gridScope)
  onRszComponent(id, width, height, oldWidth, oldHeight) {
    const desc = this._resolveComp(id).type
    const data = {
      id,
      width:     oldWidth,
      height:    oldHeight,
      oldWidth:  width,
      oldHeight: height,
    }
    this._push('rsz-comp', data, `resize ${desc}`,
      [id + '#', ...desc == 'compound' ? [dataTag(id, undefined, ['layout'])] : []])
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

    this._push('mov-comps', revData, 'move',
      Object.keys(data).map(id => id + '#'))
  }


  onAddConnection(con) {
    this._push('del-con', con, `connect ${Connection.toString(con)}`,
      [con.srcID + '@', con.dstID + '@'])
  }


  onDelConnection(con) {
    this._push('add-con', con, `disconnect ${Connection.toString(con)}`,
      [con.srcID + '@', con.dstID + '@'])
  }


  // The inverse carries `sib` with it: what it undoes is the sibling port, not
  // the element it was set through (see ComponentGraph.setValue).  Tagged the
  // same way: a sibling of a compound's element is that element's, so its
  // panel reaches it (see App.scopeOf).
  onSetValue(data) {
    const {id, port, sib, key, start, end} = data
    const desc = [id, sib ?? port, key].filter(v => v != undefined).join('.')
    const name = sib ?? port
    const el   = sib != undefined && this._resolveComp(id)?.type == 'compound'
    const tag  = el ? dataTag(id, port, ['inputs', sib])
      : `${id}:${name != undefined ? `inputs/${name}` : key}`

    this._push('set-value', {...data, start: end, end: start}, `set ${desc}`,
      [tag])
  }


  // Resolve `cid/inner[/deeper]` into the config the UI keeps nested inside the
  // compound, so a face control driven from outside the compound (or an edit
  // replayed by undo) lands on the same config the proxy renders.
  _resolveComp(id) {
    const parts = id.split('/')
    let comp = this.graph.components[parts[0]]
    for (let i = 1; i < parts.length && comp; i++)
      comp = comp.data?.graph?.components?.[parts[i]]
    return comp
  }


  // ...and the graph one is IN: its compound's internals, for a path
  _graphOf(id) {
    const at = id.lastIndexOf('/')
    if (at < 0) return super._graphOf(id)

    const base = id.slice(0, at)
    return {graph: this._resolveComp(base)?.data?.graph, key: id.slice(at + 1),
      base: base + '/'}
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


  // The caller's inverse, from where its gesture started -- not read off the
  // config, which an audition may already have moved (see Patch).  Recorded
  // lean both ways, so a whole lane list remembered as the start of a point
  // drag is kept as that point.  A COPY of the patch goes into the config: a
  // `set` puts its value object there as it is, and the command's own object
  // must not be one a later edit changes in place.
  onEdit({id, port, patch, inverse, desc}) {
    const target = this._editTarget(id, port)
    const lean   = Patch.lean(patch, inverse ?? [])   // before anything moves
    Patch.apply(target, deepCopy(patch))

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

    if (lean.patch.length || lean.inverse.length)
      this._push('edit', {id, port, patch: deepCopy(lean.inverse),
        inverse: deepCopy(lean.patch)},
        desc || `edit ${id}`, [this._editTag(id, port, lean.patch)])
  }


  // Tagged by the path every op shares: one clip, not the whole component.  A
  // compound's element names its published state (see `_editTarget`).
  _editTag(id, port, patch = []) {
    const el = port != undefined && this._resolveComp(id)?.type == 'compound'
    return dataTag(id, el ? port : undefined, commonPath(patch))
  }
}
