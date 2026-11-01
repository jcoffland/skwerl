import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'
import BufferEngine   from './BufferEngine.js'
import Arena          from './Arena.js'
import CompoundMap, {faceOnly} from './CompoundMap.js'
import Patch          from './Patch.js'
import * as VoiceDomains from './VoiceDomains.js'
import {toChannel}      from './note.js'
import {voiceStats}     from './voiceStats.js'
import {portType}       from './portType.js'
import {levelOf}        from './level.js'
import MsgType          from './MsgType.js'
import {knobPort}       from './portConfig.js'


// Which outputs a component roots a domain on, and how wide, as one comparable
// value (see VoiceDomains.polyPortsOf)
const polySig = comp => comp && JSON.stringify(VoiceDomains.polyPortsOf(comp))


class AudioGraph extends ComponentGraph {
  constructor(msgIdx, ctx) {
    super()
    this.msgIdx     = msgIdx
    this.ctx        = ctx
    this.lastUpdate = 0
    this._loading   = false
    this._expanding = false
    this._suspendAnalyze = false
    this.onReset()
  }


  onReset() {
    // Give up the message indices of whatever is being dropped, so a rebuild
    // re-registers each port cleanly.  Each one comes back with the index it
    // had (see MsgIndexMap), which is what keeps the indices the UI already
    // holds pointing at the same ports across a stop.
    for (const comp of this.components?.values() ?? [])
      comp.unmapParameters(this.msgIdx)

    // Every port buffer of the graph being built comes out of this, and the old
    // graph's buffers go with it -- nothing outlives a reset that could still be
    // holding a view.
    this.ctx.arena  = this.ctx.arena ?? new Arena()
    this.ctx.arena.reset()

    this.components = new Map()
    this.compounds  = new CompoundMap()
    this.sinks      = []
    this.pools      = []
    this.sets       = []
    this._conflicts = new Set()   // ids already reported, so each warns once
    this._sums      = []          // the Voice Sums put in by collapse()
    this.bufEngine  = new BufferEngine(this.ctx, _CHS_)
  }


  // Start over from the configs already here.  A stop has to guarantee a clean
  // slate, and tearing the chain down costs less than trusting every component
  // to reset itself correctly.
  //
  // Only top-level entries go back in: a compound re-expands its own internals,
  // so the path-keyed leaves it owns -- and the connections between them --
  // would collide with what it adds itself.  That leaves exactly the payload the
  // UI sends for a load.
  rebuild() {
    const own          = id => !id.includes('/')
    const components   = {}

    for (const [id, config] of Object.entries(this.graph.components))
      if (own(id)) components[id] = config

    const connections = this.graph.connections.filter(
      con => own(con.srcID) && own(con.dstID))

    this.silent = true
    try {
      this.load({components, connections})
    } finally {this.silent = false}
  }


  // Compound resolution lives in CompoundMap; these keep the names the rest of
  // the engine and the UI-facing code already use.
  resolveInputs(id, port)        {return this.compounds.resolveInputs(id, port)}
  resolveEndpoint(id, port, out) {
    return this.compounds.resolveEndpoint(id, port, out)
  }
  resolveElement(id, port)       {return this.compounds.resolveElement(id, port)}


  onCommand(cmd, data) {
    if (cmd == 'begin-load') this._loading = true
    else if (cmd == 'end-load') {
      this._loading = false
      this._reanalyze()
    }

    // Nothing echoes to the UI during a rebuild: its graph is the one being
    // built from and never changed, so the teardown is ours alone to know about
    // (the UI is told once, by the `rebuilt` message, to resubscribe).  The
    // bookkeeping above still runs -- it is what keeps the rebuild from
    // reanalyzing per component.
    if (this.silent) return

    // Internal expansion commands aren't echoed; the whole compound rides up
    // to the UI in one enriched add-comp echo.
    if (this._expanding) return

    // A linked compound echoes as its face alone -- the project stores a ref
    // and the UI treats the instance like any other component.
    if (cmd == 'add-comp' && data.config) {
      const face = faceOnly(data.config)
      if (face != data.config) data = {...data, config: face}
    }

    super.onCommand(cmd, data)
  }


  // Everything that changes the graph's shape comes through here.  Voice domains
  // are part of that shape, and so is the execution plan -- which is dropped
  // rather than rebuilt, so a multi-command edit costs one compile between them.
  //
  // Deliberately NOT reached by a value or a `data` edit: auditioning a
  // wavetable is a stream of those, and it must not recompile anything.
  _reanalyze() {
    if (this._loading || this._expanding || this._suspendAnalyze) return
    this.resolveTypes()
    this.analyzeDomains()
    this._resizeComponents()
    this.bufEngine.invalidate()

    // What each component ended up running and holding.  Only ever on a shape
    // change, which is the only thing that can move either.
    this.ctx.voiceStats?.(voiceStats(this.components))
  }


