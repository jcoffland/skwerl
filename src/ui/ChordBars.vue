<script>
import elBox   from './elBox.js'
import BarGrid from './BarGrid.vue'
import {elValue, elDataPath} from '../components/uiElement.js'
import {LO, HI, SPAN, semisAt, barsOf, PRESETS, PRESET_NAMES}
  from '../algo/harmony.js'

const NAMES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7']

// The face of the Harmonizer: one bar per semitone from the note being sung,
// its height that note's level in the chord.  The pitch is the bar's POSITION,
// so unlike a Chord Maker column there is nothing to choose between two lanes
// -- a bar is on or it is not, and how far up says how loud.
//
// Drawn on the same grid as everything else that drags a row of values (see
// BarGrid.vue), so the drag, the preview and the undo entry are all shared.
export default {
  name:       'ChordBars',
  panel:      true,
  panelIcon:  'fa-sliders',
  components: {BarGrid},
  mixins:     [elBox],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    presets() {return PRESET_NAMES},
    data()    {return elValue(this.comp, this.ui) ?? {}},
    cols()    {return SPAN},
    vals() {return barsOf(this.data)},

    // How many notes are in the chord.  Every one is another grain pipeline,
    // so the count is what the cost is read off (see algo/harmony.js).
    on() {return this.vals.filter(v => 0 < v).length},
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
  },


  methods: {
    draw() {this.$refs.grid?.redraw()},


    // Where this element keeps what it draws (see elDataPath)
    at() {return [...elDataPath(this.comp, this.ui), 'notes']},


    // A sparse bag rather than a dense array: a chord is a handful of notes
    // out of 37, and the stored shape should say so
    bagOf(vals) {
      const bag = {}
      vals.forEach((v, i) => {if (0 < v) bag[i] = v})
      return bag
    },


    // Live audio while dragging: worker only, no undo entry
    preview(vals) {
      this.$root.engine.previewEdit(this.compID,
        [['set', this.at(), this.bagOf(vals)]], this.port)
    },


    onPreview(vals) {this.preview(vals)},


    // The one write path: a drag, a preset and Clear differ in where the bag
    // comes from and in nothing else, so they undo the same way
    setNotes(bag, desc) {
      this.$root.command('edit', {
        id: this.compID, port: this.port,
        patch:   [['set', this.at(), bag]],
        inverse: [['set', this.at(), this.data.notes ?? {}]],
        desc,
      })
    },


    onCommit(vals) {this.setNotes(this.bagOf(vals), 'set chord')},


    // The select is a menu rather than a value -- nothing here is "the current
    // preset" once a bar has been dragged -- so it goes back to its prompt
    applyPreset(e) {
      const name = e.target.value
      e.target.value = ''
      if (name) this.setNotes(PRESETS[name](), `chord: ${name}`)
    },


    clear() {
      if (this.on) this.setNotes({}, 'clear chord')
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel() {this.preview(barsOf(this.data))},


    renderScene(ctx, w, h, drag) {
      const vals = drag ?? this.vals
      const bw   = w / SPAN
      const pad  = 3 <= bw ? 1 : 0
      const barW = Math.max(1, bw - pad * 2)

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Octave lines, and the unison brighter than either: those are the three
      // places a chord is built outward from
      for (let s = LO; s <= HI; s += 12) {
        const x = Math.round((s - LO) * bw) + 0.5
        ctx.strokeStyle = s ? '#3f3f3f' : '#6d6d6d'
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }

      for (let i = 0; i < SPAN; i++) {
        const v = vals[i] ?? 0
        if (!(0 < v)) continue

        const bh = Math.max(1, v * (h - 2))

        // The unison apart from the rest: it is the singer, not a harmony
        ctx.fillStyle = semisAt(i) ? '#4a9eff' : '#7ee08a'
        ctx.fillRect(i * bw + pad, h - bh, barW, bh)
        ctx.fillStyle = '#cfe6ff'
        ctx.fillRect(i * bw + pad, h - bh, barW, Math.min(2, bh))
      }

      // Degree names, once a bar is wide enough to hold one
      if (bw < 11) return

      ctx.font         = '8px sans-serif'
      ctx.textAlign    = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillStyle    = '#8a8a8a'

      for (let i = 0; i < SPAN; i++) {
        const s = semisAt(i)
        ctx.fillText(NAMES[((s % 12) + 12) % 12], i * bw + bw / 2, h - 1)
      }
    },
  },
}
</script>


<template lang="pug">
//- The grid IS the root, with no box of its own around it: `el-stack` -- what
//- keeps a face element from being centred at its content size -- only reaches
//- a DIRECT child of the box (see base.styl)
BarGrid(ref="grid", :cols="cols", :vals="vals", :fill="0", :range="[0, 1]",
  :render="renderScene",
  @preview="onPreview", @commit="onCommit", @cancel="onCancel")
  //- Native controls, as every other BarGrid toolbar is: the bar styles
    those, and a styled Select would be the odd one out
  template(#toolbar)
    select(value="", title="Start from a chord", @change="applyPreset")
      option(value="") Preset…
      option(v-for="p in presets", :value="p") {{p}}
    button(:disabled="!on", title="Take every note out", @click="clear") Clear
    span.bg-sep
    span(:title="`${on} note${on == 1 ? '' : 's'} in the chord`") {{on}}
</template>


<style lang="stylus" scoped>
// A toolbar button with nothing to act on.  Local, because the shared bar
// (BarGrid) has no disabled state of its own and this is the only one.  Named
// off `.bar-grid` so it still outweighs the bar's own `cursor` on a button.
.bar-grid button:disabled
  opacity 0.4
  cursor default
</style>
