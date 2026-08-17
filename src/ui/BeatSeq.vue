<script>
import registry      from '../engine/MediaRegistry.js'
import mediaHolder   from './mediaHolder.js'
import StepSeq       from './StepSeq.vue'
import {DIVISIONS}   from '../engine/MusicalTime.js'
import {elData}      from '../components/uiElement.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// What the grid edits.  Velocity comes first, so it is what gates the rest:
// a step with no velocity is a rest, and a rest has no length.
const LANES = [
  {key: 'vels', label: 'Velocity', default: 0,
    color: '#4a9eff', cap: '#cfe6ff'},
  {key: 'lens', label: 'Length',   default: 1,
    color: '#4ad07a', cap: '#d2f0dd'},
]

// A lane read from a file: anything unreadable falls back to the lane default
const cleanVals = (a, def) => (Array.isArray(a) ? a : [])
  .map(v => Number.isFinite(+v) ? clamp(+v, 0, 1) : def)

// Sanitize a pattern read from a file
const cleanPattern = p => ({
  steps: clamp(Math.round(+p.steps || 1), 1, MAXSTEPS),
  vels:  cleanVals(p.vels, 0),
  lens:  cleanVals(p.lens, 1),
})


// A file's step size; a missing or bogus entry keeps the current setting
const cleanSize = (file, cur) =>
  ({div: DIVISIONS.includes(file.div) ? file.div : cur.div})


// Front-panel adapter for the Beat Seq component: the reusable step grid (see
// StepSeq.vue) plus the library browse/save pair its dialog header carries.
export default {
  name: 'BeatSeq',
  components: {StepSeq},
  mixins:     [mediaHolder],
  mediaKind:  'seq',
  inheritAttrs: false,                       // two roots; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
  },


  computed: {
    data()  {return elData(this.comp, this.ui)},
    lanes() {return LANES},
  },


  methods: {
    // What a library beat replaces (see mediaHolder): every bank and the step
    // size together, since a bank on the wrong grid is not the beat that was
    // saved.  Load, audition and save all go through the library, which is also
    // where getting a file on or off the disk lives.
    async mediaData(uri) {
      let file

      try {file = await registry.json(uri)}
      catch (e) {
        this.$root.message(`Could not read sequence: ${e.message}`)
        return null
      }

      const patterns = file.patterns
      if (!Array.isArray(patterns) || !patterns.length) {
        this.$root.message('No patterns in that file')
        return null
      }

      return {patterns: patterns.map(cleanPattern), pattern: 0,
        ...cleanSize(file, this.data)}
    },
  },
}
</script>


<template lang="pug">
teleport(to="body")
  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

StepSeq(v-bind="$attrs", :compID="compID", :port="port", :comp="comp",
  :config="config", :ui="ui", :lanes="lanes", icon="th",
  :label="comp.name || 'Beat Seq'")
  template(#tools)
    i.fa.fa-folder-open(@click="browsing = true", title="Browse the library")
    i.fa.fa-floppy-o(@click="saveToLibrary", title="Save to the library")
</template>