  // A component's buffers and per-voice state are sized by its domain, so one
  // that moved to a domain of a different width has to be rebuilt.  Rebuilding
  // hands it NEW output buffers, and every consumer cached the old ones when
  // the connection was made -- so re-point them all.  Cheaper than working out
  // which, and it cannot miss one.
  _resizeComponents() {
    let rebuilt = false

    for (const comp of this.components.values())
      if (comp.resize(this.ctx)) rebuilt = true

    if (!rebuilt) return

    for (const comp of this.components.values())
      for (const src of [...comp.sources.values()].flat()
        .concat([...comp.bases.values()])) {
        const s = this.components.get(src.con.srcID)
        if (s) src.outBuf = s.outputs[src.con.srcPort]
      }
  }


  // An `auto` port takes the type of what it is wired to, so a chain of them
  // settles by repetition: each pass carries the resolution one component
  // further along.  Bounded by the component count, which is longer than any
  // chain can be -- a cycle of autos simply keeps the type it had.
  //
  // Runs before the domain analysis, which reads port types, and before the
  // plan is rebuilt, which picks a transfer per port from them.
  resolveTypes() {
    for (let pass = 0; pass <= this.components.size; pass++) {
      let moved = false

      for (const comp of this.components.values())
        if (comp.resolveTypes()) moved = true

      if (!moved) break
    }

    for (const comp of this.components.values()) comp.applyTypes()
  }


  analyzeDomains() {
    this._unsum()
    const analyze = (keep, splice) => VoiceDomains.analyze(this.components,
      this.graph.connections, this.compounds, this.ctx, keep, splice)

    let {pools, sets, keep, after} = analyze(this._domains)
    // ...and again with the sums in, their `auto` ports typed from what they
    // read first
    const splice = this.collapse(after)
    if (splice) {
      this.resolveTypes()
      ;({pools, sets, keep} = analyze(keep, splice))
    }

    this._domains = keep
    this.pools    = pools
    this.sets     = sets

    // Reported once, on the edit that causes it: analysis runs on every shape
    // change, and a patch left this way must not warn on each of them.
    const conflicts = new Set()

    for (const [id, comp] of this.components) {
      // Refused, not clamped -- see VoiceDomains.STACK_CAP
      if (!comp.stackOver) continue

      conflicts.add(id)

      // Named by its TYPE.  What a component is called is the user's, and the
      // user's copy of it is the main thread's -- a rename never reaches here,
      // so a warning built from this side's copy would name it as it was when
      // the project loaded.
      if (!this._conflicts.has(id))
        this.ctx.warn?.(`${comp.config.type} would take this past ` +
          `${VoiceDomains.STACK_CAP} voices, so it is passing through ` +
          `instead. Collapse before it, or stack fewer.`)
    }

    this._conflicts = conflicts
  }


  // Voice Sums the engine puts in itself, where summing early changes only the
  // cost: in front of the poly inputs of a linear component whose output is
  // summed anyway (see VoiceDomains.sums).  The same as wiring them by hand --
  // the same collapse, measuring and voice release -- but never in the graph
  // the user sees: not saved, not echoed, and taken out again before the next
  // analysis.  Returns where they went, for the analysis to see, or null.
  collapse(after) {
    const at = VoiceDomains.sums(this.components, this.graph.connections,
      this.compounds, this.ctx, after)
    if (!at.length) return null

    const splice = new Map()

    for (const {id, port} of at) {
      const comp = this.components.get(id)
      const src  = comp.sourceAt(port)
      if (!src) continue

      const sid = `${id}~sum~${port}`
      const sum = new AudioComponent(sid, AudioComponent.getConfig('VoiceSum'),
        this.ctx)

      sum.connect('audio', {...src, level: sum.level,
        con: {...src.con, dstID: sid, dstPort: 'audio'}})
      comp.connect(port, {con: {srcID: sid, srcPort: 'audio', dstID: id,
        dstPort: port}, outBuf: sum.outputs.audio,
      outCfg: sum.config.outputs.audio, level: src.level, spec: src.spec})

      this.components.set(sid, sum)
      this._sums.push({sid, id, port, level: src.level})
      splice.set(`${id}:${port}`, sid)
    }

    return splice
  }


