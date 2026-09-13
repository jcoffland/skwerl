<script>
import MenuBar          from './components/MenuBar.vue'
import Breadcrumb       from './components/Breadcrumb.vue'
import GraphPane        from './components/GraphPane.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import AboutDialog      from './components/AboutDialog.vue'
import panel            from './components/panelState.js'
import help, {installHover} from './help/panel.js'
import CompGraphHistory from './engine/CompGraphHistory.js'
import AudioEngine      from './engine/AudioEngine.js'
import CtrlMap          from './engine/CtrlMap.js'
import SaveLibDialog    from './components/SaveLibDialog.vue'
import SaveMediaDialog  from './components/SaveMediaDialog.vue'
import ConfirmDialog    from './components/ConfirmDialog.vue'
import {modalOpen}      from './components/Dialog.vue'
import {typing}         from './ui/keys.js'
import PromptDialog     from './components/PromptDialog.vue'
import RenderDialog     from './components/RenderDialog.vue'
import WorkspaceDialog  from './components/WorkspaceDialog.vue'
import {readSpace, EXT} from './engine/Workspace.js'
import AutoRecorder     from './engine/AutoRecorder.js'
import recordings       from './engine/RecordingStore.js'
import renderSong       from './engine/renderSong.js'
import libraries        from './engine/Libraries.js'
import user             from './engine/UserMedia.js'
import registry, {parse, baseName} from './engine/MediaRegistry.js'
import {DROP_COMP, mediaData, mediaValues} from './engine/mediaDrop.js'
import {SAVABLE, saveMedia, saveProject} from './engine/mediaSave.js'
import {packProject, unpackProject}      from './engine/projectFile.js'
import {collectParts, installParts}      from './engine/projectParts.js'
import resolveMedia, {harvestMedia, dropMedia} from './engine/MediaResolve.js'
import {watchGraph, harvestGraph, dropGraph} from './ui/portDests.js'
import {expandRefs, refConfig, importCommands, linkCommands, relinkCommands}
  from './engine/Libraries.js'
import {faceStrip}    from './engine/CompoundMap.js'
import {layoutOf, layoutFor, moveTo, sizeTo, layoutTree, applyLayout}
  from './engine/layout.js'
import {MIN_BPM, MAX_BPM, MAX_BARS, MAX_SECONDS}
  from './engine/MusicalTime.js'
import {DEFAULT_HEADROOM, DEFAULT_SOFT_CLIP, MIN_HEADROOM}
  from './engine/outputStage.js'
import {barBeats, LANE_BARS} from './engine/transport.js'
import {upgradeProject} from './engine/upgrade.js'
import AudioComponent   from './engine/AudioComponent.js'
import {loadFaces}      from './engine/faces.js'
import ComponentRegistry from './engine/ComponentRegistry.js'
import Patch            from './engine/Patch.js'
import {faceTaken}      from './engine/Compound.js'
import {hasStrips}      from './engine/strips.js'
import {configFor, faceOf} from './engine/faces.js'
import {computed}       from 'vue'
import {cpuPack, SPIKE_RATE} from './ui/cpuColor.js'


const deepRaw = o => {
  if (o !== undefined) return JSON.parse(JSON.stringify(o))
}


const serializeJSON = (data, indent) => {
  return JSON.stringify(data, (key, value) => {
    if (key.startsWith('_')) return undefined
    // A linked compound stores its reference, not the library's contents; a
    // local one stores its internals, not the face they publish (see faceStrip)
    if (value?.type == 'compound')
      return value.ref ? refConfig(value) : faceStrip(value)
    return value
  }, indent)
}


// Every library reference in a config that could not be resolved, named (see
// expandRefs).  Nested, since a compound may hold linked compounds.
const missingRefs = config => {
  const out = config._missing ? [`${config.ref.lib}/${config.ref.name}`] : []

  for (const inner of Object.values(config.data?.graph?.components || {}))
    out.push(...missingRefs(inner))

  return out
}


const removeExt = path => path.substring(0, path.lastIndexOf('.'))

// What a project stored in the library is called here
const projectName = path => baseName(path).replace(/\.skwerl$/i, '')

const DEFAULT_BPM = 120

// A new project gets an end rather than running forever: three minutes at the
// default tempo, in bars so it holds whatever the tempo does.  A project that
// was saved without one keeps what it saved.
const DEFAULT_BARS = 90

// How long the transport's own reports are ignored after a seek.  A scrub is
// ahead of the engine by a message or two, and letting those land would drag
// the marker back out from under the cursor.
const SEEK_HOLD = 150


// The autosaved session, hidden from the project listing by its leading dot
const SESSION  = '.session'
const AUTOSAVE = 500   // ms


// Scratch root a library component is edited under.  It lives in its own graph
// so it never reaches the project, but it still goes through the engine, so its
// controls get the message indexes they need.
const LIB_ID = '__lib'


