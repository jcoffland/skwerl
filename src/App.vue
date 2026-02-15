<script>
import MenuBar          from './components/MenuBar.vue'
import ModularGrid      from './components/ModularGrid.vue'
import StatusBar        from './components/StatusBar.vue'
import SettingsDialog   from './components/SettingsDialog.vue'
import CompGraphHistory from './CompGraphHistory.js'
import AudioEngine      from './AudioEngine.js'


const deepRaw = o => {
  if (o !== undefined) return JSON.parse(JSON.stringify(o))
}


export default {
  name: 'App',

  components: {
    MenuBar,
    ModularGrid,
    StatusBar,
    SettingsDialog
  },

  data() {
    return {
      filename:       'unnamed',
      engine:         null,

      active:         false,
      statusMessage:  'Ready',
      showSettings:   false,
      componentTypes: [],
      graph:          {components: {}, connections: []},
      undoState:      {canUndo: false, canRedo: false},

      settings: {
        gridSize:   80,
        snapToGrid: true,
        theme:      'dark'
      }
    }
  },


  mounted() {this.init()},


  methods: {
    async init() {
      try {
        this._graph = new CompGraphHistory(this.graph)
        this._graph.addListener((cmd, data) => {
          //console.log('Engine -> App', cmd, data)

          if (cmd == 'end-load')
            this.$nextTick(() => this.$refs.grid.fitToView())

          this.undoState = this._graph.undoState
        })

        this.engine = new AudioEngine()
        this.componentTypes = this.engine.components
        await this.engine.init()
        this.engine.onCommand = (cmd, data) => {
          //console.log('App -> Engine', cmd, data)
          this._graph.command(cmd, data)
        }

        try {
          const midi = await navigator.requestMIDIAccess()
          for (const input of midi.inputs.values())
            input.onmidimessage = e => this.engine.sendMIDI(e.data)

        } catch (e) {
          console.error('MIDI denied:', e)
        }

      } catch (error) {
        console.error('Failed to initialize engine:', error)
      }
    },


    async toggleAudio() {
      if (this.active) this.engine.stop()
      else this.engine.play()

      this.active = !this.active
      this.setMessage(`Audio engine ${this.active ? 'started' : 'stopped'}`)
    },


    newProject() {
      if (confirm('Create new project? Unsaved changes will be lost.')) {
        this.filename = 'unnamed'
        this.loadProject({components: {}, connections: []})
        this.setMessage('New project created')
      }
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
              this.setMessage(`Opened ${file.name}`)

            } catch (err) {
              this.setMessage(`Error loading project: ${err.message}`)
            }
          }
          reader.readAsText(file)
        }
      }

      input.click()
    },


    saveProject() {
      const project = {
        version:     '1.0',
        components:  this.graph.components,
        connections: this.graph.connections,
        settings:    this.settings
      }

      const data = JSON.stringify(project, null, 2)
      const blob = new File([data], this.filename, {type: 'application/json'})
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = this.filename
      a.click()
      URL.revokeObjectURL(url)

      this.setMessage('Project saved')
    },


    loadProject(project) {
      if (project.settings)
        this.settings = {...this.settings, ...project.settings}

      this.command('load', project)
    },


    openSettings() {this.showSettings = true},


    updateSettings(newSettings) {
      this.settings = {...this.settings, ...newSettings}
      this.setMessage('Settings updated')
    },


    command(cmd, data) {this.engine.sendCommand(cmd, deepRaw(data))},


    setMessage(message) {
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
      default: throw `Unknown action ${action}`
      }
    }
  }
}
</script>

<template lang="pug">
.app
  MenuBar(:active="active", :undoState="undoState", @action="action",
    :filename="filename")

  ModularGrid(ref="grid", :componentTypes="componentTypes",
    :graph="graph", @cmd="command", @msg="setMessage")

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