  // ...and out again: each input back on what its sum was reading, unless the
  // wire into it has been changed since, which already replaced the sum
  _unsum() {
    for (const {sid, id, port, level} of this._sums) {
      const sum  = this.components.get(sid)
      const comp = this.components.get(id)
      this.components.delete(sid)

      const src = sum?.sourceAt('audio')
      if (!src || comp?.sourceAt(port, level)?.con.srcID != sid) continue

      comp.connect(port, {...src, level,
        con: {...src.con, dstID: id, dstPort: port}})
    }

    this._sums = []
  }


  // Live notes reach the pool of every MIDI In listening on that channel.  Each
  // source owns its voices, so two on different channels cannot take each
  // other's -- and two on the same channel share them, being duplicates.
  //
  // Only a note ON consults the channel: it decides what to ACCEPT.  An off is
  // matched against the note that was taken (see VoicePool's noteID), so moving
  // a MIDI In to another channel leaves nothing held for ever -- the notes it
  // was playing end where they began, whatever it listens to now.
  onMIDINote({channel, note, velocity, on}) {
    for (const pool of this.pools) {
      const comp = pool.source
      if (comp?.config.polySource != 'midi') continue

      if (!on) {pool.noteOff(channel, note); continue}

      const ch = toChannel(comp.config.data?.channel ?? 0)
      if (ch < 0 || ch == channel) pool.noteOn(channel, note, velocity)
    }
  }


  // Voice bookkeeping for the block, before the plan reads any of it: each note
  // source's pool runs its gate lifecycle, then every derived set re-derives
  // which of its voices are sounding from what feeds it.
  processVoices(ctx) {
    for (const pool of this.pools) pool.processInputs(ctx)
    for (const set of this.sets) set.update()
  }


  // A compound has no DSP node.  Register its port map and expand its internal
  // graph into path-keyed leaves (`cid/inner`), recursing for nesting.
  _addCompound(id, config) {
    const wasExpanding = this._expanding
    this._expanding = true
    this.compounds.set(id, config)
    const g = config.data && config.data.graph

    if (g) {
      // No clone: onAddComponent normalizes each inner config in place, so the
      // assigned _index values live in the compound's own data.graph and ride
      // back to the UI in this compound's single enriched add-comp echo.
      for (const [inner, cfg] of Object.entries(g.components || {}))
        this.addComponent({id: id + '/' + inner, config: cfg})

      // Own each child so compound-level flags (disabled) reach the leaves.
      // A nested compound is itself a config, so the chain continues through it.
      for (const [inner, cfg] of Object.entries(g.components || {})) {
        const leaf = this.components.get(id + '/' + inner)
        if (leaf) leaf.owner = config
        // A nested compound has no leaf to hold the link, so it goes on the
        // config itself -- non-enumerable, since that config rides the echo and
        // a back-pointer to its own parent would hand the UI a cycle.
        else Object.defineProperty(cfg, '_owner',
          {value: config, configurable: true})
      }

      for (const con of g.connections || [])
        this.addConnection(this.compounds.prefixCon(id, con))
    }

    this._expanding = wasExpanding
    this.compounds.hoistFace(id, config, this.components)
    this._mapFace(id, config)

    // The face's own values reach the leaves now that both exist.  A wire onto
    // a face port arrives later -- connections are made after every component
    // is added -- and that is when a port of its own appears (see
    // onAddConnection).
    this._seedFace(id, config)

    this._reanalyze()
  }


  // Where a wire onto a port actually lands, and what it arrives AS.  One entry
  // per leaf input the port names -- through nested compounds, so one wire may
  // become several -- each carrying the LEVEL it belongs to and, where it stops
  // on a face, the knob whose travel it takes (see level.js).
  //
  // A CONTROL on a face is a port of its OWN:
  //
  //   external x faceMod -> leaf base -> internal x leafMod -> heard
  //
  // which is what a face knob is -- a knob whose value may change by some
  // mechanism the outside cannot see.  So the edge STOPS there, tagged with the
  // level that face port lives at, and the compound's own wire onto the same
  // leaf keeps the leaf's own level.  One source per port per level, and
  // neither displaces the other (see BufferEngine._fold).
  //
  // A port with no VALUE is a dot: a wire THROUGH the face, with no knob and no
  // position to layer.  The walk carries on inward and the edge ends at the
  // leaf's own level, in the slot an inner wire would take -- or a signal into
  // it becomes a knob position and never reaches the modulation the leaf was
  // set up to apply.
  _faceEdges(id, port, level = levelOf(id)) {
    const c = this.compounds.get(id)
    if (!c) return [{id, port, level}]

    // `?? {}` because a compound is registered here before its config is stored
    // (see ComponentGraph.addComponent), and an expansion wires as it goes
    const config = this.graph.components[id] ?? {}
    const {spec: under, own} =
      this.compounds.faceInput(id, config, port, this.components)

    // Its own port: a layer over every leaf it names, however deep they are
    if (own)
      return this.resolveInputs(id, port)
        .map(e => ({...e, level, spec: config.inputs?.[port], under}))

    // ...or a wire through it, which is a wire drawn inside this compound
    return (c.portMap.in[port] || [])
      .flatMap(m => this._faceEdges(`${id}/${m.id}`, m.port, id))
  }


