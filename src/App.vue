<script>
import MenuBar        from './components/MenuBar.vue'
import ModularGrid    from './components/ModularGrid.vue'
import StatusBar      from './components/StatusBar.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import AudioEngine    from './AudioEngine.js'


const deepRaw = o => JSON.parse(JSON.stringify(o))


const connectedTo = (con, id) => {
  return con[0].startsWith(`${id}.`) || con[1].startsWith(`${id}.`)
}


const connectionEq = (a, b) => {return a[0] == b[0] && a[1] == b[1]}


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

      graph: {
       components:  [],
       connections: [],
      },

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
        this.engine = new AudioEngine()
        this.componentTypes = this.engine.components
        await this.engine.init()
        this.engine.onMessage = this.onMessage
        this.reset()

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


    onMessage(event) {
      const {type, data} = event.data

      switch (type) {
      case 'reset':
        this.graph.components  = {}
        this.graph.connections = []
        break

      case 'add-comp':
        this.graph.components[data.id] = data.config
        break

      case 'del-comp':
        const id = data
        delete this.graph.components[id]
        this.graph.connections =
          this.graph.connections.filter(con => !connectedTo(con, id))
        break

      case 'add-con':
        this.graph.connections.push(data)
        break

      case 'del-con':
        this.graph.connections =
          this.graph.connections.filter(c => !connectionEq(data, c))
        break

      case 'loaded':
        this.$nextTick(() => this.$refs.grid.fitToView())
        break
      }
    },


    async toggleAudio() {
      if (this.active) this.engine.stop()
      else this.engine.play()

      this.active = !this.active
      this.setMessage(`Audio engine ${this.active ? 'started' : 'stopped'}`)
    },


    reset() {
      this.filename = 'unnamed'
      this.loadProject({components: {}, connections: []})
    },


    newProject() {
      if (confirm('Create new project? Unsaved changes will be lost.')) {
        this.reset()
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
  }
}
</script>

<template lang="pug">
.app
  MenuBar(:active="active", @toggle-audio="toggleAudio",
    @new-project="newProject", @open-project="openProject",
    @save-project="saveProject", @open-settings="openSettings",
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
