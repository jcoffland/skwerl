<script>
import MenuBar          from './components/MenuBar.vue'
import Grid             from './components/Grid.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import AboutDialog      from './components/AboutDialog.vue'
import MidiMapDialog    from './components/MidiMapDialog.vue'
import CompGraphHistory from './engine/CompGraphHistory.js'
import AudioEngine      from './engine/AudioEngine.js'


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
    Grid,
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
      stats:          {},

      settings: {
        author:  '',
        audio:   {input: 'Default', output: 'Default'},
        midi:    {input: '', output: ''},
      },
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

      if (e.ctrlKey || e.metaKey) {
        let match = true

        switch (e.key) {
        case 'a': this.$refs.grid.selectAll(); break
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


    snap() {this.$refs.grid.snap()},
    undo() {this._graph.undo(this.command)},
    redo() {this._graph.redo(this.command)},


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

  Grid(ref="grid", :componentTypes="componentTypes", :graph="graph",
    @cmd="command", @action="action", @msg="message")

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