  // A wire made when this face port WAS the leaf's port left its DEPTH on the
  // leaf -- they were one port then -- and that depth is the only evidence of
  // what the wire meant.  Where there is one, it was an offset modulation and
  // it comes across with the wire: without this, every project that modulated
  // a compound's face knob came back with its filter at the bottom of its
  // range, because a port that says nothing reads RAW -- a wire in its own
  // units, clamped, which for an LFO into a cutoff is the bottom.
  //
  // Where there is NO depth anywhere, raw is what was meant and raw is what it
  // keeps: an LFO wired into another's rate passes THROUGH it, and offsetting
  // it by nothing silenced it.
  //
  // And not where the compound drives that leaf ITSELF: there the depth is the
  // compound's own modulation, and taking it would move the inside onto the
  // face -- which is what the layer exists to prevent.  A wire onto such a port
  // keeps raw as well; what a NEW one means is decided by the gesture that
  // makes it (see ConnectGridAction.armMode).
  _adoptDepth(e) {
    const port = e.spec
    if (!port || port.mod != undefined || port.modMode != undefined) return
    if (e.under?.mod == undefined) return
    if (this.components.get(e.id)?.sourceAt(e.port)) return

    port.mod     = e.under.mod
    port.modMode = 'offset'
  }


  // The ports a compound's FACE owns.  A control on it is a port (see
  // _faceEdges), so it has a mailbox of its own: the address the UI writes a
  // knob's value and depth to, and reads its live value back through.
  //
  // The COMPOUND's own mailbox, so the address cannot move with whatever is
  // wired to the port -- that is what made a face knob stop working after a
  // live edit, and what an echo was invented to paper over.  An index is stable
  // for its key (see MsgIndexMap), so a rebuild hands the same port the same
  // number.
  _mapFace(id, config) {
    const pm = this.compounds.get(id)?.portMap
    if (!pm) return

    const fresh = []

    for (const name of Object.keys(pm.ctrl)) {
      const cfg = config.inputs?.[name]
      if (!knobPort(cfg) || cfg._index != undefined) continue

      cfg._index = this.msgIdx.add(`in:${id}.${name}`,
        msg => this._faceMsg(id, name, cfg, msg))
      cfg._modIndex = this.msgIdx.add(`mod:${id}.${name}`,
        msg => {cfg.mod = msg.data})

      fresh.push({id, port: name,
        _index: cfg._index, _modIndex: cfg._modIndex})
    }

    // A port the UI has never been told about: it holds the config a control
    // reads and writes through, and an index is not something it can work out
    // (see _handIndices)
    this._handIndices(fresh)
  }


  // Indices for ports that did not exist when their component was echoed --
  // a strip added, a control dropped on a compound's face.  Data and not a
  // command: nothing about the graph changed that the UI does not already
  // know, so this must not land on the undo stack (see CompGraphHistory).
  _handIndices(rows) {
    if (rows.length && !this._expanding) this.ctx.ports?.(rows)
  }


  // The mailboxes of face ports the edit took AWAY.  An element removed takes
  // its input declaration with it, so the `_index` that would release it goes
  // in the same patch -- and the registration outlives both, holding a closure
  // over a config nothing reads any more.
  //
  // Undo is where that stops being a leak and becomes an error: the port comes
  // back as a fresh config with no index, _mapFace asks for one, and the key is
  // still live (see MsgIndexMap.add).  Which is the map doing its job -- making
  // `add` idempotent instead would leave the dead closure taking the messages.
  _releaseFace(id, before, after) {
    for (const name of Object.keys(before.ctrl)) {
      if (after.ctrl[name]) continue
      this.msgIdx.delKey(`in:${id}.${name}`)
      this.msgIdx.delKey(`mod:${id}.${name}`)
    }
  }


