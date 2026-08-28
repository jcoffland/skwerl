<script>
import elBox   from './elBox.js'
import BarGrid from './BarGrid.vue'
import Select  from '../components/Select.vue'
import {elValue, elDataPath} from '../components/uiElement.js'
import {LANE, LANE_KEYS, LANE_LABELS, defaults, snap, laneVals}
  from '../algo/chord.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The face of the Chord Maker: one column per voice of the stack it sits in,
// on the same grid as the step sequencer (see BarGrid.vue).  A bar grows from
// zero in the pitch lane, so it reads as what it is -- an offset with a sign --
// rather than as a level.
//
// The lane select decides which of the two values a column is showing; both are
// always in force, so switching lanes changes the view and nothing else.  It
// sits on the face as well as in the editor's toolbar, since collapsed the grid
// is a preview and the lane is the only thing saying what it is a preview of.
export default {
  name:       'ChordGrid',
  panel:      true,
  panelIcon:  'fa-sliders',
  components: {BarGrid, Select},
  mixins:     [elBox],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    data()   {return {...defaults(), ...elValue(this.comp, this.ui)}},
    lane()   {return this.data.lane},
    spec()   {return LANE[this.lane] ?? LANE.pitch},
    range()  {return [this.spec.min, this.spec.max]},
    lanes()  {return LANE_KEYS},
    labels() {return LANE_LABELS},


    // How many voices this instance runs across, straight from the analysis --
    // the stack it sits in, and one column without one (see voiceStats)
    cols() {
      return Math.max(1, this.$root.voiceStats?.[this.compID]?.group ?? 1)
    },


    // What is drawn, and what a drag starts from.  Values past the voice count
    // ride along untouched.
    vals() {
      const stored = this.data[this.lane] ?? []
      return [...laneVals(this.data, this.lane, this.cols),
        ...stored.slice(this.cols)]
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
  },


  methods: {
    draw() {this.$refs.grid?.redraw()},


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // Where this element keeps what it draws (see elDataPath)
    at(key) {return [...elDataPath(this.comp, this.ui), key]},


    setData(key, val) {
      if (val === this.data[key]) return
      this.edit([['set', this.at(key), val]],
        [['set', this.at(key), this.data[key]]], 'set ' + key)
    },


    setLane(lane) {this.setData('lane', lane)},


    // Live audio while dragging: worker only, no undo entry
    preview(vals) {
      this.$root.engine.previewEdit(this.compID,
        [['set', this.at(this.lane), vals]], this.port)
    },


    // The grid drags in the lane's own units but off a continuous canvas, so
    // what leaves here is already on the lane's grid -- the worker never sees a
    // half semitone, not even mid-drag.
    snapped(vals) {return vals.map(v => snap(this.lane, v))},


    onPreview(vals) {this.preview(this.snapped(vals))},


    onCommit(vals) {
      const at = this.at(this.lane)
      this.edit([['set', at, this.snapped(vals)]],
        [['set', at, this.data[this.lane] ?? []]],
        'set ' + this.spec.label.toLowerCase())
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel() {this.preview(this.data[this.lane] ?? [])},


    // Where a value sits on the canvas
    y(v, h) {
      const [lo, hi] = this.range
      return h - (v - lo) / (hi - lo) * h
    },


    label(v) {
      if (this.lane != 'pitch') return Math.round(v * 100) + '%'
      return 0 < v ? '+' + v : String(v)
    },


    renderScene(ctx, w, h, drag) {
      const n        = this.cols
      const vals     = drag ? this.snapped(drag) : this.vals
      const [lo, hi] = this.range
      const bw       = w / n
      const pad      = 3 <= bw ? 1 : 0
      const barW     = Math.max(1, bw - pad * 2)
      const zero     = this.y(clamp(0, lo, hi), h)

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Octave lines, so a fifth or an octave can be found without counting
      if (this.lane == 'pitch') {
        ctx.strokeStyle = '#343434'
        ctx.beginPath()

        for (let o = lo; o <= hi; o += 12) {
          if (!o) continue
          const y = Math.round(this.y(o, h)) + 0.5
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
        }

        ctx.stroke()
      }

      // A divider per voice, once they are wide enough to tell apart
      if (4 <= bw) {
        ctx.strokeStyle = '#4d4d4d'
        ctx.beginPath()

        for (let i = 1; i < n; i++) {
          const x = Math.round(i * bw) + 0.5
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)
        }

        ctx.stroke()
      }

      for (let i = 0; i < n; i++) {
        const v = clamp(vals[i] ?? this.spec.fill, lo, hi)
        if (!v) continue

        const y   = this.y(v, h)
        const top = Math.min(y, zero)
        const bh  = Math.max(1, Math.abs(zero - y))

        ctx.fillStyle = '#4a9eff'
        ctx.fillRect(i * bw + pad, top, barW, bh)
        ctx.fillStyle = '#cfe6ff'                  // cap, for readability
        ctx.fillRect(i * bw + pad, 0 < v ? top : top + bh - 2, barW,
          Math.min(2, bh))
      }

      // Zero last, so it reads across the bars that cross it
      ctx.fillStyle = '#666'
      ctx.fillRect(0, Math.round(zero) - 0.5, w, 1)

      // The values themselves, once a column is wide enough to hold one
      if (bw < 22) return

      ctx.font         = '9px sans-serif'
      ctx.textAlign    = 'center'
      ctx.textBaseline = 'middle'

      for (let i = 0; i < n; i++) {
        const v = clamp(vals[i] ?? this.spec.fill, lo, hi)
        const y = this.y(v, h)

        // Just past the bar's tip, or turned back inside it at the very edge --
        // where it is on the bar rather than the background, so it changes ink
        const above  = y < zero
        const out    = above ? y - 7 : y + 7
        const inside = out < 6 || h - 6 < out

        ctx.fillStyle = inside ? '#08182b' : '#bbb'
        ctx.fillText(this.label(v), i * bw + bw / 2,
          inside ? (above ? y + 7 : y - 7) : out)
      }
    },
  },
}
</script>


<template lang="pug">
.chord-grid
  BarGrid(ref="grid", :cols="cols", :vals="vals", :fill="spec.fill",
    :range="range", :render="renderScene",
    @preview="onPreview", @commit="onCommit", @cancel="onCancel")
    //- Native, not the styled Select: the toolbar styles native controls, which
    //- is what every other BarGrid toolbar is built from
    template(#toolbar)
      select(:value="lane", title="Which value the columns show",
        @change="setLane($event.target.value)")
        option(v-for="l in lanes", :value="l") {{labels[l]}}

  //- Its own picker only while the grid has no toolbar to hold one: with room
  //- the BarGrid shows the same select on its bar (see the #toolbar slot above)
  Select.cg-lane(v-if="!roomy", :modelValue="lane", :choices="lanes",
    :labels="labels", @change="setLane")
</template>


<style lang="stylus" scoped>
.chord-grid
  display flex
  flex-direction column
  // `.ui-view > *` centres every face element, which would leave the grid no
  // wider than its content
  align-items stretch
  width 100%
  height 100%
  gap 2px
  overflow hidden

  .cg-lane
    flex none
    height 20px
</style>
