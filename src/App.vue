<script>
import MenuBar          from './components/MenuBar.vue'
import Breadcrumb       from './components/Breadcrumb.vue'
import GraphPane        from './components/GraphPane.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import AboutDialog      from './components/AboutDialog.vue'
import StorageDialog    from './components/StorageDialog.vue'
import RecoverDialog    from './components/RecoverDialog.vue'
import panel            from './components/panelState.js'
import help, {installHover} from './help/panel.js'
import CompGraphHistory from './engine/CompGraphHistory.js'
import History, {dataTag} from './engine/History.js'
import AudioEngine      from './engine/AudioEngine.js'
import CtrlMap          from './engine/CtrlMap.js'
import SaveLibDialog    from './components/SaveLibDialog.vue'
import MediaGallery     from './components/MediaGallery.vue'
import ConfirmDialog    from './components/ConfirmDialog.vue'
import {modalOpen}      from './components/Dialog.vue'
import {typing}         from './ui/keys.js'
import PromptDialog     from './components/PromptDialog.vue'
import RenderDialog     from './components/RenderDialog.vue'
import WorkspaceDialog  from './components/WorkspaceDialog.vue'
import VersionsDialog   from './components/VersionsDialog.vue'
import {readSpace, EXT} from './engine/Workspace.js'
import AutoRecorder     from './engine/AutoRecorder.js'
import recordings       from './engine/RecordingStore.js'
import {forgetStale}    from './engine/SampleCache.js'
import {migrate}        from './engine/migrateLibrary.js'
import {migrateDocs, migrateProjects} from './engine/migrateRefs.js'
import {account, signIn, signOut, lastAccount, remember, libraryName}
  from './engine/account.js'
import {claim, current, taken} from './engine/scratch.js'
import {Sync}           from './engine/sync.js'
import {SHARE, linkOf, publish, openShare} from './engine/share.js'
import renderSong, {renderName} from './engine/renderSong.js'
import libraries        from './engine/Libraries.js'
import * as carried      from './engine/Carried.js'
import {writeTables}    from './engine/blobTable.js'
import registry, {parse, format, baseName, KINDS, versionURI, idRef}
  from './engine/MediaRegistry.js'
import {DROP_COMP, mediaData, mediaValues} from './engine/mediaDrop.js'
import {SAVABLE, saveMediaTo, saveProject, download}
  from './engine/mediaSave.js'
import {packProject, unpackProject}      from './engine/projectFile.js'
import {collectParts, installParts, partsToTakes}
  from './engine/projectParts.js'
import {blobsOf, installBlobs, installAssets} from './engine/mediaCarry.js'
import {carryIn}        from './engine/carry.js'
import {readTableDoc}                    from './engine/wavetableFile.js'
import resolveMedia, {harvestMedia, dropMedia, settleMedia, forgetHeld,
  forgetUri}
  from './engine/MediaResolve.js'
import {watchGraph, harvestGraph, dropGraph} from './ui/portDests.js'
import {expandRefs, refConfig, upgradeCommands, linkCommands, relinkCommands}
  from './engine/Libraries.js'
import {faceStrip}    from './engine/CompoundMap.js'
import {layoutOf, layoutFor, moveTo, sizeTo, layoutTree, applyLayout}
  from './engine/layout.js'
import {MIN_BPM, MAX_BPM, MAX_BARS, MAX_SECONDS}
  from './engine/MusicalTime.js'
import {DEFAULT_HEADROOM, DEFAULT_SOFT_CLIP, MIN_HEADROOM}
  from './engine/outputStage.js'
import {barBeats, LANE_BARS} from './engine/transport.js'
import {upgradeProject, upgradeSteps} from './engine/upgrade.js'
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