  _unmapFace(id, config) {
    for (const cfg of Object.values(config.inputs ?? {})) {
      if (cfg._index != undefined) this.msgIdx.del(cfg._index)
      if (cfg._modIndex != undefined) this.msgIdx.del(cfg._modIndex)
      delete cfg._index
      delete cfg._modIndex
    }
  }


  // What carries a face port's value right now: the leaf it stands for, and the
  // config the DSP reads its position out of -- the FACE's where a wire is
  // layered over that leaf, since the layer is what holds the knob, and the
  // leaf's own where the knob is simply a number written onto it (see
  // _seedFace, BufferEngine._fold).
  _backing(id, name, cfg) {
    const e    = this.compounds.leafInputs(id, name)[0]
    const comp = e && this.components.get(e.id)
    if (!comp) return null

    return {comp, port: e.port,
      cfg: comp.layered(e.port, cfg) ? cfg : comp.config.inputs[e.port]}
  }


  // ...and a message to that port, passed on to it.  The face's own config is
  // what the UI reads back, so a value lands there as well -- layered that is
  // the same object, and otherwise it is the copy the knob draws.  The same
  // object is left to the leaf, whose ramp starts from the value it held (see
  // portRamp).
  //
  // Passed on even where the config is the face's own, because a SUBSCRIPTION
  // has to live on a component in the plan: the knob has no port of its own in
  // the graph, so the leaf it drives is what publishes for it.
  _faceMsg(id, name, cfg, msg) {
    const at = this._backing(id, name, cfg)

    if (msg.type == MsgType.VALUE && at?.cfg !== cfg) cfg.value = msg.data
    if (at) at.comp.onInputMsg(msg, at.port, at.cfg, cfg._index)
  }


  // A face knob nothing is wired to is a NUMBER in front of the leaf: what it
  // holds is written onto the leaf, which is where the DSP reads it.  That is
  // what a face port was when it was an alias of the leaf's -- one object, one
  // value -- and it costs nothing per block.
  //
  // AFTER the hoist, always.  What the face holds is settled there: the
  // instance's own value where it stored one, and the leaf's where it did not
  // (see CompoundMap.facePort).  Run before it, this wrote the face's empty
  // declaration onto the leaf and took the entry author's value with it.
  //
  // A layered port is skipped -- the layer carries its value, and writing it
  // down would take the leaf's own -- and so is one holding nothing, since
  // there is nothing to say.
  _seedFace(id, config) {
    const pm = this.compounds.get(id)?.portMap
    if (!pm) return

    for (const name of Object.keys(pm.ctrl)) {
      const cfg = config.inputs?.[name]
      if (!knobPort(cfg) || cfg.value == undefined) continue

      for (const e of this.compounds.leafInputs(id, name)) {
        const comp = this.components.get(e.id)
        if (comp && !comp.layered(e.port, cfg))
          comp.setValue(e.port, 'value', cfg.value)
      }
    }
  }


  // Bring a compound's face back in line with the elements on it: its port map,
  // what it publishes, and any wire that has to move because an element was
  // re-pointed.
  //
  // Nothing is echoed and the UI is told nothing: which ports are ports of
  // their own follows from the face alone, so a face edit the UI has already
  // applied leaves both sides agreeing on their own.
  _syncFace(id, config = this.graph.components[id]) {
    if (!config?.data?.graph || !this.compounds.has(id)) return

    const before  = this.compounds.get(id).portMap
    const after   = this.compounds.set(id, config)
    const changed = this.compounds.changedInputs(id, before, after)

    this._repoint(id, config, changed)
    this.compounds.hoistFace(id, config, this.components)
    this._releaseFace(id, before, after)
    this._mapFace(id, config)
    this._seedFace(id, config)
    this._rewire(id, changed)
    this._reanalyze()
  }


  // An element pointed somewhere ELSE is a knob on another port's travel
  // entirely, so it takes that port's value -- the way an element pointed at a
  // port shows that port (see CompoundMap.facePort).  Whether anything is
  // modulating it or not: this is about the element moving.
  //
  // Before the hoist, which seeds a value only where the port has none, and
  // before the seed, which is what carries this one down to the new leaf.
  _repoint(id, config, changed) {
    for (const {name, was, now} of changed) {
      const cfg = config.inputs?.[name]
      if (!cfg || !was.length || !now.length) continue

      const {spec} = this.compounds.faceInput(id, config, name, this.components)
      if (spec) cfg.value = spec.value
    }
  }


