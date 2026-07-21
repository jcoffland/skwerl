<script>
import MenuBar          from './components/MenuBar.vue'
import Breadcrumb       from './components/Breadcrumb.vue'
import ComponentPalette from './components/ComponentPalette.vue'
import GraphPane        from './components/GraphPane.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import AboutDialog      from './components/AboutDialog.vue'
import MidiMapDialog    from './components/MidiMapDialog.vue'
import CompGraphHistory from './engine/CompGraphHistory.js'
import AudioEngine      from './engine/AudioEngine.js'
import {computed}       from 'vue'


const deepRaw = o => {
  if (o !== undefined) return JSON.parse(JSON.stringify(o))
}


const serializeJSON = (data, indent) => {
  return JSON.stringify(data, (key, value) => {
    return key.startsWith('_') ? undefined : value
  }, indent)
}


const removeExt = path => path.substring(0, path.lastIndexOf('.'))


export default {
  name: 'App',

  components: {
    MenuBar,
    Breadcrumb,
    ComponentPalette,
    GraphPane,
    StatusBar,
    SettingsDialog,
    AboutDialog,
    MidiMapDialog,
  },


  data() {
    return {
      engine:    null,
      project:   'unnamed',
      active:    false,
      modified:  false,
      undoState: {canUndo: false, canRedo: false},
      bpm:       120,
      timeSig:   '4/4',

      statusMessage:  'Ready',
      componentTypes: [],
      graph:          {components: {}, connections: []},
      compoundStack:  [],   // open compound editors: [{id, name}], deepest last
      uiEdit:         false,   // subgraph UI-edit mode: drag elements onto a face
      stats:          {},

      settings: {
        author:  '',
        audio:   {input: 'Default', output: 'Default'},
        midi:    {input: '', output: ''},
      },
    }
  },


  computed: {
    // Config of the deepest open compound (walks the stack), or null.
    activeCompound() {
      if (!this.compoundStack.length) return null
      let cfg = this.graph.components[this.compoundStack[0].id]
      for (let i = 1; i < this.compoundStack.length && cfg; i++)
        cfg = cfg.data?.graph?.components?.[this.compoundStack[i].id]
      return cfg || null
    },


    // Graph currently shown in the main pane: top level, or a compound's internals
    activeGraph() {
      return this.activeCompound ? this.activeCompound.data.graph : this.graph
    },
  },


  // Subgraph elements read this to become add-sources in UI-edit mode; provided
  // (not a prop) because they're deep under GraphPane/Grid/GridComponent.  A
  // computed ref stays reactive; Vue auto-unwraps it on inject.
  provide() {return {uiEdit: computed(() => this.uiEdit)}},


  mounted() {
    this.init()
    document.addEventListener('keydown', this.onKeyDown)
  },


  beforeUnmount() {
    document.removeEventListener('keydown', this.onKeyDown)
  },


  methods: {
    async init() {
      this._graph = new CompGraphHistory(this.graph)
      this._graph.addListener(this.onGraphCommand)

      this.engine = new AudioEngine()
      this.componentTypes = this.engine.components
      await this.engine.init()
      this.engine.onCommand = this.onEngineCommand
      this.engine.onStats   = msg => this.stats.usage = msg.data

      this.restoreSettings()
      this.restoreProject()
    },


    onGraphCommand(cmd, data) {
      //console.log('Engine -> App', cmd, data)

      switch (cmd) {
      case 'end-load':
        this.$nextTick(() => this.action('snap'))

        if (this.restoring) this.restoring = false
        else this.storeProject()
        break

      case 'reset': case 'load': break

      default:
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

      // While a compound editor is open, worker echoes for that compound's
      // path-keyed leaves route into its isolated sub-editor (see design).
      if (this._subGraph && this.toSub(cmd, data)) {
        this._subGraph.command(cmd, this.stripPath(cmd, data))
        if (!this._subGraph._inLoad && !this._subGraph._transient) {
          this.modified = true
          this.storeProject()
        }
        return
      }

      this._graph.command(cmd, data)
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
      if (!cfg) return this._subGraph = null
      cfg.data ??= {graph: {components: {}, connections: []}}
      cfg.data.graph ??= {components: {}, connections: []}
      cfg.data.history = {
        undo: cfg.data.history?.undo || [],
        redo: cfg.data.history?.redo || [],
      }
      this._subGraph = new CompGraphHistory(cfg.data.graph, true)
      this._subGraph.history = cfg.data.history
      this._subGraph._self = cfg   // the compound's own config, for face self-edits
    },


    openCompound(id) {
      const parent = this.activeCompound
      const comps  = parent ? parent.data.graph.components : this.graph.components
      const cfg    = comps[id]
      if (!cfg || cfg.type != 'compound') return

      this.$refs.pane?.clearSelection()
      this.compoundStack.push({id, name: cfg.name ?? id})
      this.makeSubGraph()
    },


    jumpCompound(depth) {
      this.compoundStack.splice(depth)
      this.makeSubGraph()
    },


    toggleUIEdit() {this.uiEdit = !this.uiEdit},


    exitCompound() {this.jumpCompound(this.compoundStack.length - 1)},


    // Dispatch a face edit (from FaceEditor) to the current compound.  Sent to
    // the worker by flattened path; the echo routes back into this compound's
    // sub-editor as a self-edit (id ''), so it applies to the compound config
    // and lands in its isolated history -- undone by Ctrl+Z while inside it.
    editActiveCompound({patch, inverse, desc}) {
      if (this._subGraph) this.command('edit', {id: this.activePath(), patch, inverse, desc})
    },


    // Rename a compound's external port: re-key it in inputs/outputs and update
    // its face ui entry (one self-edit).  External wires reference the old name,
    // so warn if the port is wired -- they aren't auto-rewired yet.
    renamePort({index, out, oldName, newName, group}) {
      const c = this.activeCompound
      newName = String(newName ?? '').trim()
      const dir = out ? 'outputs' : 'inputs'
      const key = out ? 'output' : 'input'
      if (!c || !newName || newName == oldName) return

      // A group's name is just its ui label (members are the real ports)
      if (group) return this.editActiveCompound({
        patch:   [['set', ['ui', index, key], newName]],
        inverse: [['set', ['ui', index, key], oldName]],
        desc: 'rename port',
      })

      if (c[dir][newName]) return this.message(`Port "${newName}" already in use`)

      const cfg = JSON.parse(JSON.stringify(c[dir][oldName]))
      this.editActiveCompound({
        patch: [['set', [dir, newName], cfg], ['del', [dir, oldName]],
          ['set', ['ui', index, key], newName]],
        inverse: [['set', [dir, oldName], cfg], ['del', [dir, newName]],
          ['set', ['ui', index, key], oldName]],
        desc: 'rename port',
      })

      if (this.compoundStack.length == 1) {
        const cid = this.compoundStack[0].id
        if (this.graph.connections.some(con => out
            ? con.srcID == cid && con.srcPort == oldName
            : con.dstID == cid && con.dstPort == oldName))
          this.message('Port renamed — reconnect its external wire')
      }
    },


    async toggleAudio() {
      if (this.active) this.engine.stop()
      else this.engine.play()

      this.active = !this.active
      this.message(`Audio engine ${this.active ? 'started' : 'stopped'}`)
    },


    getProject() {
      return {
        project:     this.project,
        version:     '1.0',
        author:      this.settings.author,
        components:  this.graph.components,
        connections: this.graph.connections,
        history:     this._graph.history,
      }
    },


    newProject() {
      if (this.modified &&
        !confirm('Create new project? Unsaved changes will be lost.')) return

      this.project = 'unnamed'
      this.modified = false
      this.loadProject({components: {}, connections: []})
      this.message('New project created')
    },


    openProject() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = '.skwerl'

      input.onchange = (e) => {
        const file = e.target.files[0]

        if (file) {
          const reader = new FileReader()

          reader.onload = event => {
            try {
              const project = JSON.parse(event.target.result)
              this.loadProject(project)
              this.project = removeExt(file.name)
              this.modified = false
              this.message(`Opened ${file.name}`)

            } catch (err) {
              this.message(`Error loading project: ${err.message}`)
            }
          }
          reader.readAsText(file)
        }
      }

      input.click()
    },


    storeProject() {
      const data = {
        name:     this.project,
        project:  this.getProject(),
        modified: this.modified,
      }

      localStorage.setItem('project', serializeJSON(data))
    },


    restoreProject() {
      let data = localStorage.getItem('project')
      if (!data) return

      data = JSON.parse(data)
      this.project   = data.name
      this.modified  = data.modified
      this.restoring = true
      this.loadProject(data.project)
    },


    saveProject() {
      const filename = this.project + '.skwerl'
      const project  = this.getProject()
      const data = serializeJSON(project, 2)
      const blob = new File([data], filename, {type: 'application/json'})
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)

      this.modified = false
      this.storeProject() // Save modified state

      this.message('Project saved')
    },


    loadProject(project) {
      if (project.history) this._graph.history = project.history
      else this._graph.history = {}
      this.undoState = this._graph.undoState

      this.command('load', project)
    },


    updateSettings(settings) {
      this.settings = settings
      this.engine.setDevices(settings)
    },


    restoreSettings() {
      const data = localStorage.getItem('settings')
      if (data) this.updateSettings(JSON.parse(data))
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


    async openAbout() {await this.$refs.aboutDialog.open()},
    openMidiMap()     {this.$refs.midiMapDialog.open()},


    onKeyDown(e) {
      if (e.target.tagName == 'INPUT') return

      if (e.key == 'Escape' && this.compoundStack.length) {
        e.preventDefault()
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


    command(cmd, data) {this.engine.sendCommand(cmd, deepRaw(data))},


    message(message) {
      this.statusMessage = message

      setTimeout(() => {
        if (this.statusMessage === message) this.statusMessage = 'Ready'
      }, 3000)
    },


    snap() {this.$refs.pane?.snap()},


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
      case 'toggle-audio':  return this.toggleAudio()
      case 'new-project':   return this.newProject()
      case 'open-project':  return this.openProject()
      case 'save-project':  return this.saveProject()
      case 'open-settings': return this.openSettings()
      case 'open-about':    return this.openAbout()
      case 'open-midi-map': return this.openMidiMap()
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

  Breadcrumb(:stack="compoundStack", :uiEdit="uiEdit",
    @jump="jumpCompound", @toggle-ui-edit="toggleUIEdit")

  ComponentPalette(:components="componentTypes",
    @start-drag="onPaletteStart", @end-drag="onPaletteEnd")

  GraphPane(ref="pane", :key="activePath()", :graph="activeGraph",
    :path="activePath()", :compound="activeCompound",
    @cmd="onGridCommand", @open-compound="openCompound",
    @edit="editActiveCompound", @rename-port="renamePort", @msg="message")

  StatusBar(:message="statusMessage")
  SettingsDialog(ref="settingsDialog")
  AboutDialog(ref="aboutDialog")
  MidiMapDialog(ref="midiMapDialog")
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