// What every save writes.  A `src` is a media uri, and one by path to the
// user's own goes out as its id (see mediaRefs, MediaRegistry.idRef).
const serializeJSON = (data, indent) => {
  return JSON.stringify(data, (key, value) => {
    if (key.startsWith('_')) return undefined
    if (key == 'src') return idRef(value)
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


// The autosaved session of before there was scratch, moved into one once
const SESSION  = '.session'

const AUTOSAVE = 500   // ms: twice a second at most, and on hiding the tab


// Scratch root a library component is edited under.  It lives in its own graph
// so it never reaches the project, but it still goes through the engine, so its
// controls get the message indexes they need.
//
// Not `_`-anything: a leading underscore marks a cache key, and every
// serializer here drops those -- which, for a move, whose data is KEYED by id,
// dropped the whole move from a saved history (Joseph, 2026-09-27).
const LIB_ID = '~lib'


export default {
  name: 'App',

  components: {
    MenuBar,
    Breadcrumb,
    GraphPane,
    StatusBar,
    SettingsDialog,
    StorageDialog,
    RecoverDialog,
    AboutDialog,
    SaveLibDialog,
    MediaGallery,
    ConfirmDialog,
    PromptDialog,
    RenderDialog,
    WorkspaceDialog,
    VersionsDialog,
  },


  data() {
    return {
      engine:    null,
      project:   'unname',
      // The library slot Save writes to, or null for a project that has never
      // been saved -- which is the only time Save asks anything (see
      // saveProjectNow, docs/Media_Library.md)
      projectURI: null,
      // What the media browser is doing while it is up, or null.  The app owns
      // one for the things that belong to no editor: the project, and a
      // component's data from the grid's own menu.
      browse:    null,
      // Transport: 'stopped' | 'playing' | 'paused'.  Stopped is a standing
      // start -- pausing keeps everything the graph has built up.
      state:     'stopped',
      recSec:    0,          // automatic recording's elapsed time, for the bar
      recording: false,      // ...and whether it is actually running
      modified:  false,
      histRev:   0,          // bumped on each change to a history (see docHistory)
      keyScope:  null,       // the scope of the editor last pressed in, or none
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
      // Who is signed in to the server, and with what one can sign in
      account:   {user: null, providers: []},

      statusMessage:  'Ready',
      libComps:       [],   // palette entries from the loaded libraries
      libList:        [],   // [{name, builtin}] of the loaded libraries
      share:          null, // {code, by}: the link the project is from
      graph:          {components: {}, connections: []},
      libGraph:       {components: {}, connections: []},   // library-edit scratch
      libEdit:        null, // {lib, name} while editing a library entry
      classFace:      null, // {type, config} while laying out a CLASS's face
      compoundStack:  [],   // open compound editors: [{id, name, visit}], deepest
                            // last; `visit` is its visit in the history
      uiEdit:         false,   // subgraph UI-edit mode: drag elements onto a face
      stats:          {},
      voiceStats:     null,  // per-component width and memory, by leaf path
      profiling:      false, // measuring per-component CPU; costs a worker
      cpu:            {},    // component path -> packed load level, while it is
      cpuLoad:        null,  // ...and the same measurement unrounded, by path

      // Wires the plan reads a block late without having been asked to, as
      // [{srcId, dstId, port}] with both ends named by PATH.  A loop has to be
      // cut somewhere, and this is where the cut landed by itself -- what a
      // Block Delay makes deliberate (see audio/BlockDelay.js,
      // BufferEngine.implicitBreaks).
      graphBreaks:    [],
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
    // The compound being edited IS the library entry: one level deep with a
    // library edit open.  What is dirty there is the ENTRY against the
    // library, so its own history answers and this one stands aside.
    onLibRoot() {return !!this.libEdit && this.compoundStack.length == 1},


    // Edits made in the open compound since it was entered, and not undone
    compoundDirty() {
      const frame = this.compoundStack[this.compoundStack.length - 1]
      if (!frame || this.onLibRoot) return false

      this.histRev
      return this.historyOf(frame.visit).dirty(frame.visit.id)
    },


    // What the menu bar's Undo and Redo would do: the editor last pressed in,
    // or the grid (see ui/editorKeys.claimKeys).  `any` is whether there is a
    // history at all, which is what Wipe asks.
    undoState() {
      this.histRev
      const h = this.docHistory(), scope = this.keyScope ?? this.gridScope()
      return {canUndo: h.canUndo(scope), canRedo: h.canRedo(scope),
        undoDesc: h.undoDesc(scope), redoDesc: h.redoDesc(scope),
        any: !!h.entries.length}
    },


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
    // is read against (see ui/kinds/curve/CurveFace.vue)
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
    // own (see audio/Lanes.js).
    timeSig() {
      if (this.length && !this.timedLength)
        this.setSong(this.length, this.lengthUnit, this.loop)
      else this.sendSong()
    },
  },


  // Before the first render: the menu bar reads the history (see undoState)
  created() {
    // One history per document: the project's, and a library entry's while
    // it is being edited (see engine/History.js).  Each mirror records into
    // its own, and a step goes out through `command` like anything else.
    this._hist    = new History(this.command)
    this._libHist = new History(this.command)
    this._hist.onChange = this._libHist.onChange = () => this.histRev++

    // The entry's steps done when it was opened or last saved: what "unsaved"
    // is measured against, now that an entry reopens with its history (see
    // libDirty)
    this._libSaved = new Set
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
    document.addEventListener('keydown', this.onSelectAll, true)
  },


  beforeUnmount() {
    registry.confirm = null
    this._offMedia?.()
    document.removeEventListener('keydown', this.onKeyDown)
    document.removeEventListener('visibilitychange', this.onHide)
    window.removeEventListener('wheel', this.onWheel, {capture: true})
    document.removeEventListener('contextmenu', this.onMenu, true)
    document.removeEventListener('keydown', this.onSelectAll, true)
    clearInterval(this._recInt)

    // What the minute has not written yet (see storeProject).  In dev this is
    // every reload of this module, which would otherwise come back to a
    // session up to a minute old.
    if (this._storeTimer) this.writeProject()

    // Hand the audio hardware back.  In dev this runs on every edit, and an
    // engine left running would take its context and worklet with it.
    //
    // The recorder goes first and the engine waits for it: stopping the take
    // means an IndexedDB round trip, and the take is drained from the engine's
    // ring and told to stop through its port.  Nothing can be awaited here, so
    // the close is chained instead.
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
      this._graph.sink = this._hist
      this._graph.addListener(this.onGraphCommand)
      this._libGraph = new CompGraphHistory(this.libGraph)
      this._libGraph.sink = this._libHist
      this._libGraph.addListener(this.onLibCommand)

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
      // The worker rebuilt its graph, so everything the UI had fetched for it
      // went with it.  Forget what it was believed to hold and send it again --
      // nothing did, so a rebuild left a Lanes playing silence until the page
      // was reloaded (see engine/MediaResolve.forgetHeld).
      this.engine.onRebuilt = () => {
        forgetHeld()
        this.resolveMedia()
      }
      // ...and a file written over is news to everything playing it: a shared
      // wavetable saved is heard on every oscillator it is on
      this._offMedia = registry.onChange((source, kind, path) => {
        if (kind && forgetUri(format(source, kind, path))) this.resolveMedia()

        // ...and a document the project carries edited is the project's
        // change (see Carried.js)
        if (source == 'doc' && !this.libEdit) {
          this.modified = true
          this.storeProject()
        }
      })
      // Per component CPU, while the toolbar toggle is on
      this.engine.onBreaks  = rows => this.onBreaks(rows)
      this.engine.onCPUIds  = ids => this._cpuIds = ids
      this.engine.onCPU     = values => this.onCPU(values)
      this._cpuIds = []
      this._seekUntil = 0
      this.blockUS = _BLOCK_ / this.engine.ctx.sampleRate * 1e6

      // Records whenever the engine runs.  Anything a crash left half-written
      // is closed out first, so its clip still shows up in the dialog.
      this._autoRec = new AutoRecorder(this.engine)
      this._autoRec.onMessage = this.message
      this._autoRec.watchMIDI(this.engine.midiHandler)

      // The library of the account last signed in, or this browser's own:
      // what it was moved into the store it is now, before anything reads it
      // (see migrateLibrary) -- and open, so the uris naming its items by id
      // read back (see MediaRegistry.parse)
      registry.store('user').use(libraryName(lastAccount()))
      await this.migrateLibrary()
      await registry.ready()
      await this.migrateRefs(migrateDocs)

      // ...and another library, if the server says the account is another
      account().then(a => {
        this.account = a
        const uid = a.user?.uid != null ? String(a.user.uid) : null
        if (a.known && uid != lastAccount()) {
          remember(uid)
          location.reload()
        }

        // ...and kept with the account's, signed in
        else if (uid) {
          this._sync = new Sync(registry.store('user'), this.message)
          this._sync.start()
        }
      })

      // ...and a take kept the old way, hidden, brought out into `takes/`
      const takes = await partsToTakes().catch(e => console.log('Takes', e))
      if (takes) this.message(`Moved ${takes} recorded takes into takes/`)
      recordings.recover().catch(e => console.log('Recording recovery', e))
      forgetStale().catch(e => console.log('Sample cache', e))

      // Libraries must be in place before a project's refs can be expanded
      await this.loadLibraries()
      this.restoreSettings()
      await this.migrateRefs(migrateProjects)

      // A link opens what it shows; the scratch waits for it to be left
      const code = SHARE.exec(location.pathname)?.[1]
      if (!code || !await this.openLink(code)) await this.restoreProject()

      // Bytes nothing lists any more, and scratch nobody came back to
      registry.store('user').sweep().catch(e => console.log('Sweep', e))
    },


    // Shown where a render reports, with nothing to cancel: half a library
    // moved is not something to stop at
    // What a link shows, as unsaved work: played and edited, and kept by
    // saving it -- a remix, the remixer's own copy (see engine/share.js).
    // False if it would not open.
    async openLink(code) {
      try {
        const {project, name, by} = await openShare(code)
        this.project    = name
        this.projectURI = null
        await this.loadProject(project)
        this.share      = {code, by}
        registry.store('user').sharing = code
        this.modified   = false
        this._loaded    = true
        this.message(`Opened “${name}”, shared by ${by}`)
        return true

      } catch (e) {
        history.replaceState(null, '', import.meta.env.BASE_URL)
        await this.alert({title: 'Shared project',
          message: `Could not open the link: ${e.message}`})
        return false
      }
    },


    // A project of the user's own published by link: as it was last saved,
    // its blobs synced first, since the share lists only what the account
    // holds (see docs/Storage.md, Sharing)
    async shareProject(uri) {
      const name = projectName(parse(uri).path)
      const fail = message => this.alert({title: 'Not published',
        message: `Could not share “${name}”: ${message}`})

      if (!this._sync) return fail('sign in to share')
      if (uri == this.projectURI && !await this.askSaveProject()) return

      try {
        this.message(`Publishing “${name}”…`)
        await this._sync.run()
        const code = await publish(name, await registry.text(uri))
        this.message(`Published “${name}”`)

        if (await this.$refs.confirmDialog.open({title: 'Published',
          message: `Anyone with the link can open “${name}”: ${linkOf(code)}`,
          buttons: [{name: 'copy', label: 'Copy Link', accept: true},
            {name: '', label: 'Close'}]}) != 'copy') return

        await navigator.clipboard.writeText(linkOf(code))
        this.message('Link copied')

      } catch (e) {fail(e.message)}
    },


    // ...and every reference in it, once (see migrateRefs)
    async migrateRefs(pass) {
      try {
        const n = await pass()
        if (n) this.message(`References converted in ${n} documents`)
      } catch (e) {this.message(`Converting references failed: ${e.message}`)}
    },


    async migrateLibrary() {
      const r = this.render

      try {
        const n = await migrate(f => Object.assign(r, {on: true, stop: null,
          fraction: f, label: 'Moving the library'}))
        if (n) this.message(`Library moved to the new store: ${n} items`)

      } catch (e) {this.message(`Moving the library failed: ${e.message}`)}
      finally {Object.assign(r, {on: false, stop: false})}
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
    // Copies brought up to their library entries as they are now: the ones
    // picked, or every one of the graph showing -- its own, and nothing inside
    // them (see Libraries.upgradeCommands).  One step.
    upgradeComponents(ids = Object.keys(this.activeGraph.components)) {
      const cmds = upgradeCommands(this.activeGraph, ids)
      for (const [cmd, data] of cmds) this.onGridCommand(cmd, data)

      const n = cmds.filter(c => c[0] == 'add-comp').length
      this.message(n ? `Upgraded ${n} component${n == 1 ? '' : 's'}`
        : 'Nothing to upgrade')
    },


    onAdded(id) {
      if (this._openAfter != id) return
      this._openAfter = null

      // A library entry's saved history, once the delete of the one before it
      // has come home and cleared the stack (see onLibCommand)
      if (id == LIB_ID) {
        if (this.ownsLib(this._libUndo))
          this._libHist.load(upgradeSteps(this._libUndo))
        this._libUndo  = null
        this._libSaved = this.libDone()
      }

      this.openCompound(id)
    },


    // Whether a saved history is the entry's alone: every step in it addresses
    // the entry.  One naming anything else -- or nothing, which is what a move
    // saved under the old root came back as -- would land on the project
    // instead (see rootHistory).
    ownsLib(undo) {
      const mine = id => id == LIB_ID || id?.startsWith(LIB_ID + '/')

      return !!undo?.entries?.length && undo.entries.every(e =>
        [...e.undo ?? [], ...e.redo ?? []].every(([cmd, data]) => {
          const ids = this.cmdIds(cmd, data)
          return !ids || !!ids.length && ids.every(mine)
        }))
    },


    // The entry's steps that are done, and whether they differ from the ones
    // it was opened with: a step undone and redone is where it was, a step
    // undone past it is not
    libDone() {return new Set(this._libHist.entries.filter(e => e.done))},

    libDirty() {
      if (this.libEdit?.stamp) return true   // a version: not what is saved
      const now = this.libDone(), was = this._libSaved
      return now.size != was.size || [...now].some(e => !was.has(e))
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
    // `stamp` for one of its earlier saves (see entryHistory): unsaved work on
    // the entry from the start, and with no history -- the entry's own is of
    // what it is now, and undoing it here would walk the version into that.
    //
    // Taken from a snapshot, because the dialogs below are awaited before it is
    // used and the tree hands over the live entry.
    async editLibComponent(comp, stamp) {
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
      if (this.libEdit?.lib == ref.lib && this.libEdit.name == ref.name &&
        !stamp && !this.libEdit.stamp) return this.jumpCompound(0)

      // Another entry is switched away from, not refused: this is the way in
      // from a linked compound INSIDE the one being edited, so refusing it left
      // a status line and no way to see what it meant.  An unsaved entry asks
      // save/discard/cancel first, and Cancel leaves the editor where it was.
      if (!await this.leaveLibEdit()) return
      if (!await this.enterEditor()) return

      delete config.ref
      moveTo(config, 0, 0)

      // What it was last saved with, taken up once it has arrived (see onAdded)
      this._libUndo = stamp ? null : await libraries.undoOf(ref.lib, ref.name)

      this.jumpCompound(0)   // leave any open compound first
      this.libEdit = {...ref, stamp}
      this._openAfter = LIB_ID

      // Not a step: the entry arriving is where its history starts, or picks
      // up again
      this._libHist.clear()
      this.command('begin-transient')
      this.command('add-comp', {id: LIB_ID, config})
      this.command('end-transient')
    },


    // False if the entry did not reach storage: the editor stays open on the
    // work rather than closing over a save that did not happen.
    async saveLibEdit() {
      const {lib, name} = this.libEdit

      // Its history goes with it -- beside the entry, not in it (see
      // Libraries.putEntry) -- serialized as the session slot's is
      const wrote = await libraries.publish(lib, name,
        this.libGraph.components[LIB_ID], serializeJSON(this._libHist))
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


    // An entry edited from this project upgrades its copies here, as one step
    // -- the copy is the project's, so undoing it puts back what it had.  No
    // other project changes (see docs/Storage.md, Copies and Upgrade).
    // Returns how many instances moved.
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


    // The entry's history goes with it once the delete is home (see
    // onLibCommand)
    closeLibEdit() {
      this.jumpCompound(0)
      this.libEdit = null
      this.command('del-comp', LIB_ID)
    },


    // Leaving a library edit with unsaved work needs a decision.  False means
    // the user cancelled, so a caller can abort what it was leaving for.
    async askLibEdit() {
      const {name} = this.libEdit
      if (!this.libDirty()) {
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
        this.resolveMedia()
        this._loaded = true   // what autosave waits for (see writeProject)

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
        this.resolveMedia()

        if (!this._graph._inLoad && !this._graph._transient) {
          this.modified = true
          this.storeProject()
        }
        break
      }
    },


    // ...and the library entry's, whose history goes with it once its delete is
    // home.  Cleared on the way out, the delete's own echo would be the first
    // step of whatever entry is opened next.
    onLibCommand(cmd, data) {
      if (cmd == 'del-comp' && data == LIB_ID) this._libHist.clear()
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

      if (cmd == 'end-visit') return this.historyOf(data).leave(data.id)
      // A group kept is a change to the project even where nothing but local
      // previews made it -- nothing else will have said so (see storeProject)
      if (cmd == 'end-hold') {
        if (data.commit && !data.lib) {
          this.modified = true
          this.storeProject()
        }
        return this.historyOf(data).release(data.id, data.commit, data.desc)
      }

      // Wherever the editor is standing: a compound's leaves are addressed by
      // their full path and nested in its config, and the one mirror holds
      // them there (see CompGraphHistory._graphOf)
      this.rootHistory(cmd, data).command(cmd, data)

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
    // CompGraphHistory._resolveComp).  The grid inside a compound draws the
    // very same config objects, so writing them once reaches both views.
    onPorts(rows) {
      for (const {id, port, _index, _modIndex} of rows ?? []) {
        const comp = this.rootHistory('set-value', {id})._resolveComp?.(id)
        const cfg  = comp?.inputs?.[port] ?? comp?.state?.[port]
        if (!cfg) continue

        cfg._index = _index
        if (_modIndex != undefined) cfg._modIndex = _modIndex
      }
    },


    // The history being edited now, the one every Ctrl-Z steps
    docHistory() {return this.libEdit ? this._libHist : this._hist},


    // Visits and provisional groups are handed out as `{id, lib}`: which
    // history they were opened in, since a library edit can open or close in
    // between, and the two histories number theirs apart
    historyOf(t) {return t?.lib ? this._libHist : this._hist},


    // A provisional group in the history being edited: a gesture's changes,
    // made one step or none by `releaseHold` (see History.hold).  Released by a
    // marker through the worker, so it lands behind the gesture's own echoes.
    holdIn(scope, desc, soft) {
      return {id: this.docHistory().hold(scope, desc, soft), lib: !!this.libEdit}
    },

    releaseHold(h, commit, desc) {
      if (h) this.command('end-hold', {...h, commit, desc})
    },


    // A visit ends behind whatever its editor sent on the way out: a marker
    // through the worker, as an edit is, so an edit still on its way lands
    // inside it (see onEngineCommand)
    enterVisit(scope, label) {
      return {id: this.docHistory().enter(scope, label), lib: !!this.libEdit}
    },

    leaveVisit(v) {if (v) this.command('end-visit', v)},


    // What the grid undoes where it stands: everything, or the inside of the
    // open compound -- its components and its own face, not where it sits
    gridScope() {
      const path = this.activePath()
      return path ? [path + '/', path + ':'] : ['']
    },


    // A panel editor's: the component's config, from `path` down (see
    // History.dataTag).  A compound's element names its published state.
    scopeOf(id, port, path = []) {
      const comp = this.rootHistory('edit', {id})._resolveComp(id)
      return [dataTag(id, comp?.type == 'compound' ? port : undefined, path)]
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


    // Main-grid structural commands: named by their path from the root when
    // inside a compound, else as they are.
    onGridCommand(cmd, data) {
      // A library entry placed is a copy of it from here on, and recorded so:
      // a redo puts back that copy, not the entry as it is by then
      if (cmd == 'add-comp' && data.config?.ref) {
        data = {...data, config: deepRaw(data.config)}
        expandRefs(data.config)
      }

      if (this.compoundStack.length) this.subCommand(cmd, data)
      else this.command(cmd, data)
    },


    onPaletteStart(comp) {this.$refs.pane?.setPendingComp(comp)},
    onPaletteEnd()       {this.$refs.pane?.paletteDragEnd()},


    // --- Media drops ---------------------------------------------------------
    // Dropped on empty grid, every library item builds the component that holds
    // it, stacked down from the cursor and undone as one step.  A project is
    // not a component -- it replaces what is loaded -- so it only means
    // anything dropped on its own.
    //
    // Mostly the drag gets here first: the grid reads the items as they come
    // over it and carries what they build, the way a palette drag is carried
    // (see Grid.carryMedia).  This is a drop that beat the reads, and a project.
    async onMediaDrop({uris, x, y}) {
      if (uris.length == 1 && parse(uris[0]).kind == 'project')
        return this.openProjectMedia(uris[0])

      const {built, errors} = await this.mediaComps(uris)
      for (const m of errors) this.message(m)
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


    // The component each library item builds, every one read before anything
    // is committed: the reads are async, and a block held open across them
    // would swallow whatever else happened.  What could not be built says why,
    // for the caller to tell -- a drag passing over the grid tells nobody.
    async mediaComps(uris) {
      const built = [], errors = []

      for (const uri of uris) {
        const kind = parse(uri).kind
        if (kind == 'project') {
          errors.push('Drop a project on its own to open it')
          continue
        }

        const type = DROP_COMP[kind]
        const tmpl = type && this.engine.components.find(c => c.type == type)
        if (!tmpl) {errors.push(`Nothing holds a ${kind}`); continue}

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
          errors.push(`Could not load: ${e.message}`)
        }
      }

      return {built, errors}
    },


    // Bring every growing component's strip count into line with what refers to
    // it.  The grid owns it, because the footprint and the room for it are the
    // grid's (see Grid.settle); this is the reach for everything that writes a
    // strip's data rather than wiring one -- a media drop onto a lane.
    // Fetch what the project references, and then put right whatever the files
    // themselves decide.  Both here, so the three callers cannot drift.
    resolveMedia() {
      resolveMedia(this.graph, this.engine)
        .then(() => this.settleMedia())
        .catch(e => console.log(`Media: ${e.message}`))
    },


    // A clip whose stored content length disagrees with the audio that arrived
    // for it, and anything else a class derives from the file it names (see
    // engine/MediaResolve.settleMedia).
    //
    // TRANSIENT: a fetch landing is not something the user did, so an undo
    // entry for it would be a step that appears from nowhere and undoes itself.
    settleMedia() {
      const ops = settleMedia(this.graph, {rate: this.engine?.ctx?.sampleRate,
        bpm: this.bpm, beats: barBeats(this.timeSig)})

      if (!ops.length) return

      this.command('begin-transient')
      for (const {id, patch} of ops)
        this.command('edit', {id, patch, desc: 'sample length'})
      this.command('end-transient')
    },


    settleStrips() {this.$refs.pane?.settle()},


    // ...and a strip explicitly added or deleted, which for a component that
    // creates them takes its ports and its wires with it (see stripEdit.js)
    insStrip(id, at, o) {return !!this.$refs.pane?.insStrip(id, at, o)},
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


    // A warning or an error, where it cannot be missed: the status bar is for
    // what went right, and a refusal said there was not seen (Joseph,
    // 2026-10-12)
    async alert({title, message}) {
      await this.$refs.confirmDialog.open({title, message,
        buttons: [{name: 'ok', label: 'OK', accept: true}]})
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


    // --- The media browser ---------------------------------------------------
    // One dialog for every open and every save in the app, opened here for the
    // things that belong to no editor: a component's data from the grid's own
    // menu, and the project (see docs/Media_Library.md).
    //
    // `browse` is what it is doing while it is up: {mode, place, name}.
    // Resolves with what the dialog answered -- the items picked, or the
    // destination chosen -- and null if it was dismissed.
    //
    // The ANSWER and not the outcome, deliberately: acting on it can open this
    // dialog again (opening a project with unsaved work in it asks to save, and
    // a project with no slot yet asks where).  Settling on the answer means the
    // first browser is finished with before the second one starts, rather than
    // two of them sharing one pending promise.
    openBrowser(opts) {
      this.browse = opts

      return new Promise(resolve => {this.browseDone = resolve})
    },


    onBrowsed(got = null) {
      this.browse = null
      this.browseDone?.(got)
      this.browseDone = null
    },


    // --- Saving to the library -----------------------------------------------
    // A component whose data is a library kind in its own right: a curve's
    // shape, a piano roll's patterns.  The same browser its own editor's Save
    // opens, so the grid menu and the toolbar are one dialog.
    async saveComponentMedia(id) {
      const comp = deepRaw(this.activeGraph.components[id])
      const kind = SAVABLE[comp?.type]?.kind
      if (!kind) return this.message(`Nothing to save from ${comp?.type}`)

      const dest = await this.openBrowser(
        {mode: 'save', place: kind, name: comp?.name ?? id})
      if (!dest) return

      try {
        const uri = await saveMediaTo(comp, dest)
        this.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.message(`Could not save: ${e.message}`)
      }
    },


    // --- The project ---------------------------------------------------------
    // Save means write to the slot this project came from: no dialog, no name,
    // no overwrite prompt.  It is the file being worked on (Joseph,
    // 2026-09-13).  A project that has never been saved has no slot yet, and
    // that -- once -- is the only time Save asks anything.
    //
    // True once the project is in the library, so a caller can tell a save that
    // happened from one that was cancelled.
    async saveProjectNow() {
      if (!this.projectURI) return this.saveProjectAs()

      try {
        const data = this.projectData()
        await saveProject(this.projectURI, await packProject(
          serializeJSON(data, 2), await collectParts(data)))

        this.modified = false
        this.storeProject()
        this.message(`Saved ${this.project}`)

        return true

      } catch (e) {
        this.message(`Could not save: ${e.message}`)

        return false
      }
    },


    // What Ctrl-S and the menu press.  Nothing changed is nothing to write, and
    // the menu entry is dead then too (see MainMenu) -- the guard is here as
    // well because the keystroke stays live either way.
    //
    // NOT in saveProjectNow: Save As on an untouched project still has a copy
    // to make, and that goes through it.
    saveProject() {
      return this.modified || this.share ? this.saveProjectNow() : true
    },


    async saveProjectAs() {
      const dest = await this.openBrowser(
        {mode: 'save', place: 'project', name: this.project})
      if (!dest) return false

      // The slot's name is the project's name from here on, so it is what goes
      // into the file too
      this.project    = projectName(dest.path)
      this.projectURI = format(dest.source, dest.kind, dest.path)

      // A link's project saved is a remix: the user's own from here on
      const saved = await this.saveProjectNow()
      if (saved && this.share) {
        history.replaceState(null, '', import.meta.env.BASE_URL)
        this.message(`Remixed as ${this.project}`)
        this.share = null
      }

      return saved
    },


    // Replacing the project with unsaved work in it needs a decision.  False
    // means the user cancelled, so a caller drops what it was leaving for.
    //
    // ...and so does the work that is not the project's: a wavetable session in
    // the panel, which is a file and which the project's own Save knows nothing
    // of.  Asked first, so a Cancel there replaces nothing (see panelState.spare).
    async askSaveProject() {
      if (!await panel.spare()) return false
      if (!this.modified) return true

      const choice = await this.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Save changes to “${this.project}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') return !!await this.saveProjectNow()

      return choice == 'discard'
    },


    // Throw away what changed since the last save.  Asked once, here: the open
    // would otherwise ask whether to SAVE it, which is the opposite question.
    async revertProject() {
      if (!this.modified || !this.projectURI) return
      if (!await this.confirm({title: 'Revert', label: 'Revert',
        message: `Discard the changes to “${this.project}”?`})) return

      this.modified = false
      await this.openProjectMedia(this.projectURI)
    },


    // From the disk, in place of what is loaded -- and not into the library:
    // like a new project, it has no slot until the first Save asks for one
    importProject() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = KINDS.project.exts.join()

      input.onchange = async () => {
        const file = input.files[0]
        if (!file || !await this.askSaveProject()) return
        if (!await this.leaveLibEdit()) return

        try {
          const {project, parts, assets, blobs} = await unpackProject(file)
          await this.installCarried(parts, assets, blobs)

          this.project    = projectName(file.name)
          this.projectURI = null
          await this.loadProject(project)
          // Not in the library yet, so there is something to save
          this.modified = true
          this.message(`Imported ${file.name}`)

        } catch (e) {this.message(`Cannot read ${file.name}: ${e.message}`)}
      }

      input.click()
    },


    // To the disk, packed as Save packs it into the library and carrying the
    // bytes of every blob it lists: a copy through a file (see mediaCarry)
    async exportProject() {
      try {
        const data = this.projectData()
        download(this.project + KINDS.project.exts[0], await packProject(
          serializeJSON(data, 2), await collectParts(data),
          await blobsOf(data)))

      } catch (e) {this.message(`Could not export: ${e.message}`)}
    },


    // What a project file carried, in before it is loaded -- a library among
    // it included, which its linked components need
    async installCarried(parts, assets, blobs) {
      if (parts.size) await installParts(parts)
      await installBlobs(blobs)
      if (await installAssets(assets)) this.refreshLibs()
    },


    // A project from the library replaces what is loaded, whether it was
    // dropped on the grid, picked in the browser, or opened from the tree
    async openProjectMedia(uri) {
      if (await this.openElsewhere(uri)) return
      if (!await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return

      const name = projectName(parse(uri).path)
      // Whatever the library holds it as: a project with media in it was
      // stored as the container, not as text -- and one imported from a file
      // may carry media of its own (see projectFile.js)
      const {project, parts, assets, blobs} =
        await unpackProject(await registry.raw(uri))
      await this.installCarried(parts, assets, blobs)

      this.project    = name
      this.projectURI = uri
      await this.loadProject(project)
      this.modified = false
      this.message(`Opened ${name}`)
    },


    // A file's History: an earlier save opened in what edits the file, as
    // unsaved work on it -- nothing is written.  Keeping it is a Save like any
    // other, which keeps what it replaces as a version (Joseph, 2026-09-27).
    //
    // Nothing is asked until a version is picked, since the list replaces
    // nothing.  The version is READ before anything is asked: a Save there
    // keeps a version, and the thinning after it can take the very one picked.
    async fileHistory(item) {
      const version = await this.$refs.versionsDialog.open(item.uri, item.name)
      if (!version) return
      if (version.current) return item.kind == 'project'
        ? this.openProjectMedia(item.uri) : panel.openMedia(item)

      const at   = versionURI(item.uri, version)
      const when = new Date(version.stamp).toLocaleString()

      try {
        if (item.kind != 'project')
          return panel.openMedia({...item,
            version: {stamp: version.stamp, doc: await readTableDoc(item.uri, at)}})

        const {project, parts, assets, blobs} =
          await unpackProject(await registry.raw(at))
        if (!await this.askSaveProject() || !await this.leaveLibEdit()) return
        await this.installCarried(parts, assets, blobs)

        this.project    = projectName(parse(item.uri).path)
        this.projectURI = item.uri
        await this.loadProject(project)
        this.modified   = true
        this.message(`Opened ${this.project} as saved ${when}`)

      } catch (e) {this.message(`Could not open: ${e.message}`)}
    },


    // ...and one library entry's, in the entry's editor
    async entryHistory(ref) {
      const version = await this.$refs.versionsDialog.open(
        libraries.entryURI(ref.lib, ref.name), ref.name,
        await libraries.current(ref.lib, ref.name))
      if (!version) return
      if (version.current)
        return this.editLibComponent({...deepRaw(libraries.get(ref)), ref})

      try {this.editLibComponent(
        await libraries.versionOf(ref.lib, ref.name, version), version.stamp)}
      catch (e) {this.message(`Could not open: ${e.message}`)}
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


    // '' is the open compound itself (a face self-edit)
    addPath(cmd, data) {
      const base = this.activePath()
      return this.mapPath(cmd, data, id => id === '' ? base : base + '/' + id)
    },


    subCommand(cmd, data) {this.command(cmd, this.addPath(cmd, data))},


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
      if (!await panel.spare()) return false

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

      // A visit, in the one history: what the grid undoes as one step once
      // it is left, and what "unchanged" means for it while it is open
      const path  = [this.activePath(), id].filter(Boolean).join('/')
      const name  = cfg.name ?? id
      const visit = this.enterVisit([path + '/', path + ':'], name)
      this.compoundStack.push({id, name, visit})

      this.storeProject()   // remember where the breadcrumb is
    },


    // The raw move, asking nothing.  For the paths where there is no decision
    // left to take: the project is being replaced under it, or a library edit
    // has just been saved or discarded and this is the tidy-up.
    //
    // Leaving drops the layout mode, the way entering does (see enterEditor).
    // It is one flag for the whole app but the face it lays out is the one you
    // are standing in, so carrying it out left the mode on with nothing on
    // screen saying so -- the toggle is only shown inside a compound (see
    // FaceModeBar.shown) -- and the band on the graph then picked elements
    // that no longer existed instead of components.
    jumpCompound(depth, store = true) {
      for (const frame of this.compoundStack.splice(depth))
        this.leaveVisit(frame.visit)
      this.uiEdit = false
      if (store) this.storeProject()
    },


    // ...and the move a person makes, which asks.  ONE LEVEL AT A TIME, even
    // for a breadcrumb jump several deep: each compound is its own piece of
    // work and answers for itself, and Cancel leaves you where the answering
    // stopped rather than back where the gesture started.
    async leaveTo(depth) {
      while (depth < this.compoundStack.length) {
        if (!await this.askCompound()) return false
        this.jumpCompound(this.compoundStack.length - 1)
      }

      return true
    },


    // Back to the state it was entered in: this visit's changes undone.
    // Awaited, so the compound is left once they have landed and not while
    // they are still on their way.
    revertCompound() {
      const frame = this.compoundStack[this.compoundStack.length - 1]
      return frame ? this.historyOf(frame.visit).undoVisit(frame.visit.id)
        : Promise.resolve()
    },


    // Keep what was done and close it -- the Save half of the pair over the
    // grid.  There is no file to write: a compound is part of the project, and
    // the project is saved by Ctrl+S as it always was.
    saveCompound() {this.jumpCompound(this.compoundStack.length - 1)},


    // False if the compound is to stay open, the way askLibEdit answers for a
    // library entry -- and worded the same, so one dialog does not call it
    // saving and the other keeping.
    async askCompound() {
      if (!this.compoundDirty) return true

      const name = this.compoundStack[this.compoundStack.length - 1].name

      const choice = await this.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Keep the changes to “${name}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'discard') await this.revertCompound()

      return choice == 'save' || choice == 'discard'
    },


    // Re-open the compound path a reload interrupted.  Only the ids are stored;
    // the names and visits come from the configs, as on a fresh drill-in.
    async restoreStack(ids) {
      for (const id of ids || []) {
        const depth = this.compoundStack.length
        await this.openCompound(id)
        if (this.compoundStack.length == depth) break   // gone, or not editable
      }
    },


    toggleUIEdit() {this.uiEdit = !this.uiEdit},


    // One level, asking on the way out (see leaveTo).  Escape means this, and
    // Escape has always meant one level -- a stack three deep takes three.
    async exitCompound() {await this.leaveTo(this.compoundStack.length - 1)},


    // Dispatch a face edit (from FaceEditor) to the current compound, by its
    // path.  Tagged as the compound's own data, so it is a step of the visit
    // inside it -- undone by Ctrl+Z there (see App.gridScope).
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

      if (this.compoundStack.length)
        this.command('edit', {id: this.activePath(), patch, inverse, desc})
    },


    // The face's own box, and the px conversion a first geometry edit brings
    // with it (see FaceEditor.pxOps).  The box is NOT an edit: where a
    // component sits and how big it is is the front end's and is stripped off
    // everything that crosses, so a patch naming `layout` threw in the worker
    // -- before the echo, which left the face resized on screen with nothing on
    // the undo stack.  It travels as the command that already means a box
    // changed, which the worker sequences without storing (see
    // engine/layout.js, AudioGraph.rszComponent).
    //
    // `patch` is whatever edit of the face came with it -- the px conversion, a
    // whole new element list -- which does cross as an edit.  Two commands, so a
    // block makes them one undo step.
    resizeActiveFace({width, height, oldWidth, oldHeight,
      patch = [], inverse = [], desc = 'resize face'}) {
      const sized = width != oldWidth || height != oldHeight
      const box   = (w, h) =>
        [['set', ['layout', 'width'], w], ['set', ['layout', 'height'], h]]

      // A CLASS's face is a draft here with no graph to command, so all of it
      // stays one patch on the draft's own stack (see editClassFace)
      if (this.classFace)
        return this.editActiveCompound({
          patch:   [...patch, ...(sized ? box(width, height) : [])],
          inverse: [...(sized ? box(oldWidth, oldHeight) : []), ...inverse],
          desc})

      if (!this.compoundStack.length) return

      const block = patch.length && sized
      if (block) this.command('begin-block', desc)

      if (patch.length) this.editActiveCompound({patch, inverse, desc})

      if (sized) this.command('rsz-comp',
        {id: this.activePath(), width, height, oldWidth, oldHeight})

      if (block) this.command('end-block')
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

      // Opened, not opened-for-layout: `enterEditor` clears uiEdit and nothing
      // here turns it back on, which is the same way in a linked entry already
      // takes (see editLibComponent).  Laying the face out is a mode you go
      // into once you are inside, not a thing entering decides for you -- so
      // the two kinds of compound behave alike, and the way in no longer
      // depends on which of them you picked.
      await this.openCompound(id)
    },


    // Lay out a class's face (dev only -- see server/FaceServer.js).  The draft
    // is built from the class the way any instance of it is, so what is being
    // dragged is exactly what a component of that type shows: the file that
    // designs it, or the class's own `ui`, or the automatic layout.
    //
    // Its own undo stack: these edits are not the
    // project's, so they do not belong on the project's history -- undoing a
    // face nudge must not undo the component that was added before it.  `mark`
    // is the depth it was last written at, which is the whole of whether there
    // is anything unsaved (see faceDirty).
    async editClassFace(type) {
      if (!ComponentRegistry[type])
        return this.message(`${type} has no class to lay out`)

      if (this.classFace?.type == type) return panel.setTab('face')
      if (!await this.askClassFace()) return
      if (!await panel.spare()) return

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
    onBreaks(rows) {this.graphBreaks = rows || []},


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
    // open, so the clip resumes where it stopped with none of the pause in it
    // -- nothing reaches it while the transport is halted (see AudioRecorder).
    playPause() {
      if (this.playing) {
        this.state = 'paused'
        this.message('Audio paused')
        this.engine.stop()
        return
      }

      const resuming = this.state == 'paused'
      this.state = 'playing'
      // A fresh start plays from wherever the transport was left, which is what
      // makes scrubbing while stopped work.  A resume must not move it.
      if (!resuming && this.pos) this.engine.seek(this.pos)
      // The take before the transport, so it has the first block
      if (!resuming) this._autoRec.start(this.project)
      this.engine.play()
      this.message(resuming ? 'Audio resumed' : 'Audio started')

      if (resuming) return this._autoRec.resume()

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

      // Awaited: what is heard fades before the kill lands, and the take runs
      // to the kill, unfaded -- it ends with a few milliseconds' declick of its
      // own rather than the transport's fade (see AudioRecorder.take)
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
      }
    },


    // ...with what it carries, written from what it reaches (see blobTable.js)
    projectData() {
      return writeTables(this.getProject(), {
        blob: hash => carried.blobs.info.get(hash),
        doc:  id => carried.docs.entry(id)})
    },


    async newProject() {
      if (!await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return

      this.project    = 'unnamed'
      this.projectURI = null     // ...so the first Save asks where it goes
      this.modified   = false
      await this.loadProject({components: {}, connections: [],
        length: DEFAULT_BARS, lengthUnit: 'bars'})
      this.message('New project created')
    },


    // The library, not a file input.  Opening a project was the one thing in
    // the app that could not see the library it is stored in; getting a
    // `.skwerl` in off the disk is the browser's Import, like anything else.
    async openProject() {
      const got = await this.openBrowser({mode: 'open', place: 'project'})
      if (got?.[0]) await this.openProjectMedia(got[0].uri)
    },


    // Work no tab has open, as it was left (see RecoverDialog)
    async recoverProject() {
      const id = await this.$refs.recoverDialog.open(this._scratch)
      if (!id || !await this.askSaveProject()) return
      if (!await this.leaveLibEdit()) return
      if (!await claim(id)) return this.message('That is open in another tab')

      const was = this._scratch
      await this.openScratch(id)
      if (was != id) await registry.store('user').dropScratch(was)
      this.message(`Recovered ${this.project}`)
    },


    // Undo history and every saved version but the last, gone for good
    // (Joseph, 2026-11-06): what a project keeps that it does not need
    async compactProject() {
      const uri = this.projectURI
      if (!await this.confirm({title: 'Compact', label: 'Compact',
        message: `Delete the undo history of “${this.project}”` +
          (uri ? ' and every saved version of it but the last?' : '?')}))
        return

      this.clearHistory()
      for (const v of uri ? await registry.versions(uri) : [])
        await registry.removeVersion(uri, v)
      this.message(`Compacted ${this.project}`)
    },


    // Autosave.  Debounced because the store is async and a drag fires a
    // command per step, so an immediate write would queue behind itself.
    // After the first change, not after the last: editing without pause still
    // saves.  It was a minute, while the undo history ran to megabytes, and a
    // reload inside that minute lost the work -- the write on hiding the tab is
    // async and a reload cuts it off.  The history is small now, so half a
    // second (Joseph, 2026-09-27).
    storeProject() {
      this._storeTimer ??= setTimeout(() => this.writeProject(), AUTOSAVE)
    },


    async writeProject() {
      clearTimeout(this._storeTimer)
      this._storeTimer = null

      // Not before a project has loaded (see onGraphCommand, restoreProject).
      // A reload fires onHide with nobody touching anything, and one landing
      // while the restore is still under way would store the empty graph over
      // the session it had yet to read.
      if (!this._loaded) return

      const data = {
        name:     this.project,
        // Which slot Save writes to, so a reload goes on saving where the
        // session left off rather than asking again
        uri:      this.projectURI,
        project:  this.projectData(),
        modified: this.modified,
        // Where the breadcrumb is, so a reload comes back to it.  A library
        // edit isn't a location in the project, so it stores none.
        stack:    this.libEdit ? [] : this.compoundStack.map(s => s.id),
        // Undo survives a reload, and only a reload: no file carries it
        // (see docs/Undo_and_Versions.md)
        undo:     this._hist,
      }

      // ...with a blob table of all of it, undo included, which is what keeps
      // those here and on the server (see docs/Storage.md, Scratch).  The undo
      // is commands, not documents, so it alone is read for every `blob:` in
      // it rather than by the named fields.
      try {
        const text  = serializeJSON(data)
        const blobs = {}
        for (const [, hash] of text.matchAll(/blob:([0-9a-f]{64})/g))
          blobs[hash] ??= data.project.blobs?.[hash] ??
            carried.blobs.info.get(hash) ?? {kind: 'sample'}

        await registry.store('user').putScratch(this._scratch,
          serializeJSON({blobs, ...data}), {name: this.project,
            entry: parse(this.projectURI ?? '')?.id ?? null,
            modified: this.modified, share: this.share?.code ?? null})

      } catch (e) {console.log(`Autosave failed: ${e.message}`)}
    },


    // Closing the tab would drop a pending autosave, and hiding is the last
    // event a browser reliably delivers
    onHide() {if (document.hidden) this.writeProject()},


    // This tab's scratch, after a reload -- else the newest no tab has open,
    // which is where a browser closed and opened again left off -- else a new
    // project
    async restoreProject() {
      const user = registry.store('user')
      await this.adoptSession()

      const free = async id => !!id && !!await user.getScratch(id) &&
        await claim(id)
      let id = await free(current()) ? current() : null
      for (const s of id ? [] : await user.scratches())
        if (await free(s.id)) {id = s.id; break}

      if (!id) {
        await this.freshScratch()
        this._loaded = true
        return
      }

      await this.openScratch(id)
    },


    // A scratch's work, undo and all, in place of what is loaded.  One that
    // would not read is still someone's work, so autosave stays off until a
    // project is loaded over it.
    async openScratch(id) {
      let data
      try {data = JSON.parse((await registry.store('user').getScratch(id)).json)}
      catch (e) {
        this.message(`Could not read what was being worked on: ${e.message}`)
        return
      }

      this._scratch    = id
      this.project    = data.name
      this.projectURI = data.uri ?? null
      this.modified   = data.modified
      this.restoring  = true
      this._restoreStack = data.stack   // re-opened once the load lands
      await this.loadProject(data.project, id)
      this._hist.load(upgradeSteps(data.undo))
    },


    // Another project loaded: the one left has been saved or let go (see
    // askSaveProject), so its scratch goes, and this tab takes a new one
    async freshScratch() {
      const was = this._scratch
      this._scratch = crypto.randomUUID()
      await claim(this._scratch)
      if (was) await registry.store('user').dropScratch(was)
    },


    // The project another tab has open, by its scratch: a project is open in
    // one tab (Joseph, 2026-11-06)
    async openElsewhere(uri) {
      const id    = parse(uri)?.id
      const tabs  = await taken()
      const there = (await registry.store('user').scratches()).find(s =>
        s.entry == id && s.id != this._scratch && tabs.has(s.id))

      if (there) await this.alert({title: 'Open in another tab',
        message: `“${projectName(parse(uri).path)}” is open in another tab ` +
          'of this browser.  Switch to that one, or close it first.'})
      return !!there
    },


    // The autosaved session of before there was scratch, made one: once
    async adoptSession() {
      const user = registry.store('user')
      if (!await user.get('project', SESSION)) return

      try {
        const raw  = await user.load('project', SESSION)
        const data = JSON.parse(typeof raw == 'string' ? raw : await raw.text())
        const id   = crypto.randomUUID()

        // ...what it refers to carried, as every document was (see
        // migrateRefs): kept as bytes, it was not one of them
        delete data.project?.history
        if (data.project) await carryIn(data.project)
        if (data.project) writeTables(data.project, {
          blob: hash => carried.blobs.info.get(hash),
          doc:  id => carried.docs.entry(id)})

        // ...listed at its top too, which is what keeps them (see writeProject)
        await user.putScratch(id, serializeJSON({blobs: data.project?.blobs,
          ...data}), {name: data.name,
          entry: parse(data.uri ?? '')?.id ?? null, modified: data.modified})
        try {sessionStorage.setItem('skwerl-scratch', id)} catch (e) {}
        await user.remove('project', SESSION)

      } catch (e) {console.log(`The old session: ${e.message}`)}
    },


    // `scratch` is the one it is being restored from; anything else loaded is
    // a scratch of its own
    //
    // What it refers to the old way -- an old export, opened -- it carries
    // from here on (see carry.js)
    async loadProject(project, scratch = null) {
      console.log(`Loading project ${this.project}`)
      if (!scratch) {
        await this.freshScratch()
        await carryIn(project)
      }

      // ...leaving a link it was on, and its address with it
      if (this.share) {
        history.replaceState(null, '', import.meta.env.BASE_URL)
        this.share = null
        registry.store('user').sharing = null
      }

      // Back to the top first.  An open compound's breadcrumb points into the
      // project being replaced, which would leave the pane on a subgraph that
      // no longer exists.  A reload re-opens the stored path itself, once the
      // load has landed -- and its undo after this (see restoreProject).
      this.jumpCompound(0, false)

      this._hist.clear()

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
      carried.learn(project)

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


    // One provider is the one to use; several, the user says which
    async signIn() {
      const list = this.account.providers
      const name = list.length == 1 ? list[0]
        : await this.$refs.confirmDialog.open({title: 'Sign In',
          message: 'Sign in with',
          buttons: [...list.map(p => ({name: p,
            label: p[0].toUpperCase() + p.slice(1)})),
            {name: '', label: 'Cancel'}]})

      if (name) signIn(name).catch(e => this.message(e.message))
    },


    // ...and out, to this browser's own library
    async signOut() {
      this._sync?.stop()
      await signOut()
      remember(null)
      location.reload()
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
      const opts = await this.$refs.renderDialog.open(rate,
        renderName(this.project))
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

        this.message('Rendered — see Recordings › renders in the library')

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


    // ...and Ctrl-A's select-all of the page's text, outside a text field.
    // Capture and preventDefault only, as above, so a dialog that stops the
    // key still loses the select-all and every select-all of the app's own
    // still hears it (see Grid, MediaGallery, LibraryTree).
    onSelectAll(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() == 'a' &&
        !typing(e.target)) e.preventDefault()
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

        // Which of these a keystroke means is decided by WHERE the keyboard is,
        // the rule the whole app follows (see ui/editorKeys.js).  Three of them
        // act on the GRID, so they stand aside while an editor holds it -- a
        // face being laid out has a select-all of its own, and Ctrl-A there was
        // selecting every component in the graph behind it.
        //
        // Swallowed either way: what the browser does with an unhandled Ctrl-A
        // is select the whole document, which is no improvement on nothing.
        const grid = this.$refs.pane?.answersKeys() ? this.$refs.pane : null

        // `key` is upper case while Shift is down, which is the whole of how
        // Save As is told from Save -- and why the rest stay lower case: a
        // shifted one of those is not this shortcut
        switch (e.key) {
        case 'a': grid?.selectAll();      break
        case 'g': grid?.groupSelection(); break
        // A key that got this far is the grid's: an editor with the keyboard
        // takes its own (see ui/editorKeys.js)
        case 'z': this.keyScope = null; this.undo(); break
        case 'y': case 'Z': this.keyScope = null; this.redo(); break
        case 's': this.saveProject();    break
        case 'S': this.saveProjectAs();  break
        case 'n': this.newProject();  break
        case 'o': this.openProject(); break
        case '0': grid?.snap();       break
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
    undo() {return this.undoIn(this.keyScope ?? this.gridScope())},
    redo() {return this.redoIn(this.keyScope ?? this.gridScope())},


    // Where the keyboard is decides the scope (see ui/editorKeys.js).  A step
    // that would drag later changes along asks first (see History.conflicts).
    undoIn(scope) {
      return this.docHistory().undo(scope, n => this.askMore('undo', n))
    },


    redoIn(scope) {
      return this.docHistory().redo(scope, n => this.askMore('redo', n))
    },


    async askMore(verb, n) {
      const Verb = verb == 'undo' ? 'Undo' : 'Redo'
      const what = `${n} ${verb == 'undo' ? 'later' : 'earlier'} change` +
        (n == 1 ? '' : 's')

      return await this.$refs.confirmDialog.open({
        title:   `${Verb} more?`,
        message: `${what} touched the same thing.  ` +
          `${Verb} ${n == 1 ? 'it' : 'them'} too?`,
        buttons: [{name: 'all', label: `${Verb} all`, accept: true},
          {name: 'cancel', label: 'Cancel'}],
      }) == 'all'
    },


    clearHistory() {
      this.docHistory().clear()
      this.storeProject()
    },


    action(action) {
      switch (action) {
      case 'play-pause':    return this.playPause()
      case 'stop-audio':    return this.stopAudio()
      case 'new-project':   return this.newProject()
      case 'open-project':  return this.openProject()
      case 'save-project':  return this.saveProject()
      case 'save-project-as': return this.saveProjectAs()
      case 'revert-project': return this.revertProject()
      case 'upgrade-all':    return this.upgradeComponents()
      case 'recover-project': return this.recoverProject()
      case 'compact-project': return this.compactProject()
      case 'import-project': return this.importProject()
      case 'export-project': return this.exportProject()
      case 'open-settings': return this.openSettings()
      case 'open-storage':  return this.$refs.storageDialog.open()
      case 'sign-in':       return this.signIn()
      case 'sign-out':      return this.signOut()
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

  //- A press anywhere gives the menu bar's Undo back to the grid, unless an
  //- editor under it claims it again (see ui/editorKeys.claimKeys)
  GraphPane(ref="pane", :key="activePath()", :graph="activeGraph",
    @pointerdown.capture="keyScope = null",
    :path="activePath()", :compound="activeCompound",
    :components="componentTypes", :classFace="classFace",
    @cmd="onGridCommand", @open-compound="openCompound",
    @upgrade="upgradeComponents",
    @save-lib="saveToLibrary", @save-media="saveComponentMedia",
    @media-drop="onMediaDrop",
    @edit-face="editFace",
    @edit="editActiveCompound", @rename-port="renamePort", @msg="message")

  StatusBar(:message="statusMessage")
    Breadcrumb(:stack="compoundStack", :libEdit="libEdit", @jump="leaveTo")
  SettingsDialog(ref="settingsDialog")
  StorageDialog(ref="storageDialog")
  RecoverDialog(ref="recoverDialog")
  AboutDialog(ref="aboutDialog")
  SaveLibDialog(ref="saveLibDialog")
  ConfirmDialog(ref="confirmDialog")
  PromptDialog(ref="promptDialog")
  RenderDialog(ref="renderDialog")
  WorkspaceDialog(ref="workspaceDialog")
  VersionsDialog(ref="versionsDialog")

  //- The one file dialog, for the things that belong to no editor (see
  //- openBrowser).  `pick` and `save` are the two answers it can give.
  MediaGallery(v-if="browse", :mode="browse.mode", :place="browse.place",
    :name="browse.name", :formats="browse.formats", @pick="onBrowsed",
    @save="onBrowsed",
    @close="onBrowsed()")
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