  // Where a component sits and how big it is is the front end's, and none of
  // it is held here (see engine/layout.js, faces.schemaOnly).  These cross all
  // the same, because the UI reads its own graph back out of this one and the
  // echo is what keeps every edit in order -- so they are sequenced here and
  // applied there, and nothing on this side has a box to change.
  rszComponent(data)  {this.onCommand('rsz-comp', data)}
  movComponents(data) {this.onCommand('mov-comps', data)}


  onAddComponent(id, config) {
    if (config.type == 'compound') return this._addCompound(id, config)

    const comp = new AudioComponent(id, config, this.ctx)

    // Replace config
    for (const key in config) delete config[key]
    Object.assign(config, comp.config)

    comp.mapParameters(this.msgIdx)
    this.components.set(id, comp)

    if (comp.config.sink) this.sinks.push(comp)
    this._reanalyze()
  }


  // Tear down a compound's whole subtree (deepest first) then itself.  Analysis
  // is suspended until the compound is fully gone (intermediate states still
  // resolve boundary cons through the dying compound to deleted leaves).  Leaf
  // deletes are silent (they ride inside the compound config on the UI side);
  // the compound's own del-comp echoes so the UI removes it.
  delComponent(id) {
    if (this.compounds.has(id)) {
      const prefix = id + '/'
      const kids = Object.keys(this.graph.components)
        .filter(k => k.startsWith(prefix)).sort((a, b) => b.length - a.length)

      this._suspendAnalyze = true
      this._expanding = true
      for (const k of kids) super.delComponent(k)
      this._expanding = false
      super.delComponent(id)
      this._suspendAnalyze = false
      this._reanalyze()
      return
    }
    super.delComponent(id)
  }


  onDelComponent(id, config) {
    // A compound's own ports are its own mailboxes (see _mapFace)
    if (this.compounds.has(id)) {
      this._unmapFace(id, config ?? this.graph.components[id] ?? {})
      this.compounds.delete(id)
      return this._reanalyze()
    }

    const comp = this.components.get(id)
    if (!comp) return
    comp.unmapParameters(this.msgIdx)
    this.components.delete(id)
    this.sinks = this.sinks.filter(c => c.id != id)
    this._reanalyze()
  }


  // A relay stands in for whatever feeds it: its consumers hold the real
  // producer's buffer, so it never appears in a `sources` map and the plan
  // never compiles a step for it (see Node).
  _relay(id) {return !!this.components.get(id)?.config.passthrough}


  // What a relay stands in for: the source its own input resolved to.  Read
  // from the relay rather than from the connection list, because the wire into
  // it may be a compound's face port rather than a connection of its own -- and
  // because what is recorded there has already been resolved, compounds, relays
  // and all.
  _relaySource(id) {
    const [srcs = []] = this.components.get(id)?.sources.values() ?? []
    return srcs[srcs.length - 1]?.con
  }


  // Follow a chain of them back to the producer.  Null where the chain ends in
  // nothing -- an unwired relay feeds its consumers exactly as an unwired port
  // does, which is to say their own values.
  _throughRelays(s) {
    const seen = new Set()

    while (s && this._relay(s.id)) {
      if (seen.has(s.id)) return null      // a relay loop produces nothing
      seen.add(s.id)

      const con = this._relaySource(s.id)
      s = con && {id: con.srcID, port: con.srcPort}
    }

    return s
  }


  // A compound input may feed several leaves, so one connection becomes one per
  // target -- each reading the same source buffer, and each tagged with the
  // level it belongs to (see _faceEdges).
  onAddConnection(con) {
    const dsts = this._faceEdges(con.dstID, con.dstPort)
    const s    = this._throughRelays(
      this.resolveEndpoint(con.srcID, con.srcPort, true))

    // Before the wire is made, so a stored depth is on the knob by the time
    // anything reads it
    for (const d of dsts) this._adoptDepth(d)

    if (s) {
      const comp   = this.components.get(s.id)
      const outBuf = comp.outputs[s.port]
      const outCfg = comp.config.outputs[s.port]

      for (const d of dsts) {
        const rcon = {srcID: s.id, srcPort: s.port,
          dstID: d.id, dstPort: d.port}

        this.components.get(d.id)?.connect(d.port,
          {con: rcon, outBuf, outCfg, level: d.level, spec: d.spec})
      }
    }

    this._reseed(dsts)
    this._rewired(dsts)
  }


  onDelConnection(con) {
    const dsts = this._faceEdges(con.dstID, con.dstPort)
    for (const d of dsts)
      this.components.get(d.id)?.disconnect(d.port, d.level)

    this._reseed(dsts)
    this._rewired(dsts)
  }


