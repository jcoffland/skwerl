<script>
import MenuBar          from './components/MenuBar.vue'
import Grid             from './components/Grid.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import CompGraphHistory from './engine/CompGraphHistory.js'
import AudioEngine      from './engine/AudioEngine.js'


const deepRaw = o => {
  if (o !== undefined) return JSON.parse(JSON.stringify(o))
}


const serializeProject = (data, indent) => {
  return JSON.stringify(data, (key, value) => {
    return key.startsWith('_') ? undefined : value
  }, indent)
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
      engine:         null,

      global: {
        active:     false,
        filename:   'unnamed',
        modified:   false, // TODO
        undoState:  {canUndo: false, canRedo: false},
        bpm:        120,
        timeSig:    '4/4',
      },

      statusMessage:  'Ready',
      showSettings:   false,
      componentTypes: [],
      graph:          {components: {}, connections: []},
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
      this._graph = new CompGraphHistory(this.graph)
      this._graph.addListener(this.onGraphCommand)
      this._graph.onHistoryChange = this.onGraphHistoryChange

      this.engine = new AudioEngine()
      this.componentTypes = this.engine.components
      await this.engine.init()
      this.engine.onCommand = this.onEngineCommand
      this.engine.onStats   = msg => this.stats.usage = msg.data

      this.restoreProject()
    },


    onGraphCommand(cmd, data) {
      //console.log('Engine -> App', cmd, data)

      switch (cmd) {
      case 'end-load':
        this.$nextTick(() => this.action('snap'))
        this.storeProject()
        this.global.modified = false
        break

      case 'reset': case 'load': break
      default: this.global.modified = true; break
      }
    },


    onGraphHistoryChange() {
      this.global.undoState = this._graph.undoState
      this.storeProject()
    },


    onEngineCommand(cmd, data) {
      //console.log('App -> Engine', cmd, data)
      this._graph.command(cmd, data)
    },


    async toggleAudio() {
      if (this.global.active) this.engine.stop()
      else this.engine.play()

      this.global.active = !this.global.active
      this.message(`Audio engine ${this.global.active ? 'started' : 'stopped'}`)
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
      if (this.global.modified &&
        !confirm('Create new project? Unsaved changes will be lost.')) return

      this.global.filename = 'unnamed'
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
              this.global.filename = file.name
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
        filename: this.global.filename,
        modified: this.global.modified,
      }

      localStorage.setItem('project', serializeProject(data))
    },


    restoreProject() {
      let data = localStorage.getItem('project')
      if (!data) return

      data = JSON.parse(data)
      this.global.filename = data.filename
      this.global.modified = data.modified
      this.loadProject(data.project)
    },


    saveProject() {
      const filename = this.global.filename
      const project  = this.getProject()
      const data = serializeProject(project, 2)
      const blob = new File([data], filename, {type: 'application/json'})
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)

      this.message('Project saved')
    },


    loadProject(project) {
      if (project.settings)
        this.settings = {...this.settings, ...project.settings}

      if (project.history) this._graph.history = project.history
      else this._graph.history = {}
      this.global.undoState = this._graph.undoState

      this.command('load', project)
    },


    openSettings() {this.showSettings = true},


    updateSettings(newSettings) {
      this.settings = {...this.settings, ...newSettings}
      this.message('Settings updated')
    },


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
    clearHistory() {this._graph.clearHistory()},


    action(action, data) {
      switch (action) {
      case 'toggle-audio':  return this.toggleAudio()
      case 'new-project':   return this.newProject()
      case 'open-project':  return this.openProject()
      case 'save-project':  return this.saveProject()
      case 'open-settings': return this.openSettings()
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
  MenuBar(:global="global", @action="action", @msg="message")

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
  touch-action none
</style>
