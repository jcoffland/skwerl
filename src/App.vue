<script>
import MenuBar        from './components/MenuBar.vue'
import ModularGrid    from './components/ModularGrid.vue'
import StatusBar      from './components/StatusBar.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import AudioEngine    from './AudioEngine.js'


let connectionEq = (a, b) => {return a[0] == b[0] && a[1] == b[1]}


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
      filename:      'unnamed',
      engine:        null,

      active:        false,
      statusMessage: 'Ready',
      showSettings:  false,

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
        await this.engine.init()

        this.engine.onMessage = this.onMessage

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
      case 'graph':
        this.graph = data
        this.$nextTick(() => this.$refs.grid.fitToView())
        break
      }
    },


    async toggleAudio() {
      if (this.active) this.engine.stop()
      else this.engine.play()

      this.active = !this.active
      this.setStatusMessage(
        `Audio engine ${this.active ? 'started' : 'stopped'}`)
    },


    newProject() {
      if (confirm('Create new project? Unsaved changes will be lost.')) {
        this.graph = {components: [], connections: []}
        this.setStatusMessage('New project created')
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
              this.setStatusMessage(`Opened ${file.name}`)

            } catch (error) {
              this.setStatusMessage(`Error loading project: ${error.message}`)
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

      this.setStatusMessage('Project saved')
    },


    loadProject(project) {
      this.graph.components  = {}
      this.graph.connections = []
      if (project.settings)
        this.settings = {...this.settings, ...project.settings}

      this.engine.load(project)
    },


    openSettings() {this.showSettings = true},


    updateSettings(newSettings) {
      this.settings = {...this.settings, ...newSettings}
      this.setStatusMessage('Settings updated')
    },


    command(cmd, data) {
      this.engine.sendCommand(cmd, data)
      // TODO add to history
    },


    addComponent(id, component) {
      this.graph.components[id] = component
      // TODO: Implement actual component addition
    },


    removeComponent(id) {
      delete this.graph.components[id]

      this.graph.connections = this.graph.connections.filter(
        conn => !(conn[0].startsWith(`${id}.`) || conn[1].startsWith(`${id}.`)))
      // TODO: Implement actual component removal
    },


    updateComponent(id, updates) {
      const component = this.graph.components[id]
      if (component) Object.assign(component, updates)
      // TODO: Implement actual component update
    },


    haveConnection(con) {
      return this.graph.connections.some(c => connectionEq(con, c))
    },


    addConnection(con) {
      // TODO check for cycles in the graph

      if (!this.haveConnection(con)) {
        this.command('add-conn', con)
        this.graph.connections.push(con)
      }
    },


    removeConnection(con) {
      this.graph.connections =
        this.graph.connections.filter(c => connectionEq(con, c))
      this.command('del-con', con)
    },


    setStatusMessage(message) {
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

  ModularGrid(ref="grid", :components="graph.components",
    :connections="graph.connections", @add-component="addComponent",
    @remove-component="removeComponent", @update-component="updateComponent",
    @add-connection="addConnection", @remove-connection="removeConnection",
    @status-message="setStatusMessage")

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