  // A face knob's value written onto the leaf, or left to the layer that now
  // carries it (see _seedFace).  Run when a wire onto one arrives or leaves,
  // which is the only thing that moves that answer.
  _reseed(edges) {
    for (const e of edges) {
      const comp = this.components.get(e.id)
      if (!comp || e.spec?.value == undefined) continue
      if (!comp.layered(e.port, e.spec))
        comp.setValue(e.port, 'value', e.spec.value)
    }
  }


  // Wiring a relay's input moves what everything downstream of it reads, so
  // those connections are made again -- and again past the next relay, since
  // they chain.  Which connections those are is a question for resolution, not
  // for the ids on them: a face port names its compound, and the relay is the
  // leaf inside.  One analysis at the end covers the lot.
  _rewired(dsts) {
    const relays = dsts.filter(d => this._relay(d.id)).map(d => d.id)
    if (!relays.length) return this._reanalyze()

    const top = !this._rewiring
    if (top) {
      this._rewiring       = []    // the chain being walked, innermost last
      this._suspendAnalyze = true
    }

    for (const id of relays) {
      // On the path already: the relays feed each other in a loop.  A path
      // rather than a set of everything seen -- taking a connection out and
      // putting it back reaches the same relay twice, and the second time is
      // the half that reconnects it.
      if (this._rewiring.includes(id)) continue
      this._rewiring.push(id)

      for (const c of [...this.graph.connections]) {
        const s = this.resolveEndpoint(c.srcID, c.srcPort, true)
        if (s?.id != id) continue

        this.onDelConnection(c)
        this.onAddConnection(c)
      }

      this._rewiring.pop()
    }

    if (!top) return

    this._rewiring       = null
    this._suspendAnalyze = false
    this._reanalyze()
  }


  // A compound has no DSP node: a face port is an alias for an inner leaf, so
  // a value set on it lands there (see CompoundMap.hoistFace).
  onSetValue({id, port, sib, key, end}) {
    if (this.compounds.has(id)) {
      // Portless: a compound-level flag, already applied to its config by
      // ComponentGraph -- its leaves read it through their owner chain.
      if (port == undefined) {
        if (key == 'shared' || key == 'disabled') this._reanalyze()
        return
      }

      // A sibling write names a port of the leaf the ELEMENT stands for, and
      // there is no face port for it to fan out over -- one endpoint, not a
      // set (see ComponentGraph.setValue).
      if (sib == undefined) {
        // A face knob with nothing wired to it is a NUMBER in front of the
        // leaf, so its value is written onto the leaf (see _seedFace) -- and
        // only its value.  A depth, a mode and a control mapping belong to the
        // face port itself, where the config this command already wrote holds
        // them; pushed down, they landed on the compound's own modulation and
        // its mapping was bound twice.
        //
        // ...and where a wire IS layered over the leaf, so does the value: the
        // layer carries the knob, and writing it down would take the leaf's own.
        const ctrl = this.compounds.get(id).portMap.ctrl[port]
        const cfg  = this.graph.components[id]?.inputs?.[port]

        if (ctrl && key != 'value') return

        for (const e of this.resolveInputs(id, port)) {
          const comp = this.components.get(e.id)
          if (comp && !(ctrl && comp.layered(e.port, cfg)))
            comp.setValue(e.port, key, end)
        }
        return
      }

      const e = this.resolveElement(id, port)
      return this._setValue(e && this.components.get(e.id), sib, key, end)
    }

    this._setValue(this.components.get(id), sib ?? port, key, end)
  }


  _setValue(comp, port, key, end) {
    comp?.setValue(port, key, end)

    // Pinning a component mono decides whether it -- and the chain between it
    // and whatever it feeds -- runs per voice.  A structural port (a Voice
    // Stack's count, a Voice Sum's mode) decides how wide a domain is, and so
    // what everything downstream allocates.  Disabling one is the same kind of
    // statement: it stops shaping the domains at all and becomes a wire, so a
    // switched-off Voice Sum no longer narrows what follows it.  Any of them
    // needs the domains worked out again -- and the plan with them, which
    // _reanalyze drops -- after the value has landed, not before.
    if (key == 'shared' || key == 'disabled' ||
        comp?.config.inputs[port]?.structural)
      this._reanalyze()
  }


