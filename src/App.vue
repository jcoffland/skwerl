<script>
import MenuBar          from './components/MenuBar.vue'
import Grid             from './components/Grid.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import CompGraphHistory from './engine/CompGraphHistory.js'
import AudioEngine      from './engine/AudioEngine.js'
import MsgType          from './engine/MsgType.js'


const deepRaw = o => {
  if (o !== undefined) return JSON.parse(JSON.stringify(o))
}


export default {
  name: 'App',

  components: {
    MenuBar,
    Grid,
    StatusBar,
    SettingsDialog
  },


  data() {
    return {
      filename:       'unnamed',
      modified:       false, // TODO
      engine:         null,

      active:         false,
      statusMessage:  'Ready',
      showSettings:   false,
      componentTypes: [],
      graph:          {components: {}, connections: []},
      undoState:      {canUndo: false, canRedo: false},
      stats:          {},

      settings: {
        gridSize:   80,
        snapToGrid: true,
        theme:      'dark'
      }
    }
  },


  mounted() {
    this.init()
    document.addEventListener('keydown', this.onKeyDown)
  },


  beforeUnmount() {
    document.removeEventListener('keydown', this.onKeyDown)
  },


  methods: {
    async init() {
      try {
        this._graph = new CompGraphHistory(this.graph)
        this._graph.addListener(this.onGraphCommand)
        this._graph.onHistoryChange = this.onGraphHistoryChange

        this.engine = new AudioEngine()
        this.componentTypes = this.engine.components
        await this.engine.init()
        this.engine.onCommand = this.onEngineCommand
        this.engine.onStats   = msg => this.stats.usage = msg.data

        try {
          const midi = await navigator.requestMIDIAccess()
          for (const input of midi.inputs.values())
            input.onmidimessage = e => this.engine.sendMIDI(e.data)

        } catch (e) {console.error('MIDI denied:', e)}

        this.restoreProject()

      } catch (error) {console.error('Failed to initialize engine:', error)}
    },


    onGraphCommand(cmd, data) {
      //console.log('Engine -> App', cmd, data)

      switch (cmd) {
      case 'end-load':
        this.$nextTick(() => this.action('snap'))
        this.storeProject()
        this.modified = false
        break

      case 'set-value':
        const comp  = this.graph.components[data.id]
        const spec  = comp.inputs[data.port]

        // Convert to message
        if (data.key == 'mod')
          this.engine.sendMsg(MsgType.VALUE, spec._modIndex, spec.modValue)

        else if (spec.type == 'enum') {
          const value = spec.choices.indexOf(spec.value)
          this.engine.sendMsg(MsgType.VALUE, spec._index, value)

        } else this.engine.sendMsg(MsgType.VALUE, spec._index, spec.value)
        break

      default: this.modified = true; break
      }
    },


    onGraphHistoryChange() {
      this.undoState = this._graph.undoState
      this.storeProject()
    },


    onEngineCommand(cmd, data) {
      //console.log('App -> Engine', cmd, data)
      this._graph.command(cmd, data)
    },


    async toggleAudio() {
      if (this.active) this.engine.stop()
      else this.engine.play()

      this.active = !this.active
      this.message(`Audio engine ${this.active ? 'started' : 'stopped'}`)
    },


    getProject() {
      return {
        version:     '1.0',
        components:  this.graph.components,
        connections: this.graph.connections,
        settings:    this.settings,
        history:     this._graph.history,
      }
    },


    newProject() {
      if (this.modified &&
        !confirm('Create new project? Unsaved changes will be lost.')) return

      this.filename = 'unnamed'
      this.loadProject({components: {}, connections: []})
      this.message('New project created')
    },


    openProject() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = '.json'

      input.onchange = (e) => {
        const file = e.target.files[0]

        if (file) {
          const reader = new FileReader()

          reader.onload = event => {
            try {
              const project = JSON.parse(event.target.result)
              this.loadProject(project)
              this.filename = file.name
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
        project:  this.getProject(),
        filename: this.filename,
        modified: this.modified,
      }

      localStorage.setItem('project', JSON.stringify(data))
    },


    restoreProject() {
      let data = localStorage.getItem('project')
      if (!data) return

      data = JSON.parse(data)
      this.filename = data.filename
      this.modified = data.modified
      this.loadProject(data.project)
    },


    saveProject() {
      const project = this.getProject()
      const data = JSON.stringify(project, null, 2)
      const blob = new File([data], this.filename, {type: 'application/json'})
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = this.filename
      a.click()
      URL.revokeObjectURL(url)

      this.message('Project saved')
    },


    loadProject(project) {
      if (project.settings)
        this.settings = {...this.settings, ...project.settings}

      if (project.history) this._graph.history = project.history
      else this._graph.history = {}
      this.undoState = this._graph.undoState

      this.command('load', project)
    },


    openSettings() {this.showSettings = true},


    updateSettings(newSettings) {
      this.settings = {...this.settings, ...newSettings}
      this.message('Settings updated')
    },


    onKeyDown(e) {
      if (e.ctrlKey || e.metaKey) {
        let match = true

        switch (e.key) {
        case 'z': this.undo();        break
        case 'y': this.redo();        break
        case 's': this.saveProject(); break
        case 'n': this.newProject();  break
        case 'o': this.openProject(); break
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


    undo() {this._graph.undo(this.command)},
    redo() {this._graph.redo(this.command)},


    action(action, data) {
      switch (action) {
      case 'toggle-audio':  return this.toggleAudio()
      case 'new-project':   return this.newProject()
      case 'open-project':  return this.openProject()
      case 'save-project':  return this.saveProject()
      case 'open-settings': return this.openSettings()
      case 'undo':          return this.undo()
      case 'redo':          return this.redo()
      case 'snap':          return this.$refs.grid.snap()
      default: throw `Unknown action ${action}`
      }
    }
  }
}
</script>

<template lang="pug">
.app
  MenuBar(:active="active", :undoState="undoState", @action="action",
    @msg="message", :filename="filename", :modified="modified")

  Grid(ref="grid", :componentTypes="componentTypes", :graph="graph",
    @cmd="command", @action="action", @msg="message")

  StatusBar(:message="statusMessage")

  SettingsDialog(v-if="showSettings", :settings="settings",
    @close="showSettings = false", @update-settings="updateSettings")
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
</style>