export default {
  name: 'App',

  components: {
    MenuBar,
    Breadcrumb,
    GraphPane,
    StatusBar,
    SettingsDialog,
    AboutDialog,
    SaveLibDialog,
    SaveMediaDialog,
    ConfirmDialog,
    PromptDialog,
    RenderDialog,
    WorkspaceDialog,
  },


  data() {
    return {
      engine:    null,
      project:   'unnamed',
      // Transport: 'stopped' | 'playing' | 'paused'.  Stopped is a standing
      // start -- pausing keeps everything the graph has built up.
      state:     'stopped',
      recSec:    0,          // automatic recording's elapsed time, for the bar
      recording: false,      // ...and whether it is actually running
      modified:  false,
      undoState: {canUndo: false, canRedo: false},
      bpm:       DEFAULT_BPM,
      timeSig:   '4/4',
      headroom:  DEFAULT_HEADROOM,    // dB, project-wide
      softClip:  DEFAULT_SOFT_CLIP,
      length:    DEFAULT_BARS,  // song length; 0 for a song with no end
      lengthUnit: 'bars',    // ...in bars, or in seconds when 'time'
      loop:      true,      // ...and whether it wraps there, not stopping
      // The looped region, in the unit the transport counts in -- beats for a
      // length in bars, seconds for one in time.  Empty is the whole song.
      loopStart: 0,
      loopEnd:   0,
      pos:       0,          // where the transport is, in that same unit
      // An offline render, which reports into the toolbar rather than over the
      // project: what it is doing, how far along, and the cancel it polls
      render:    {on: false, label: '', fraction: 0, stop: false},

      statusMessage:  'Ready',
      libComps:       [],   // palette entries from the loaded libraries
      libList:        [],   // [{name, builtin}] of the loaded libraries
      graph:          {components: {}, connections: []},
      libGraph:       {components: {}, connections: []},   // library-edit scratch
      libEdit:        null, // {lib, name, dirty} while editing a library entry
      classFace:      null, // {type, config} while laying out a CLASS's face
      compoundStack:  [],   // open compound editors: [{id, name}], deepest last
      uiEdit:         false,   // subgraph UI-edit mode: drag elements onto a face
      stats:          {},
      voiceStats:     null,  // per-component width and memory, by leaf path
      profiling:      false, // measuring per-component CPU; costs a worker
      cpu:            {},    // component path -> packed load level, while it is
      cpuLoad:        null,  // ...and the same measurement unrounded, by path
      clockRes:       0,     // us the profiling clock turned out to resolve to
      blockUS:        0,     // the block every measurement is a share of

      settings: {
        author:  '',
        audio:   {input: '', output: ''},   // empty is "whatever the system uses"
        midi:    {input: '', output: ''},
      },
    }
  },


  computed: {
    playing() {return this.state == 'playing'},


    // A face with edits since it was last written.  The undo DEPTH says it: back
    // at the depth it was saved at is back at what was saved, and a fresh edit
    // past that clears the redo stack, so the depth can never coincide by
    // accident (see editClassFace).
    faceDirty() {
      const cf = this.classFace
      return !!cf && cf.undo.length != cf.mark
    },


    // What the face editor's undo and redo buttons read
    faceUndo() {
      return {canUndo: !!this.classFace?.undo.length,
        canRedo: !!this.classFace?.redo.length, dirty: this.faceDirty}
    },

    // A length in time is a length in time, whatever the tempo does with it; a
    // length in bars is sent as beats, which is what the transport counts, so
    // the time signature converts.
    timedLength() {return this.lengthUnit == 'time'},
    songLength() {
      if (this.timedLength) return this.length
      return this.length * barBeats(this.timeSig)
    },


    // The song's length in bars, whatever unit its end was set in -- what a
    // curve that has to have a length of its own is given (see fixLaneBars).  A
    // song set in time needs the tempo running now to say how many bars that
    // is, the same estimate a bar count carries everywhere else; one with no end
    // has no length to hand out at all.
    songBars() {
      if (!this.length) return LANE_BARS
      return this.timedLength
        ? this.length * this.bpm / (60 * barBeats(this.timeSig)) : this.length
    },


    // Where the transport is, in bars: what a curve holding a length of its own
    // is read against (see ui/Curve.vue)
    posBars() {
      const beats = this.timedLength ? this.pos * this.bpm / 60 : this.pos
      return beats / barBeats(this.timeSig)
    },

    // Running at all: paused still holds a built graph, so the tempo and the
    // rest of the transport stay live
    active()  {return this.state != 'stopped'},


    // Palette: the built-in component classes plus the shipped libraries'
    // components.  What the user made is reached from the tree -- the palette
    // is what Skwerl came with.
    componentTypes() {
      const shipped =
        new Set(this.libList.filter(l => l.builtin).map(l => l.name))

      return [...(this.engine?.components || []),
        ...this.libComps.filter(c => shipped.has(c.ref.lib))]
    },


    // Where a component may be published: a shipped library is re-fetched on
    // every load, so writing to one would be undone at reload (see
    // Libraries.store)
    // In dev that includes the app's own, which are edited in place (see
    // Libraries.writable)
    writableLibs() {return this.libList.filter(l => libraries.writable(l.name))},


    // Root of what the main pane shows: the project, or the scratch graph
    // holding the library component being edited.
    rootGraph() {return this.libEdit ? this.libGraph : this.graph},


    // Config of the deepest open compound (walks the stack), or null.
    activeCompound() {
      if (!this.compoundStack.length) return null
      let cfg = this.rootGraph.components[this.compoundStack[0].id]
      for (let i = 1; i < this.compoundStack.length && cfg; i++)
        cfg = cfg.data?.graph?.components?.[this.compoundStack[i].id]
      return cfg || null
    },


    // Graph currently shown in the main pane: top level, or a compound's internals
    activeGraph() {
      return this.activeCompound ? this.activeCompound.data.graph : this.rootGraph
    },
  },


  // Subgraph elements read this to become add-sources in UI-edit mode; provided
  // (not a prop) because they're deep under GraphPane/Grid/GridComponent.  A
  // computed ref stays reactive; Vue auto-unwraps it on inject.
  provide() {return {uiEdit: computed(() => this.uiEdit)}},


  watch: {
    // Nothing is measured while the transport is not running, so the last
    // readings must not sit there looking live.
    playing(on) {if (!on) this.clearCPU()},

    // A length in bars is sent in beats, so how many beats a bar holds is part
    // of it.  One in time does not care -- but the meter still goes down, since
    // it is what a length in bars is worth to a component holding one of its
    // own (see audio/Automation.js).
    timeSig() {
      if (this.length && !this.timedLength)
        this.setSong(this.length, this.lengthUnit, this.loop)
      else this.sendSong()
    },
  },


  mounted() {
    // Boxes waiting for their component's echo (see command, keepLayout).
    // Not reactive: nothing draws from it, and it holds the very objects the
    // graph will hold a moment later.
    this._boxes = new Map()

    // Every write the user asks for goes through the registry, so replacing
    // something in the library is asked about in one place
    registry.confirm = (kind, path) => this.confirmOverwrite(kind, path)

    this.init()
    installHover()      // one listener for the whole app (see help/panel.js)
    document.addEventListener('keydown', this.onKeyDown)
    document.addEventListener('visibilitychange', this.onHide)
    window.addEventListener('wheel', this.onWheel, {passive: false, capture: true})
    document.addEventListener('contextmenu', this.onMenu, true)
  },


  beforeUnmount() {
    registry.confirm = null
    document.removeEventListener('keydown', this.onKeyDown)
    document.removeEventListener('visibilitychange', this.onHide)
    window.removeEventListener('wheel', this.onWheel, {capture: true})
    document.removeEventListener('contextmenu', this.onMenu, true)
    clearTimeout(this._storeTimer)
    clearInterval(this._recInt)

    // Hand the audio hardware back.  In dev this runs on every edit, and an
    // engine left running would take its context and worklet with it.
    //
    // The recorder goes first and the context waits for it: stopping the take
    // means an IndexedDB round trip, and closing the context out from under a
    // MediaRecorder still capturing from it takes the renderer down with it.
    // Nothing can be awaited here, so the close is chained instead.
    const engine = this.engine
    Promise.resolve(this._autoRec?.stop())
      .catch(e => console.log('Stopping the recording:', e.message))
      .finally(() => engine?.close())
  },


  methods: {
    async init() {
      // Before anything is built from a face: the palette entries are built in
      // the engine's constructor, and a component built from a stale face would
      // have to be re-drawn afterwards (see engine/faces.js)
      await loadFaces()

      this._graph = new CompGraphHistory(this.graph)
      this._graph.addListener(this.onGraphCommand)
      this._libGraph = new CompGraphHistory(this.libGraph)

      // What a control reads to know the port its output drives.  The graph
      // itself, handed over once: it is deeply reactive and every command
      // mutates it in place, so nothing has to be told when it changes (see
      // ui/portDests.js).
      watchGraph(this.graph)

      this.engine = new AudioEngine()
      // Owns the live control mappings, following config.midi and .pad on the
      // project graph -- never the library-edit scratch graph
      this._ctrlMap = new CtrlMap(this.engine, this._graph, this.command)
      await this.engine.init()
      this.engine.onCommand = this.onEngineCommand
      this.engine.onStats   = msg => this.stats.usage = msg.data
      // The transport's own tempo, so the title bar follows a BPM Out component
      this.engine.onBPM     = msg => this.bpm = msg.data
      this.engine.onWarn    = msg => this.message(msg)
      // Where the transport is, for the timeline: beats or seconds, whichever
      // the song's end is set in
      this.engine.onPos     = p => {
        if (this._seekUntil < performance.now())
          this.pos = this.timedLength ? p[1] : p[0]
      }
      // The audio thread stopped itself over a NaN.  Run the normal stop, so
      // the chain is rebuilt (which clears what latched) and the recording is
      // closed out like any other.
      this.engine.onHalt    = msg => {
        this.message(msg)
        this.stopAudio()
      }
      // The song reached its end.  The audio thread has already gone silent;
      // the normal stop is what rewinds it, so play starts from the top again.
      this.engine.onEnded   = () => {
        this.message('Song ended')
        this.stopAudio()
      }
      // What each component runs and holds; the inspector reads it off the root
      this.engine.onVoiceStats = rows => this.voiceStats = rows
      // Message indices for ports the worker has just registered -- a strip
      // added, a control dropped on a compound's face.  A control reads and
      // writes through the config this puts them on, and an index is not
      // something this side can work out (see AudioGraph._handIndices).
      this.engine.onPorts   = rows => this.onPorts(rows)
      // A sample too long to decode being written to disk in pages, which for
      // a twelve hour one takes minutes (see engine/samplePages.js)
      this.engine.onCaching = (id, p) => {
        if (p < 1) this.message(`Preparing sample: ${Math.round(p * 100)}%`)
      }
      // Per component CPU, while the toolbar toggle is on
      this.engine.onCPUIds  = ids => this._cpuIds = ids
      this.engine.onCPU     = values => this.onCPU(values)
      this._cpuIds = []
      this._seekUntil = 0
      this.blockUS = _BLOCK_ / this.engine.ctx.sampleRate * 1e6

      // Records whenever the engine runs.  Anything a crash left half-written
      // is closed out first, so its clip still shows up in the dialog.
      this._autoRec = new AutoRecorder(this.engine.ctx, this.engine.out)
      this._autoRec.onMessage = this.message
      this._autoRec.watchMIDI(this.engine.midiHandler)
      recordings.recover().catch(e => console.log('Recording recovery', e))

      // Libraries must be in place before a project's refs can be expanded
      await this.loadLibraries()
      this.restoreSettings()
      await this.restoreProject()
    },


    async loadLibraries() {
      try {
        await libraries.loadBuiltins()
      } catch (e) {
        this.message(`Could not load built-in libraries: ${e.message}`)
      }

      await libraries.restore()
      this.refreshLibs()
    },


    refreshLibs() {
      this.libComps = libraries.entries()
      this.libList  = libraries.list()
    },


    // --- Library components --------------------------------------------------
    // Detach a linked compound so it can be edited in this project.
    importCompound(id) {
      const cmds = importCommands(this.activeGraph, id)
      if (!cmds) {
        this.message('Missing library component')
        return false
      }

      for (const [cmd, data] of cmds) this.onGridCommand(cmd, data)
      this.message('Imported into project')

      return true
    },


    onAdded(id) {
      if (this._openAfter != id) return
      this._openAfter = null
      this.openCompound(id)
    },


    // Only a library that can be written to is offered: linking replaces the
    // component with a reference to the slot, so publishing somewhere that does
    // not survive a reload would take its internals out of the project and
    // leave nothing to resolve.
    async saveToLibrary(id) {
      const config = deepRaw(this.activeGraph.components[id])
      if (config?.type != 'compound') return
      if (config.ref && !expandRefs(config))
        return this.message('Missing library component')

      const slot = await this.$refs.saveLibDialog.open(
        config.from ?? config.ref, config.name, this.writableLibs)
      if (!slot) return

      if (slot.create) libraries.create(slot.lib)
      const wrote = await libraries.publish(slot.lib, slot.name, config)
      if (!wrote) return this.message(`Could not save to ${slot.lib}`)

      this.refreshLibs()

      for (const [cmd, data] of linkCommands(this.activeGraph, id, slot))
        this.onGridCommand(cmd, data)

      // Other references to the slot pick the new version up right away.  A
      // library that lives on disk says where it landed, as the face editor
      // does -- in dev that file is source (see Libraries.store).
      const also = this.compoundStack.length ? '' : this.relinkRefs(slot, id)
      this.message(typeof wrote == 'string'
        ? `Wrote ${wrote}${also}` : `Saved to ${slot.lib}${also}`)
    },


    // Tree "Edit": open the library component itself, under its own scratch
    // root, so the project is untouched until it is explicitly saved.
    //
    // Taken from a snapshot, because the dialogs below are awaited before it is
    // used and the tree hands over the live entry.
    async editLibComponent(comp) {
      const ref    = {...comp.ref}
      const config = deepRaw(comp)

      // One of the app's own libraries is source, and in DEV it is edited in
      // place: saving writes `media/libraries/<lib>.skwerl-lib`, the way laying
      // out a class face writes `src/faces` (see Libraries.store).  Outside dev
      // there is nowhere to write it to.
      //
      // Before anything is settled below: an entry that could not have been
      // opened anyway must not cost the one that is open.
      if (!libraries.writable(ref.lib))
        return this.message(`${ref.lib} is built-in and cannot be changed`)

      // Already on it -- back to its root, and its work is left alone
      if (this.libEdit?.lib == ref.lib && this.libEdit.name == ref.name)
        return this.jumpCompound(0)

      // Another entry is switched away from, not refused: this is the way in
      // from a linked compound INSIDE the one being edited, so refusing it left
      // a status line and no way to see what it meant.  An unsaved entry asks
      // save/discard/cancel first, and Cancel leaves the editor where it was.
      if (!await this.leaveLibEdit()) return
      if (!await this.enterEditor()) return

      delete config.ref
      moveTo(config, 0, 0)

      this.jumpCompound(0)   // leave any open compound first
      this.libEdit = {...ref, dirty: false}
      this._openAfter = LIB_ID
      this.command('add-comp', {id: LIB_ID, config})
    },


    // False if the entry did not reach storage: the editor stays open on the
    // work rather than closing over a save that did not happen.
    async saveLibEdit() {
      const {lib, name} = this.libEdit

      const wrote =
        await libraries.publish(lib, name, this.libGraph.components[LIB_ID])
      if (!wrote) {
        this.message(`Could not save to ${lib}`)
        return false
      }

      this.refreshLibs()
      this.closeLibEdit()
      const also = this.relinkRefs({lib, name})
      this.message(typeof wrote == 'string'
        ? `Wrote ${wrote}${also}` : `Saved ${name} to ${lib}${also}`)
      return true
    },


    // Push a library change into the project at once, so every reference to the
    // slot shows the new face.  Returns how many instances moved.
    relinkSlot(ref, except) {
      const cmds = relinkCommands(this.graph, ref, except)
      for (const [cmd, data] of cmds) this.command(cmd, data)

      return cmds.filter(c => c[0] == 'add-comp').length
    },


    // ...as a message suffix
    relinkRefs(ref, except) {
      const n = this.relinkSlot(ref, except)
      return n ? ` — updated ${n} instance${n == 1 ? '' : 's'}` : ''
    },


    // A library arriving (or replacing a loaded one) reaches every instance of
    // every slot in it -- a reference that could not resolve until now
    // included, so a dangling link comes back without a reload (see
    // expandRefs).  Top level only, as a slot relink is.
    relinkLibrary(lib) {
      let n = 0

      for (const name of Object.keys(libraries.libs[lib]?.components || {}))
        n += this.relinkSlot({lib, name})

      return n
    },


    closeLibEdit() {
      this.jumpCompound(0)
      this.libEdit = null
      this.command('del-comp', LIB_ID)
    },


    // Leaving a library edit with unsaved work needs a decision.  False means
    // the user cancelled, so a caller can abort what it was leaving for.
    async askLibEdit() {
      const {name, dirty} = this.libEdit
      if (!dirty) {
        this.closeLibEdit()
        return true
      }

      const choice = await this.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Save changes to “${name}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') return await this.saveLibEdit()
      if (choice == 'discard') this.closeLibEdit()
      else return false

      return true
    },


    // A library edit owns the main pane, so anything that replaces the project
    // has to settle it first -- else the load lands behind the scratch graph,
    // exactly as it would behind an open compound (see loadProject).
    async leaveLibEdit() {
      return !this.libEdit || await this.askLibEdit()
    },


    onGraphCommand(cmd, data) {
      //console.log('Engine -> App', cmd, data)

      switch (cmd) {
      case 'end-load':
        // A count saved by a build that only ever grew, or one whose references
        // have since gone, is corrected the moment the project is open -- the
        // same walk that runs after an edit (see engine/strips.js).  Whatever
        // does not fit is left where it is, as it is for everything else here.
        this.$nextTick(() => {this.settleStrips(); this.action('snap')})

        // Media tables are stored by path, so fetch what the project referenced
        resolveMedia(this.graph, this.engine)

        if (this.restoring) {
          this.restoring = false
          this.restoreStack(this._restoreStack)
          this._restoreStack = null
        } else this.storeProject()
        break

      case 'reset': case 'load': break

      default:
        // A media table is referenced by path; the samples are a cache that
        // has to be refilled whenever an edit, undo, redo or paste changes
        // which table a component points at.  No-ops when nothing moved.
        resolveMedia(this.graph, this.engine)

        if (!this._graph._inLoad && !this._graph._transient) {
          this.undoState = this._graph.undoState
          this.modified = true
          this.storeProject()
        }
        break
      }
    },


    onEngineCommand(cmd, data) {
      //console.log('App -> Engine', cmd, data)

      // The boxes this side kept when it sent the command, back onto what came
      // home in their place -- before anything adopts the config, since that
      // is the object the grid draws from (see command, engine/layout.js)
      if (cmd == 'add-comp') this.keepLayout(data.id, data.config)
      else if (cmd == 'load')
        for (const [id, config] of Object.entries(data.components ?? {}))
          this.keepLayout(id, config)

      // A component deleted, or a project loaded over it, takes its panel with
      // it.  A panel outlives the face that opened it -- that is the point of
      // one -- so nothing unmounts to let go of the claim (see panelState).
      if (cmd == 'del-comp') panel.releaseID(data)
      else if (cmd == 'reset') panel.releaseID()

      // While a compound editor is open, worker echoes for that compound's
      // path-keyed leaves route into its isolated sub-editor (see design).
      if (this._subGraph && this.toSub(cmd, data)) {
        data = this.stripPath(cmd, data)
        this._subGraph.command(cmd, data)

        if (!this._subGraph._inLoad && !this._subGraph._transient) {
          if (this.libEdit) this.libEdit.dirty = true
          else {
            this.modified = true
            this.storeProject()
          }
        }

      } else this.rootHistory(cmd, data).command(cmd, data)

      // Sub-editor commands never reach the root graph's listeners, so the
      // media resolve there would miss them -- and the leaves are the same
      // objects either way, addressed from the root by their full path.
      resolveMedia(this.graph, this.engine)

      if (cmd == 'add-comp' && this._openAfter) this.onAdded(data.id)
    },


    // A component's boxes, handed back to the config the worker echoed.  Gone
    // once used: the next add under that id is a different component, and one
    // whose echo never comes (a load replaced it first) must not leave its
    // boxes waiting for it.
    //
    // Where there are none the worker made this component, not the UI -- an
    // expansion the UI never sent -- and `buildFace` gives it the size its
    // face was designed at (see engine/faces.js).
    keepLayout(id, config) {
      const boxes = this._boxes.get(id)
      this._boxes.delete(id)
      if (boxes && config) applyLayout(config, boxes)
    },


    // Ports the worker has just registered, onto the configs this side holds.
    // Not a command: nothing about the graph changed that this side does not
    // already know, so there is nothing to undo and nothing to echo onward --
    // it is the same port, finally addressable.
    //
    // The component is named by PATH, and the leaves of a compound are nested
    // inside it here, so the walk is the same one an edit takes (see
    // CompGraphHistory._resolveComp).  A sub-editor holds the very same config
    // objects, so writing them once reaches both views.
    onPorts(rows) {
      for (const {id, port, _index, _modIndex} of rows ?? []) {
        const comp = this.rootHistory('set-value', {id})._resolveComp?.(id)
        const cfg  = comp?.inputs?.[port] ?? comp?.state?.[port]
        if (!cfg) continue

        cfg._index = _index
        if (_modIndex != undefined) cfg._modIndex = _modIndex
      }
    },


    // Echoes under the library-edit root go to its scratch graph, never to the
    // project.  Keyed off the id, so the teardown echo still lands there after
    // the session state is cleared.
    rootHistory(cmd, data) {
      const ids = this.cmdIds(cmd, data)
      const lib = ids
        ? ids.some(id => id == LIB_ID || id?.startsWith(LIB_ID + '/'))
        : !!this.libEdit

      return lib ? this._libGraph : this._graph
    },


    // --- Compound sub-editor -------------------------------------------------
    activePath() {return this.compoundStack.map(s => s.id).join('/')},


    // Main-grid structural commands: prefix + route to the active sub-editor
    // when inside a compound, else drive the top graph.
    onGridCommand(cmd, data) {
      if (this._subGraph) this.subCommand(cmd, data)
      else this.command(cmd, data)
    },


    onPaletteStart(comp) {this.$refs.pane?.setPendingComp(comp)},
    onPaletteEnd()       {this.$refs.pane?.paletteDragEnd()},


    // --- Media drops ---------------------------------------------------------
    // Dropped on empty grid, every library item builds the component that holds
    // it, stacked down from the cursor and undone as one step.  A project is
    // not a component -- it replaces what is loaded -- so it only means
    // anything dropped on its own.
    async onMediaDrop({uris, x, y}) {
      const items = uris.map(uri => ({uri, kind: parse(uri).kind}))

      if (items.length == 1 && items[0].kind == 'project')
        return this.openProjectMedia(items[0].uri)

      const drop = items.filter(i => i.kind != 'project')
      if (drop.length < items.length)
        this.message('Drop a project on its own to open it')

      // Every item read before anything is committed: the reads are async, and
      // a block held open across them would swallow whatever else happened
      const built = []

      for (const {uri, kind} of drop) {
        const type = DROP_COMP[kind]
        const tmpl = type && this.engine.components.find(c => c.type == type)
        if (!tmpl) {this.message(`Nothing holds a ${kind}`); continue}

        try {
          // Built from the class rather than from the palette's template: what
          // the item holds may decide the port set and the footprint both -- a
          // file of four sequences is a four lane Beat Seq (see strips.js)
          const data   = {...tmpl.data, ...await mediaData(uri)}
          const config = deepRaw(configFor(type, data))

          // ...and the kinds whose settings are port values and not data
          await mediaValues(uri, config)

          built.push({type, config})

        } catch (e) {
          this.message(`Could not load: ${e.message}`)
        }
      }

      if (!built.length) return

      const many = 1 < built.length
      if (many) this.command('begin-block', 'add components')

      let at = null, added = 0, last = ''

      for (const {type, config} of built) {
        const box = layoutFor(config)
        moveTo(config, x - Math.round(box.width / 2),
          at ?? y - Math.round(box.height / 2))
        if (!this.$refs.pane.canPlace(box)) continue

        this.onGridCommand('add-comp',
          {id: this.$refs.pane.newCompID(type), config})
        at   = box.y + box.height + 1
        last = type
        added++
      }

      if (many) this.command('end-block')

      if (!added) return this.message('Cannot place component')

      const short = built.length - added
      this.message((added == 1 ? `Added ${last}` : `Added ${added} components`) +
        (short ? ` -- no room for ${short} more` : ''))
    },


    // Bring every growing component's strip count into line with what refers to
    // it.  The grid owns it, because the footprint and the room for it are the
    // grid's (see Grid.settle); this is the reach for everything that writes a
    // strip's data rather than wiring one -- a media drop onto a lane.
    settleStrips() {this.$refs.pane?.settle()},


    // ...and a strip explicitly added or deleted, which for a component that
    // creates them takes its ports and its wires with it (see stripEdit.js)
    insStrip(id, at) {return !!this.$refs.pane?.insStrip(id, at)},
    delStrip(id, at) {return !!this.$refs.pane?.delStrip(id, at)},


    // Ask for one line of text.  Anything nested reaches it through $root, the
    // way command() and message() are reached, so no component has to own a
    // dialog of its own to ask a question.
    prompt(opts) {return this.$refs.promptDialog.open(opts)},


    // The same reach for a yes/no question.  True when the accept button was
    // picked, so it drops straight into what window.confirm() used to hold.
    async confirm({title, message, label = 'OK'}) {
      return await this.$refs.confirmDialog.open({title, message,
        buttons: [{name: 'accept', label, accept: true},
          {name: 'cancel', label: 'Cancel'}]}) == 'accept'
    },


    // The registry's overwrite hook: anything about to replace a library item
    // stops here first
    async confirmOverwrite(kind, path) {
      const choice = await this.$refs.confirmDialog.open({
        title:   'Replace?',
        message: `“${baseName(path)}” is already in the library.  Replace it?`,
        buttons: [{name: 'replace', label: 'Replace', accept: true},
          {name: 'cancel', label: 'Cancel'}],
      })

      return choice == 'replace'
    },


    // --- Saving to the library -----------------------------------------------
    // A component whose data is a library kind in its own right: a curve's
    // shape, a piano roll's patterns.
    async saveComponentMedia(id) {
      const comp = deepRaw(this.activeGraph.components[id])
      const kind = SAVABLE[comp?.type]?.kind
      if (!kind) return this.message(`Nothing to save from ${comp?.type}`)

      const name = await this.$refs.saveMediaDialog.open(
        {kind, name: comp?.name ?? id})
      if (!name) return

      try {
        const uri = await saveMedia(comp, name)
        if (uri) this.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.message(`Could not save: ${e.message}`)
      }
    },


    // True once the project is in the library, so a caller can tell a save
    // that happened from one that was cancelled
    async saveProjectToLibrary() {
      const name = await this.$refs.saveMediaDialog.open({kind: 'project',
        title: 'Save Project to Library', label: 'Project', name: this.project})
      if (!name) return false

      // The slot's name is the project's name from here on, so it is what goes
      // into the file too -- put back if the save doesn't happen
      const was    = this.project
      this.project = projectName(name)

      try {
        const data = this.getProject()
        const uri  = await saveProject(name, await packProject(
          serializeJSON(data, 2), await collectParts(data)))

        if (uri) {
          this.modified = false
          this.storeProject()
          this.message(`Saved ${baseName(parse(uri).path)} to the library`)

          return true
        }

      } catch (e) {
        this.message(`Could not save: ${e.message}`)
      }

      this.project = was

      return false
    },


    // Replacing the project with unsaved work in it needs a decision.  False
    // means the user cancelled, so a caller drops what it was leaving for.
    async askSaveProject() {
      if (!this.modified) return true

      const choice = await this.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Save changes to “${this.project}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') return this.saveProjectToLibrary()

      return choice == 'discard'
    },


    // A project from the library replaces what is loaded, whether it was
    // dropped on the grid or opened from the tree
    async openProjectMedia(uri) {
      if (!await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return

      const name = projectName(parse(uri).path)
      // Whatever the library holds it as: a project with media in it was
      // stored as the container, not as text (see projectFile.js)
      const {project, parts} = await unpackProject(await registry.raw(uri))
      if (parts.size) await installParts(parts)

      this.project  = name
      this.loadProject(project)
      this.modified = false
      this.message(`Opened ${name}`)
    },


    // ids a command targets, or null for id-less markers (block/undo/redo)
    cmdIds(cmd, data) {
      switch (cmd) {
      case 'del-comp':                  return [data]   // data is a bare id
      case 'add-comp': case 'rsz-comp':
      case 'set-value': case 'edit':    return [data.id]
      case 'add-con':   case 'del-con': return [data.srcID, data.dstID]
      case 'mov-comps':                 return Object.keys(data)
      default:                          return null
      }
    },


    toSub(cmd, data) {
      const ids = this.cmdIds(cmd, data)
      if (!ids) return true   // markers -> the open sub-editor
      const base = this.activePath()
      // The compound's own id (== base) is a face edit -> its own sub-editor
      return ids.some(id => id == base || id?.startsWith(base + '/'))
    },


    mapPath(cmd, data, fn) {
      if (cmd == 'del-comp') return fn(data)   // data is a bare id string
      if (cmd == 'mov-comps') {
        const m = {}
        for (const k in data) m[fn(k)] = data[k]
        return m
      }
      if (data == null || typeof data != 'object') return data   // block descs
      const d = {...data}
      if ('id' in d)    d.id    = fn(d.id)
      if ('srcID' in d) d.srcID = fn(d.srcID)
      if ('dstID' in d) d.dstID = fn(d.dstID)
      return d
    },


    // '' is the sub-editor's own compound (a face self-edit): base <-> '' both ways
    addPath(cmd, data) {
      const base = this.activePath()
      return this.mapPath(cmd, data, id => id === '' ? base : base + '/' + id)
    },
    stripPath(cmd, data) {
      const base = this.activePath()
      return this.mapPath(cmd, data, id =>
        id === base ? '' : (id?.startsWith(base + '/') ? id.slice(base.length + 1) : id))
    },


    subCommand(cmd, data) {this.command(cmd, this.addPath(cmd, data))},


    makeSubGraph() {
      const cfg = this.activeCompound
      this._subGraph = null

      if (cfg) {
        cfg.data ??= {graph: {components: {}, connections: []}}
        cfg.data.graph ??= {components: {}, connections: []}
        cfg.data.history = {
          undo: cfg.data.history?.undo || [],
          redo: cfg.data.history?.redo || [],
        }
        this._subGraph = new CompGraphHistory(cfg.data.graph, true)
        this._subGraph.history = cfg.data.history
        this._subGraph._self = cfg // the compound's own config, for face self-edits
      }

      // Edits in here echo to this graph, not the project's (see CtrlMap.follow)
      this._ctrlMap?.follow(this._subGraph)
    },


    // Moving into a component editor -- a compound, or a library entry.  Both
    // of them replace what the panel is ABOUT, so whatever it was about has to
    // give way first, in one place rather than at each door:
    //
    //  - a class face being laid out.  The Face tab has one subject and a class
    //    face wins it, so leaving one open showed the face of a component that
    //    is not even in the graph being entered.
    //  - a component's panel view, which is a view of something in the graph
    //    being left -- and outlives its face on purpose, so nothing unmounts to
    //    let it go (see panelState.releaseID).
    //
    // False where the move must not happen: an unsaved face said Cancel.  The
    // caller does nothing at all in that case -- half a move is worse than none.
    async enterEditor() {
      if (!await this.askClassFace()) return false

      this.classFace = null
      this.uiEdit    = false
      panel.releaseID()

      return true
    },


    async openCompound(id) {
      const parent = this.activeCompound
      const comps  = parent ? parent.data.graph.components
        : this.rootGraph.components
      const cfg    = comps[id]
      if (!cfg || cfg.type != 'compound') return

      // A linked compound is a black box: the UI holds only its face
      if (cfg.ref) return this.message(
        `${cfg.name} is a library component — import it to edit`)

      if (!await this.enterEditor()) return

      this.$refs.pane?.clearSelection()
      this.compoundStack.push({id, name: cfg.name ?? id})
      this.makeSubGraph()
      this.storeProject()   // remember where the breadcrumb is
    },


    jumpCompound(depth, store = true) {
      this.compoundStack.splice(depth)
      this.makeSubGraph()
      if (store) this.storeProject()
    },


    // Re-open the compound path a reload interrupted.  Only the ids are stored;
    // the names and sub-editors come from the configs, as on a fresh drill-in.
    async restoreStack(ids) {
      for (const id of ids || []) {
        const depth = this.compoundStack.length
        await this.openCompound(id)
        if (this.compoundStack.length == depth) break   // gone, or not editable
      }
    },


    toggleUIEdit() {this.uiEdit = !this.uiEdit},


    exitCompound() {this.jumpCompound(this.compoundStack.length - 1)},


    // Dispatch a face edit (from FaceEditor) to the current compound.  Sent to
    // the worker by flattened path; the echo routes back into this compound's
    // sub-editor as a self-edit (id ''), so it applies to the compound config
    // and lands in its isolated history -- undone by Ctrl+Z while inside it.
    editActiveCompound({patch, inverse, desc}) {
      // A CLASS's face is not part of the project: it is a file under
      // `src/faces`, so the same patch goes to the draft the editor is holding
      // and the file is written when it is saved (see editClassFace).  Nothing
      // is sent to the worker -- what is on the grid is still the old face
      // until the file is written and the module reloads.
      if (this.classFace) {
        const cf = this.classFace
        Patch.apply(cf.config, patch)
        cf.undo.push({patch, inverse, desc})
        cf.redo.length = 0
        return
      }

      if (this._subGraph) this.command('edit', {id: this.activePath(), patch, inverse, desc})
    },


    // Whether this component's face can be laid out here, which is the whole of
    // what offers Edit -- on the inspector and in the component's own menu, so
    // the two cannot drift apart (see Inspector, GridComponent).
    //
    // A compound's face is the project's, or the library entry's, so laying one
    // out is an ordinary thing to do.  A CLASS's is a file under `src/faces`
    // that only a dev server can write, and one of the app's own libraries is
    // the same: its file, written in dev and read-only outside it.
    //
    // Never a STRIP component.  Its layout is a function of the strip index --
    // `t: i => i * LANE` -- and a file holds data, so a designed one would
    // write the strips it happened to be showing and then have the class's laid
    // over them again (see engine/faces.js, buildFace).
    canEditFace(comp) {
      if (!comp) return false

      if (comp.type != 'compound')
        return import.meta.env.DEV && !hasStrips(ComponentRegistry[comp.type])

      return !comp.ref || libraries.writable(comp.ref.lib) || import.meta.env.DEV
    },


    // Lay out the selected component's face, from the inspector's Edit button.
    // Three kinds of face and three places one lives:
    //
    //  - a CLASS's is a file under `src/faces`, laid out in a draft here
    //  - a LOCAL compound's is part of the project, laid out inside it
    //  - a LINKED one's belongs to the library entry, not to this instance --
    //    the project holds only the face, so there is nothing here to edit and
    //    the entry is opened instead, exactly as the library tree's Edit does
    async editFace({id, comp}) {
      if (comp.type != 'compound') return this.editClassFace(comp.type)

      if (comp.ref) {
        const entry = libraries.get(comp.ref)
        if (!entry) return this.message('Missing library component')

        return this.editLibComponent({...deepRaw(entry), ref: comp.ref})
      }

      // uiEdit AFTER the move: entering an editor clears it, along with
      // whatever else the panel was about (see enterEditor)
      await this.openCompound(id)
      if (this.compoundStack[this.compoundStack.length - 1]?.id != id) return

      this.uiEdit = true
      panel.setTab('face')
    },


    // Lay out a class's face (dev only -- see server/FaceServer.js).  The draft
    // is built from the class the way any instance of it is, so what is being
    // dragged is exactly what a component of that type shows: the file that
    // designs it, or the class's own `ui`, or the automatic layout.
    //
    // Its own undo stack, like a compound's sub-editor: these edits are not the
    // project's, so they do not belong on the project's history -- undoing a
    // face nudge must not undo the component that was added before it.  `mark`
    // is the depth it was last written at, which is the whole of whether there
    // is anything unsaved (see faceDirty).
    async editClassFace(type) {
      if (!ComponentRegistry[type])
        return this.message(`${type} has no class to lay out`)

      if (this.classFace?.type == type) return panel.setTab('face')
      if (!await this.askClassFace()) return

      // Takes the Face tab's one subject, so a panel view of something else
      // goes with it -- the same rule entering a component editor follows
      panel.releaseID()

      this.classFace = {type, config: configFor(type),
        undo: [], redo: [], mark: 0}
      this.uiEdit    = true
      panel.setTab('face')
    },


    undoClassFace() {
      const cf   = this.classFace
      const edit = cf?.undo.pop()
      if (!edit) return

      Patch.apply(cf.config, edit.inverse)
      cf.redo.push(edit)
    },


    redoClassFace() {
      const cf   = this.classFace
      const edit = cf?.redo.pop()
      if (!edit) return

      Patch.apply(cf.config, edit.patch)
      cf.undo.push(edit)
    },


    // `src/faces/<Class>.json`, written or taken away.  What is loaded moves
    // with it, so the editor shows what the file now says instead of what it
    // said at startup -- which is what made Revert look like it did nothing.
    async putClassFace(method, body) {
      const {type} = this.classFace

      try {
        const res = await fetch(`/faces/${type}`,
          {method, headers: {'Content-Type': 'application/json'},
            body: body && JSON.stringify(body)})
        const out = await res.json()

        if (!res.ok) throw new Error(out.error || res.statusText)

        return out

      } catch (e) {
        this.message(`Could not write the face: ${e.message}`)
      }
    },


    async saveClassFace() {
      const cf = this.classFace
      const c  = cf.config

      // The whole face, ports included: where a port sits IS the layout, and
      // moving them is half of what the editor is for.  `resize` is written even
      // when there is none, so a range given up here stays given up rather than
      // falling back to what the class declares (see engine/faces.js).
      //
      // What the editor does NOT change is written back as it was found: a face
      // is the whole of what a component is called and where it is filed, and
      // this replaces the file outright.  From the DECLARATION rather than from
      // the draft, since the draft carries what was built from it -- a control's
      // choice list is expanded there, and baking that in would freeze a named
      // set at whatever it held today (see faces.buildFace).
      const was  = faceOf(cf.type)
      const face = deepRaw({name: was.name, cat: was.cat,
        width: layoutOf(c).width, height: layoutOf(c).height,
        resize: c.resize ?? null,
        ...(was.controls ? {controls: was.controls} : {}), ui: c.ui})
      const out  = await this.putClassFace('PUT', face)
      if (!out) return

      this.engine.setFace(cf.type, face)
      this.relayout(cf.type)
      cf.mark = cf.undo.length

      this.message(`Wrote ${out.written}`)

      // Saving finishes the job, the way finishing a library edit does: what
      // was being laid out is now what every component of this type shows, so
      // there is nothing left to be in the middle of.  Clean by now, so this
      // asks nothing.
      await this.closeClassFace()
    },


    // Every component of `type`, wherever it is, re-drawn from the face that is
    // now current -- the palette's entry and every instance already on the grid,
    // at any depth, since a class component may sit inside a compound.
    //
    // A redraw and not an edit: a class's face is never stored in the project
    // (it is rebuilt from the class on every load), and the worker never draws,
    // so nothing goes on the undo stack and nothing is sent to the engine.
    //
    // Its own `data` goes back in, so a grown component keeps the strips it
    // holds -- and its footprint is left alone for the same reason: the grown
    // axis is decided by the strip count, not by the face (see grow.js).
    relayout(type) {
      const walk = comps => {
        for (const comp of Object.values(comps || {})) {
          if (comp.type == type) {
            const fresh = configFor(type, comp.data)
            comp.ui = fresh.ui

            // The range travels with the face: without this an instance already
            // on the grid keeps whatever it was built with, so a face just made
            // resizable is not resizable until the project is loaded again
            if (fresh.resize) comp.resize = fresh.resize
            else delete comp.resize

            if (!comp.grow)
              sizeTo(comp, layoutOf(fresh).width, layoutOf(fresh).height)
          }

          walk(comp.data?.graph?.components)
        }
      }

      walk(this.graph.components)
      walk(this.libGraph.components)
    },


    // Back to what the class declares, or to the automatic layout where it
    // declares nothing.  The draft is rebuilt rather than left as it was: the
    // file is gone, so what is on screen has to be what a component of this
    // type now shows.
    async revertClassFace() {
      const cf  = this.classFace
      const out = await this.putClassFace('DELETE')
      if (!out) return

      this.engine.setFace(cf.type, null)
      this.relayout(cf.type)

      cf.config = configFor(cf.type)
      cf.undo.length = cf.redo.length = 0
      cf.mark = 0

      this.message(out.removed ? 'Face file removed'
        : 'There was no face file; this is what the class declares')
    },


    // Nothing here is on the project's undo stack and nothing is autosaved, so
    // leaving with a layout unwritten loses it outright
    async askClassFace() {
      if (!this.faceDirty) return true

      const choice = await this.$refs.confirmDialog.open({
        title:   'Unsaved face',
        message: `Write the layout of ${this.classFace.type} to its file?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') await this.saveClassFace()

      return choice == 'save' || choice == 'discard'
    },


    async closeClassFace() {
      if (!await this.askClassFace()) return

      this.classFace = null
      this.uiEdit    = false
      panel.setTab('inspector')
    },


    // Rename what a face element is called: re-key it in inputs/outputs/state
    // and update its face ui entry (one self-edit).  `key` is which of the
    // three the element is named in -- a knob and a view are renamed here as
    // much as a port, since every face element answers to a name of its own
    // (see FaceEditor.nameKey, Compound.faceElement).
    //
    // Inputs, outputs and state are three namespaces and not one, as they are
    // when an element is added, so the check is only against the names this one
    // could collide with (see Compound.nameClash).  External wires reference
    // the old name, so warn if the port is wired -- they aren't auto-rewired.
    renamePort({index, key, oldName, newName}) {
      const c = this.activeCompound
      newName = String(newName ?? '').trim()
      const dir = key == 'state' ? 'state' : `${key}s`
      if (!c || !newName || newName == oldName) return

      // Taken by another ELEMENT, not merely declared: a name a removed element
      // left behind in inputs/outputs/state belongs to nothing, and this rename
      // takes it over (see Compound.faceTaken)
      if (faceTaken(c, key, index).has(newName))
        return this.message(`"${newName}" is already on this face`)

      // Only the declaration moves: what else sits there is the leaf's own
      // spec, and the hoist puts it back under the new name in the same tick
      // (see CompGraphHistory.onEdit, faceStrip).  A view's whole entry would
      // otherwise be a deep copy of the leaf's data bag.
      const cfg = dir == 'state' ? {} : {type: c[dir][oldName]?.type}
      this.editActiveCompound({
        patch: [['set', [dir, newName], cfg], ['del', [dir, oldName]],
          ['set', ['ui', index, key], newName]],
        inverse: [['set', [dir, oldName], cfg], ['del', [dir, newName]],
          ['set', ['ui', index, key], oldName]],
        desc: 'rename element',
      })

      if (key != 'state' && this.compoundStack.length == 1) {
        const cid = this.compoundStack[0].id
        if (this.graph.connections.some(con => key == 'output'
            ? con.srcID == cid && con.srcPort == oldName
            : con.dstID == cid && con.dstPort == oldName))
          this.message('Renamed — reconnect its external wire')
      }
    },


    toggleProfile() {
      this.profiling = !this.profiling
      this.engine.setProfiling(this.profiling)

      if (this.profiling) return
      this.clearCPU()
      this.clockRes = 0   // a property of the clock, so it outlives a pause
    },


    clearCPU() {
      this.cpu     = {}
      this.cpuLoad = null
    },


    // Cost per component over the last report, as mean microseconds per block
    // followed by the number of blocks each one spiked in.  The engine measures
    // the leaves it actually runs, so each one is charged to every path that
    // contains it -- that is what makes a compound show what its contents cost,
    // and the same map work inside one.
    onCPU(values) {
      const n    = values.length / 2
      const load = {}

      // The worker measures itself before it starts publishing, so this is only
      // known once something has been reported
      if (!this.clockRes) this.clockRes = this.engine.clockRes()

      for (let i = 0; i < n; i++) {
        let at = this._cpuIds[i]
        if (at == undefined) continue

        while (true) {
          // Cost adds up the chain; a spike rate does not -- a compound spikes
          // as often as its worst leaf does, not as often as all of them put
          // together.
          const e = load[at] ??= {us: 0, spikes: 0}
          e.us += values[i]
          if (e.spikes < values[n + i]) e.spikes = values[n + i]

          const cut = at.lastIndexOf('/')
          if (cut < 0) break
          at = at.substring(0, cut)
        }
      }

      // Written key by key and only where the level moved, so the quantized
      // ramp keeps all but the busiest components from repainting at all.
      for (const id in load) {
        const e = load[id]
        const v = cpuPack(e.us / this.blockUS, SPIKE_RATE <= e.spikes)

        if (this.cpu[id] != v) this.cpu[id] = v
      }

      for (const id in this.cpu)
        if (!(id in load)) delete this.cpu[id]

      // Unrounded, for the inspector: the ring only needs a color, but a
      // reading someone is looking at should be the number that was measured.
      this.cpuLoad = load
    },


    // Start playing from `pos`, or move there and carry on if already playing.
    // A seek reaches the engine whenever the transport is not stopped (see
    // seek/active), so the paused case moves too rather than resuming where it
    // was left.
    playFrom(pos) {
      this.seek(pos)
      if (!this.playing) this.playPause()
    },


    // Play, or pause without giving up what the graph has built up.  A
    // recording spans the whole play..stop session: a pause holds the take
    // open, so the clip resumes where it stopped with none of the pause in it.
    playPause() {
      if (this.playing) {
        this.state = 'paused'
        this.message('Audio paused')

        // After the fade, so the clip ends on it rather than being cut -- and
        // only if the transport is still where we left it
        this.engine.stop().then(
          () => {if (this.state == 'paused') this._autoRec.pause()})
        return
      }

      const resuming = this.state == 'paused'
      this.state = 'playing'
      // A fresh start plays from wherever the transport was left, which is what
      // makes scrubbing while stopped work.  A resume must not move it.
      if (!resuming && this.pos) this.engine.seek(this.pos)
      this.engine.play()
      this.message(resuming ? 'Audio resumed' : 'Audio started')

      if (resuming) return this._autoRec.resume()

      this._autoRec.start(this.project)
      this.recSec  = 0
      // Recording can stop on its own while the engine plays on (an idle
      // session), so the timer follows the recorder rather than the transport
      this._recInt = setInterval(() => {
        this.recSec    = this._autoRec.seconds
        this.recording = this._autoRec.active
      }, 250)
    },


    // Stop is a standing start: the transport rewinds and the audio chain is
    // rebuilt, so nothing a component accumulated survives.  Finalizing the
    // clip waits, since it is only complete once its last chunk lands.
    async stopAudio() {
      // Already stopped: there is nothing to tear down, so this is just the
      // rewind half, which is what a transport scrubbed away from the top wants
      if (!this.active) return this.seek(0)

      clearInterval(this._recInt)
      this.state = 'stopped'
      // A standing start, as the engine's own is.  Through seek: the position
      // reports still in flight during the kill's fade would otherwise land
      // after this and drag the marker back to where the stop was pressed.
      // State first, so this does not seek the engine mid-fade.
      this.seek(0)
      this.message('Audio stopped')

      // Awaited: kill fades first, and the clip should end on that fade rather
      // than on the last full-level block before it
      await this.engine.kill()
      await this._autoRec.stop()
      this.recSec = 0
      this.recording = false
    },


    // Every BPM Out in the project, at any depth, that the title bar can move:
    // one whose `bpm` input is wired is driven by the graph, not by a value.  A
    // linked compound is a black box, so its internals aren't reachable.
    bpmOuts(graph = this.graph, path = '') {
      const out   = []
      const wired = id => (graph.connections || []).some(
        c => c.dstID == id && c.dstPort == 'bpm')

      for (const [id, comp] of Object.entries(graph.components || {})) {
        if (comp.type == 'BPMOut') {
          if (!wired(id))
            out.push({id: path + id, value: comp.inputs?.bpm?.value})

        } else if (comp.data?.graph)
          out.push(...this.bpmOuts(comp.data.graph, path + id + '/'))
      }

      return out
    },


    // The title bar and the transport share one tempo.  Setting it here also
    // moves any BPM Out component, which would otherwise write its own value
    // back over this every block; the worker reports what it actually runs at,
    // so a tempo the graph really owns (a wired BPM Out) still wins.
    // `store` is false while loading a project, which owns both already.
    setBPM(bpm, store = true) {
      bpm = +bpm
      if (!isFinite(bpm)) bpm = DEFAULT_BPM      // 0 clamps, junk falls back
      bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, bpm))
      this.bpm = bpm
      this.engine?.setBPM(bpm)
      if (!store) return

      for (const {id, value} of this.bpmOuts())
        if (value != bpm)
          this.command('set-value',
            {id, port: 'bpm', key: 'value', start: value, end: bpm})

      this.modified = true
      this.storeProject()
    },


    // The whole project leaves through one output stage, so headroom and the
    // soft clip belong to the project rather than to any one Audio Out.
    setOutput(headroom, softClip, store = true) {
      headroom = +headroom
      if (!isFinite(headroom)) headroom = DEFAULT_HEADROOM
      this.headroom = Math.max(MIN_HEADROOM, Math.min(0, headroom))
      this.softClip = !!softClip
      this.engine?.setOutput(this.headroom, this.softClip)
      if (!store) return

      this.modified = true
      this.storeProject()
    },


    // Where the song ends -- `unit` bars or seconds of time -- and whether it
    // wraps there.  A length of 0 is a song with no end: the transport runs
    // until it is stopped, which is what a patch being worked on wants.
    //
    // Bars hold whatever the tempo does, so they are what a song's end is best
    // said in; time is there for an end that has to land on the clock.
    setSong(length, unit, loop, store = true) {
      length = +length
      if (!isFinite(length) || length < 0) length = 0

      const was = this.lengthUnit
      this.lengthUnit = unit == 'time' ? 'time' : 'bars'
      this.length = this.timedLength
        ? Math.min(MAX_SECONDS, length)
        : Math.min(MAX_BARS, Math.round(length))
      this.loop = !!loop

      // The region is in the unit the transport counts in, so a change of unit
      // leaves it meaning something else entirely.  Dropping it is the only
      // honest answer -- converting would need a tempo held fixed for the
      // length of the arrangement, which is not a thing that can be assumed.
      if (was != this.lengthUnit) this.loopStart = this.loopEnd = 0

      this.clampToSong()
      this.sendSong()
      if (!store) return

      this.modified = true
      this.storeProject()
    },


    // The looped region, in the same unit.  Marking one does not turn looping
    // on -- the toolbar's toggle does -- and an empty region loops the whole
    // song, which is what looping meant before there were regions.
    setLoop(start, end, on = this.loop, store = true) {
      this.loopStart = Math.max(0, +start || 0)
      this.loopEnd   = Math.max(this.loopStart, +end || 0)
      this.loop      = !!on

      this.clampToSong()
      this.sendSong()
      if (!store) return

      this.modified = true
      this.storeProject()
    },


    // Keep the head and the looped region inside the song.  Shortening one
    // otherwise leaves the transport past its end, where pressing play is an
    // immediate stop, and a region out there can never be reached.
    clampToSong() {
      const len = this.songLength
      if (!len) return

      if (len <= this.pos) this.pos = 0
      this.loopEnd   = Math.min(this.loopEnd, len)
      this.loopStart = Math.min(this.loopStart, this.loopEnd)
    },


    // Everything the transport needs to know about the song's shape.  Sent as
    // one message, so a length and a region can never be a block out of step.
    sendSong() {
      this.engine?.setSong({length: this.songLength, timed: this.timedLength,
        timeSig: this.timeSig,
        loop: this.loop, loopStart: this.loopStart, loopEnd: this.loopEnd})
    },


    // Move the transport.  The engine is torn down on a stop, so the position
    // lives here and is re-sent on the next start -- which is also what makes
    // scrubbing while stopped work.
    seek(pos) {
      this.pos = Math.max(0, +pos || 0)
      this._seekUntil = performance.now() + SEEK_HOLD
      if (this.active) this.engine?.seek(this.pos)
    },


    getProject() {
      return {
        project:     this.project,
        version:     '1.0',
        author:      this.settings.author,
        bpm:         this.bpm,
        timeSig:     this.timeSig,
        headroom:    this.headroom,
        softClip:    this.softClip,
        length:      this.length,
        lengthUnit:  this.lengthUnit,
        loop:        this.loop,
        loopStart:   this.loopStart,
        loopEnd:     this.loopEnd,
        components:  this.graph.components,
        connections: this.graph.connections,
        history:     this._graph.history,
      }
    },


    async newProject() {
      if (!await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return

      this.project = 'unnamed'
      this.modified = false
      this.loadProject({components: {}, connections: [],
        length: DEFAULT_BARS, lengthUnit: 'bars'})
      this.message('New project created')
    },


    async openProject() {
      if (!await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return

      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = '.skwerl'

      // The file itself, not its text: a project carrying media is a zip, and
      // reading that as text is what would corrupt it (see projectFile.js)
      input.onchange = async e => {
        const file = e.target.files[0]
        if (!file) return

        try {
          const {project, parts} = await unpackProject(file)

          // Before the load: the components resolve their media as they come
          // up, and a recording that is not in the store yet is one they find
          // missing (see projectParts.js)
          if (parts.size) await installParts(parts)

          this.project  = removeExt(file.name)
          this.loadProject(project)
          this.modified = false
          this.message(`Opened ${file.name}`)

        } catch (err) {
          this.message(`Error loading project: ${err.message}`)
        }
      }

      input.click()
    },


    // Autosave.  Debounced because the store is async and a drag fires a
    // command per step, so an immediate write would queue behind itself.
    storeProject() {
      clearTimeout(this._storeTimer)
      this._storeTimer = setTimeout(() => this.writeProject(), AUTOSAVE)
    },


    async writeProject() {
      clearTimeout(this._storeTimer)

      const data = {
        name:     this.project,
        project:  this.getProject(),
        modified: this.modified,
        // Where the breadcrumb is, so a reload comes back to it.  A library
        // edit isn't a location in the project, so it stores none.
        stack:    this.libEdit ? [] : this.compoundStack.map(s => s.id),
      }

      try {await user.put('project', SESSION, serializeJSON(data))}
      catch (e) {console.log(`Autosave failed: ${e.message}`)}
    },


    // Closing the tab would drop a pending autosave, and hiding is the last
    // event a browser reliably delivers
    onHide() {if (document.hidden) this.writeProject()},


    async restoreProject() {
      let data

      try {data = JSON.parse(await user.load('project', SESSION))}
      catch (e) {return}   // nothing stored yet

      this.project   = data.name
      this.modified  = data.modified
      this.restoring = true
      this._restoreStack = data.stack   // re-opened once the load lands
      this.loadProject(data.project)
    },


    downloadFile(filename, data, type = 'application/json') {
      const blob = new File([data], filename, {type})
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    },


    // A project holding media of its own goes out as the container; one that
    // does not stays the text it has always been (see projectFile.js)
    async saveProject() {
      try {
        const data = this.getProject()
        const out  = await packProject(serializeJSON(data, 2),
          await collectParts(data))

        this.downloadFile(this.project + '.skwerl', out,
          typeof out == 'string' ? 'application/json' : 'application/zip')

        this.modified = false
        this.storeProject() // Save modified state

        this.message('Project saved')

      } catch (e) {
        this.message(`Could not save: ${e.message}`)
      }
    },


    loadProject(project) {
      console.log(`Loading project ${this.project}`)

      // Back to the top first.  An open compound's breadcrumb points into the
      // project being replaced, and its own id would swallow the load's echoes
      // (see toSub), leaving the pane on a subgraph that no longer exists.  A
      // reload re-opens the stored path itself, once the load has landed.
      this.jumpCompound(0, false)

      if (project.history) this._graph.history = project.history
      else this._graph.history = {}
      this.undoState = this._graph.undoState

      this.setBPM(project.bpm ?? DEFAULT_BPM, false)
      this.timeSig = project.timeSig ?? '4/4'
      this.setOutput(project.headroom ?? DEFAULT_HEADROOM,
        project.softClip ?? DEFAULT_SOFT_CLIP, false)
      this.setSong(project.length ?? 0, project.lengthUnit ?? 'bars',
        project.loop ?? false, false)
      this.setLoop(project.loopStart ?? 0, project.loopEnd ?? 0,
        project.loop ?? false, false)
      // A standing start, whatever the transport was doing: through seek, so
      // the reports still in flight don't drag the marker back, and the engine
      // rewinds too when it is playing or paused (see seek/active).
      this.seek(0)

      // Whatever wrote this may be older than what reads it (see
      // engine/upgrade.js).  Here and nowhere else: the song set above is the
      // only thing that can say how long a lane drawn without a length of its
      // own was, and after the load every lane has one.
      upgradeProject(project, this.songBars)

      this.command('load', project)
    },


    updateSettings(settings) {
      this.settings = settings
      this.engine.setDevices(settings)
    },


    restoreSettings() {
      const data = localStorage.getItem('settings')
      if (!data) return
      const settings = JSON.parse(data)

      // 'Default' was never a device id, it was the placeholder this file used
      // to ship with.  getUserMedia and setSinkId both want a real one or none
      // at all, and asking for that string now fails rather than falling back.
      for (const key of ['input', 'output'])
        if (settings.audio?.[key] == 'Default') settings.audio[key] = ''

      this.updateSettings(settings)
    },


    storeSettings() {
      localStorage.setItem('settings', serializeJSON(this.settings))
    },


    async openSettings() {
      const config   = {
        audio: this.engine.audioHandler.devices,
        midi:  this.engine.midiHandler.devices,
      }
      const dialog   = this.$refs.settingsDialog
      const settings = await dialog.open(this.settings, config)

      if (settings) {
        this.updateSettings(settings)
        this.storeSettings(settings)
        this.message('Settings updated')
      }
    },


    // Render the song, or a marked region of it, to a clip -- faster than real
    // time.  The engine that plays keeps playing: the render runs the same code
    // in a worker of its own (see renderSong.js), so it neither waits for the
    // transport nor disturbs it.
    //
    // Nothing stays modal while it runs.  The dialog asks what to render and
    // gets out of the way; the toolbar carries it from there, so the project is
    // still there to work on -- the worker was handed its own copy of it.
    async renderSong() {
      const r = this.render
      if (r.on) return this.message('Already rendering')

      // Nothing to render until the song has an end, so show where that is set
      // rather than leaving the menu greyed out with no way to find out why
      if (!this.length) {
        panel.setTab('project')
        return this.message('Set a song length to render')
      }

      const rate = this.engine.ctx.sampleRate
      const opts = await this.$refs.renderDialog.open(rate)
      if (!opts) return

      const span = opts.end - opts.start
      Object.assign(r, {on: true, fraction: 0, stop: false,
        label: this.timedLength ? `Rendering ${span.toFixed(1)}s`
          : `Rendering ${Math.round(span / barBeats(this.timeSig))} bars`})

      try {
        await renderSong(this.getProject(), {...opts,
          timed: this.timedLength, timeSig: this.timeSig, rate,
          onProgress: f => r.fraction = f,
          stopped:    () => r.stop,
        })

        this.message('Rendered — see Recordings in the library')

      } catch (e) {
        if (e.name == 'AbortError') this.message('Render cancelled')
        else this.message(`Render failed: ${e.message}`)

      } finally {r.on = false}
    },


    // Polled by the render itself, which is the only thing that can stop it
    cancelRender() {this.render.stop = true},


    async openAbout() {await this.$refs.aboutDialog.open()},


    async exportSpace() {
      const res = await this.$refs.workspaceDialog.open('export')
      if (res) this.message(res.msg)
    },


    // The file comes first: what is in it is what the dialog offers to bring in
    importSpace() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = EXT

      input.onchange = async e => {
        const file = e.target.files[0]
        if (!file) return

        let space

        try {space = await readSpace(file)}
        catch (err) {
          return this.message(`Cannot read ${file.name}: ${err.message}`)
        }

        const res = await this.$refs.workspaceDialog.open('import', space)
        if (res) await this.afterImport(res)
      }

      input.click()
    },


    // Libraries and the media tree can be brought up to date in place; the
    // session cannot -- it was loaded at startup and is what the editor is
    // showing, so the only way into an imported one is a reload.
    async afterImport(res) {
      this.message(res.msg)
      if (!res.count) return

      await libraries.restore()
      this.refreshLibs()

      if (!res.session) return

      const choice = await this.$refs.confirmDialog.open({
        title:   'Imported session',
        message: 'Reload to open the imported session? ' +
          'Unsaved changes to the current project will be lost.',
        buttons: [{name: 'reload', label: 'Reload', accept: true},
          {name: 'keep', label: 'Keep working'}],
      })

      if (choice == 'reload') location.reload()
    },


    // Ctrl-wheel, and the trackpad pinch that reports as one, is the browser's
    // page zoom.  Killed once here for the whole app.  Capture, so a component
    // that stops the event cannot leak it, and the components that zoom on
    // ctrl-wheel still see it on the way down.
    onWheel(e) {if (e.ctrlKey || e.metaKey) e.preventDefault()},


    // ...and the browser's menu, the same way: every right press in the app is
    // the app's own gesture (see Grid.onCanvasMenu, BaseCtrl.onCtrlMenu).
    // Capture, so this also covers what stops the event before the document
    // sees it (see Dialog) and what draws outside #app (see Popup) -- and
    // preventDefault only, never stopPropagation, so the app's menus still
    // open.  Text and Markdown keep theirs: there the content IS a document and
    // Copy is the point (see HelpPanel).
    onMenu(e) {
      if (!typing(e.target) && !e.target.closest?.('.markdown')) e.preventDefault()
    },


    onKeyDown(e) {
      if (modalOpen()) return          // a modal owns the keyboard while it is up

      // Before the typing test: F1 is not a key anything types, and what it
      // opens onto is whatever the pointer is over -- which is as likely to be
      // the field being typed in as anything else
      if (e.key == 'F1') {
        e.preventDefault()
        return help.toggle()
      }

      const tag = e.target.tagName
      if (typing(e.target)) return

      // Space is the transport, from anywhere -- except a control that answers
      // space itself.  A focused button or select would otherwise lose its
      // keyboard, and preventDefault is what stops the page scrolling instead.
      if (e.key == ' ' && !/^(BUTTON|SELECT|OPTION)$/.test(tag)) {
        e.preventDefault()
        return this.playPause()
      }

      if (e.key == 'Escape') {
        // A drag in progress owns Escape -- backing it out beats leaving the
        // compound with a half-finished edit on screen.  This pane mounts after
        // App, so its own handler cannot be relied on to run first.
        if (this.$refs.pane?.abortAction()) return e.preventDefault()

        // Escape does NOT close an open component view: a panel is not the
        // dialog it replaced, and the editor in it wants the key for its own
        // selection.  It is closed by its X (see BottomPanel).
        if (!this.compoundStack.length) return

        e.preventDefault()
        if (this.libEdit && this.compoundStack.length == 1)
          return this.askLibEdit()
        return this.exitCompound()
      }

      if (e.ctrlKey || e.metaKey) {
        let match = true

        switch (e.key) {
        case 'a': this.$refs.pane?.selectAll();      break
        case 'g': this.$refs.pane?.groupSelection(); break
        case 'z': this.undo();        break
        case 'y': this.redo();        break
        case 's': this.saveProject(); break
        case 'n': this.newProject();  break
        case 'o': this.openProject(); break
        case '0': this.snap();        break
        default: match = false
        }

        if (match) e.preventDefault()
      }
    },


    // The single funnel to the engine: library references are expanded here,
    // so the worker and the rest of the app only ever see full configs.  One
    // that cannot be expanded still goes through -- the component keeps its
    // place and its reference, and says what it is missing (see expandRefs).
    // ...and the one moment the whole tree exists on this side, which is what a
    // media reference buried inside a linked compound needs: the expansion is
    // already being paid for here and thrown away, so what it holds is harvested
    // before it goes (see MediaResolve.harvestMedia).
    command(cmd, data) {
      data = deepRaw(data)
      const configs = cmd == 'add-comp' ? [[data.id, data.config]]
        : cmd == 'load' ? Object.entries(data.components || {}) : []

      if (cmd == 'load' || cmd == 'reset') {dropMedia(); dropGraph()}
      else if (cmd == 'del-comp') {dropMedia(data); dropGraph(data)}

      const missing = []
      for (const [id, config] of configs) {
        if (!expandRefs(config)) missing.push(...missingRefs(config))
        harvestMedia(id, config)
        harvestGraph(id, config)
      }

      if (missing.length)
        this.message(`Missing library component${missing.length > 1 ? 's' : ''}` +
          `: ${[...new Set(missing)].join(', ')}`)

      // Where each component sits and how big it is does not cross (see
      // faces.schemaOnly): the audio thread neither draws nor measures, and a
      // box that went only to come back is what had layout tangled up in the
      // schema.  It is kept HERE, against the id the echo will arrive under,
      // and put back as it lands (see onEngineCommand, engine/layout.js).
      for (const [id, config] of configs) this._boxes.set(id, layoutTree(config))

      this.engine.sendCommand(cmd, data)
    },


    message(message) {
      this.statusMessage = message

      setTimeout(() => {
        if (this.statusMessage === message) this.statusMessage = 'Ready'
      }, 3000)
    },


    snap() {this.$refs.pane?.snap()},


    // A class face keeps its own history, but it does NOT take these: the graph
    // stays live behind the editor, so undo here has to go on meaning the
    // graph.  The face's own is reached from inside the editor, which takes the
    // keyboard while it is being worked in (see FaceEditor.onKeys).
    undo() {
      if (this._subGraph) this._subGraph.undo(this.subCommand)
      else this._graph.undo(this.command)
    },


    redo() {
      if (this._subGraph) this._subGraph.redo(this.subCommand)
      else this._graph.redo(this.command)
    },


    clearHistory() {
      this._graph.clearHistory()
      this.undoState = this._graph.undoState
      this.storeProject()
    },


    action(action) {
      switch (action) {
      case 'play-pause':    return this.playPause()
      case 'stop-audio':    return this.stopAudio()
      case 'new-project':   return this.newProject()
      case 'open-project':  return this.openProject()
      case 'save-project':  return this.saveProject()
      case 'save-project-lib': return this.saveProjectToLibrary()
      case 'open-settings': return this.openSettings()
      case 'render-song':   return this.renderSong()
      case 'cancel-render': return this.cancelRender()
      case 'open-about':    return this.openAbout()
      case 'toggle-profile': return this.toggleProfile()
      case 'export-space':  return this.exportSpace()
      case 'import-space':  return this.importSpace()
      case 'undo':          return this.undo()
      case 'redo':          return this.redo()
      case 'clear-history': return this.clearHistory()
      case 'snap':          return this.snap()
      default: throw `Unknown action ${action}`
      }
    }
  }
}
</script>

<template lang="pug">
.app
  MenuBar(@action="action", @msg="message")

  GraphPane(ref="pane", :key="activePath()", :graph="activeGraph",
    :path="activePath()", :compound="activeCompound",
    :components="componentTypes", :classFace="classFace",
    @cmd="onGridCommand", @open-compound="openCompound",
    @import="importCompound",
    @save-lib="saveToLibrary", @save-media="saveComponentMedia",
    @media-drop="onMediaDrop", @toggle-ui-edit="toggleUIEdit",
    @edit-face="editFace",
    @edit="editActiveCompound", @rename-port="renamePort", @msg="message")

  StatusBar(:message="statusMessage")
    Breadcrumb(:stack="compoundStack", :libEdit="libEdit", @jump="jumpCompound")
  SettingsDialog(ref="settingsDialog")
  AboutDialog(ref="aboutDialog")
  SaveLibDialog(ref="saveLibDialog")
  SaveMediaDialog(ref="saveMediaDialog")
  ConfirmDialog(ref="confirmDialog")
  PromptDialog(ref="promptDialog")
  RenderDialog(ref="renderDialog")
  WorkspaceDialog(ref="workspaceDialog")
</template>

<style lang="stylus">
@import('base.styl')

.app
  width 100%
  height 100%
  display flex
  flex-direction column
  background #1a1a1a
  color #e0e0e0
  touch-action none

</style>