  onEdit({id, port, patch}) {
    if (this.compounds.has(id)) {
      // Addressed to one of the compound's named elements: the mapping layer
      // turns that name into the leaf it stands for (the UI can't).
      if (port != undefined) {
        const e = this.resolveElement(id, port)
        return e && this.components.get(e.id)?.onEdit(patch)
      }

      // Editing the face itself (ports/elements): patch its config, then bring
      // everything derived from it back in line -- the port map, so boundary
      // resolution sees new and removed external ports; what each element
      // publishes, which comes from the endpoint it maps to and the edit may
      // just have re-pointed; and the wires, which an element pointed somewhere
      // else has to follow (see _syncFace).
      const config = this.graph.components[id]
      Patch.apply(config, patch)
      return this._syncFace(id, config)
    }

    const comp  = this.components.get(id)
    // A strip created or deleted takes its ports with it, so this edit may be a
    // shape change where most are not (see strips.js).  The indices the UI
    // addresses the new ports by are handed out here, where the map lives.
    //
    // ...and so may one that moves which outputs root a domain, or how wide:
    // the first note clip on a lane, or its voices.  No port comes or goes, so
    // the lane went on without a pool -- silent until something else re-ran
    // the analysis (Joseph, 2026-10-08).
    const poly  = polySig(comp)
    const moved = comp?.onEdit(patch, this.ctx)
    if (!moved) return poly != polySig(comp) && this._reanalyze()

    for (const port of moved.removed) comp.unmapPort(this.msgIdx, port, moved.was)
    for (const port of moved.added)   comp.mapPort(this.msgIdx, port)

    // The indices those were just handed, which the UI has no other way to
    // learn: an added strip's controls were dead until the next rebuild
    this._handIndices(moved.added.map(port => {
      const cfg = comp.config.inputs[port] ?? comp.config.state[port]
      return {id, port, _index: cfg?._index, _modIndex: cfg?._modIndex}
    }).filter(r => r._index != undefined))

    // The graph holds a config of its own, filled from the component's when it
    // was added (see onAddComponent).  A patch that REPLACES a key rather than
    // reaching into it -- the face, which is rebuilt whole -- lands on the
    // component's copy alone, so put the two back in step.
    const held = this.graph.components[id]
    if (held) Object.assign(held, comp.config)

    this._reanalyze()
  }


  // A face edit can re-point an external input at other leaves -- gaining or
  // giving up a target.  Resolution alone doesn't move a connection that has
  // already been made, so anything wired to a changed port lets go of the leaves
  // it fed and connects to the ones it feeds now.
  _rewire(id, changed) {
    for (const {name, was} of changed) {
      const cons = this.graph.connections.filter(
        c => c.dstID == id && c.dstPort == name)
      if (!cons.length) continue      // an unwired port has nothing to move

      // What those wires RESOLVE to, which is what a port holds: the patch drew
      // `a -> v.cut` and the entry says `a.x`.  Matching the drawn ids instead
      // let a compound source slip through and the old edge stayed.
      const from = cons.map(c => this._throughRelays(
        this.resolveEndpoint(c.srcID, c.srcPort, true))).filter(Boolean)

      // Only what THIS face port put there, at whatever level it put it.  The
      // leaf it used to resolve to may be driven from inside the compound now
      // -- that is one of the things that re-points a face port in the first
      // place -- and that wire is not this port's to take away.
      for (const e of was) {
        const comp = this.components.get(e.id)

        for (const s of [...(comp?.sources.get(e.port) ?? [])])
          if (from.some(f => f.id == s.con.srcID && f.port == s.con.srcPort))
            comp.disconnect(e.port, s.level)
      }

      for (const con of cons) this.onAddConnection(con)
    }
  }


  note(id, v) {this.components.get(id)?.onNote(v)}


  // Whatever a component holds that only it knows about -- a Sampler's recorded
  // buffer, which is far too large to ride the state updates.  Pulled on demand
  // (see AudioEngine.dump), never pushed.
  dump(id) {return this.components.get(id)?.comp?.dump?.() ?? null}


  // Nothing to work out while every sounding voice is held: a gate that is still
  // down and an envelope in its release both say so already.  So the pass runs
  // during release tails, which is exactly when the answer matters.
  _releasing() {
    for (const pool of this.pools)
      for (const voice of pool.voices)
        if (voice.active && !voice.live) return true

    return false
  }


  process(ctx) {
    this.bufEngine.process(this.sinks, this.components, ctx)
    if (this._releasing()) this.bufEngine.measure(ctx)
  }


  // Which component put a NaN in the bus, after the fact
  findBad() {return this.bufEngine.findBad()}
}


export default AudioGraph
