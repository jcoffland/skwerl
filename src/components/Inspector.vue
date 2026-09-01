<script>
import Input        from './Input.vue'
import CompFace     from './CompFace.vue'
import CompControls from './CompControls.vue'
import Markdown     from '../ui/Markdown.vue'
import {SPIKE_RATE} from '../ui/cpuColor.js'
import {helpText}   from '../help/index.js'
import {compHelp}   from './uiElement.js'

// Said in the box rather than left blank: an empty panel reads as a broken one
const NONE = '*Nothing written for this one yet.*'


// What is selected on the grid: the facts on the left, the component's own face
// enlarged beside them, and what the pointer is over explained on the right.  A
// tab of the bottom panel now -- it was the side panel's second tab, a column
// too narrow to show a face in.
//
// It lists no port controls: every one of them is on the face to the right, at
// a size worth reaching for, so a second column of sliders was the same thing
// said twice.  What it does list is the SETTINGS a component declares
// (`controls`, which address config.data) -- those have no port and no face
// element, so this is the only place they can be reached (see CompControls).
//
// The help box is where a component's `help` finally shows: hovering any
// element of the face puts its text here (UIView calls `setHelp`, provided
// below).  It STAYS on the last thing hovered rather than clearing on the way
// out -- reading one means moving the pointer off it, and a box that emptied as
// you left could not be read at all.  Until something is, and whenever the
// selection changes, it explains the component itself.
export default {
  name:       'Inspector',
  components: {Input, CompFace, CompControls, Markdown},
  inject:     {compoundPath: {default: ''}},
  emits:      ['rename', 'msg', 'edit-face'],

  provide() {return {setHelp: el => {this.hovered = el}}},


  props: {
    graph:       {type: Object, default: () => ({components: {}, connections: []})},
    selectedIds: {type: Array,  default: () => []},
  },


  data() {return {resetKey: 0, hovered: null}},


  computed: {
    // The help on show: the hovered element's, or the component's own before
    // anything is.  What has none says so under its OWN name rather than
    // falling back to the component's text, which would read as an answer to
    // the wrong question.
    //
    // `helpText` is looking a file up, so it answers undefined while one is on
    // its way and this fills in when it lands (see src/help/index.js).  Blank
    // rather than "nothing written" in the meantime: the placeholder would
    // flash on every hover.
    help() {
      const el   = this.hovered
      const comp = this.one?.comp
      const text = helpText(el ? el.help : compHelp(comp))

      return {label: el ? el.label : comp?.name ?? this.one?.id,
        text: text === undefined ? '' : text ?? NONE}
    },


    selected() {
      return this.selectedIds
        .map(id => ({id, comp: this.graph.components?.[id],
          cost: this.cost([id]), cpu: this.cpuFor([id])}))
        .filter(x => x.comp)
    },


    // The face is one component's, so several selected leaves nothing to show:
    // picking one of them arbitrarily would be worse than showing none
    one() {return this.selected.length == 1 ? this.selected[0] : null},


    // The same rule the component's own menu uses, asked in one place so the
    // two cannot drift apart (see App.canEditFace)
    canEditFace() {return this.$root.canEditFace(this.one?.comp)},


    // Which of its ports have something on them, by side -- a growing component
    // greys the channels that do not (see engine/grow.js)
    wired() {
      const w = {in: new Set(), out: new Set()}
      const id = this.one?.id
      if (!id) return w

      for (const con of this.graph.connections ?? []) {
        if (con.dstID == id) w.in.add(con.dstPort)
        if (con.srcID == id) w.out.add(con.srcPort)
      }

      return w
    },


    // What the whole selection costs together, once there is more than one of
    // them.  Not the sum of the rows above: what they share is counted once.
    total() {
      return this.selected.length < 2
        ? null : this.cost(this.selected.map(s => s.id))
    },


    totalCPU() {
      return this.selected.length < 2
        ? null : this.cpuFor(this.selected.map(s => s.id))
    },
  },


  methods: {
    // The worker keys these by leaf path, and a compound has no DSP node of its
    // own -- what it costs is what its leaves cost (see voiceStats.js).
    rowsFor(id) {
      const rows = this.$root.voiceStats
      if (!rows) return []

      const full = [this.compoundPath, id].filter(Boolean).join('/')
      if (rows[full]) return [rows[full]]

      const pfx = full + '/'
      return Object.keys(rows).filter(k => k.startsWith(pfx)).map(k => rows[k])
    },


    // Voices and memory for these components.  Buffers are deduped by id, so a
    // sample two Samplers share is counted once however they are selected.
    cost(ids) {
      const rows = ids.flatMap(id => this.rowsFor(id))
      if (!rows.length) return null

      const bufs = new Map()
      let ports  = 0

      for (const r of rows) {
        ports += r.ports
        for (const [id, bytes] of r.bufs) bufs.set(id, bytes)
      }

      let state = 0
      for (const bytes of bufs.values()) state += bytes

      // The widest stands for the group: a compound's leaves can differ, and
      // what a reader wants to know is how wide it gets.
      const wide = rows.reduce((a, b) => b.slots > a.slots ? b : a)
      return {poly: wide.poly, stack: wide.stack, bytes: state + ports}
    },


    // What the engine measured for these, while it is measuring.  A compound's
    // leaves are already charged to the compound upstream, so a path is looked
    // up rather than scanned for -- and a selection is siblings at one level,
    // none of which contains another, so their costs simply add.
    cpuFor(ids) {
      const load = this.$root.cpuLoad
      if (!load) return null

      let us = 0
      let spikes = 0
      let found  = false

      for (const id of ids) {
        const e = load[[this.compoundPath, id].filter(Boolean).join('/')]
        if (!e) continue

        found = true
        us   += e.us
        // A rate, not a count: several components spike as often as the worst
        // of them does, not as often as all of them put together.
        if (spikes < e.spikes) spikes = e.spikes
      }

      return found ? {us, spikes} : null
    },


    // Share of one audio block, which is what predicts a dropout -- not share
    // of the engine's total, which moves whenever anything else in the patch
    // does.  The microseconds are there because a share alone cannot be
    // compared against a reading taken at another buffer size.
    cpuText(c) {
      const pct = 100 * c.us / this.$root.blockUS
      return `${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}% ` +
        `(${c.us.toFixed(0)}µs)`
    },


    // Always rendered, so the row cannot change shape as a component starts and
    // stops spiking.  Highlighted only once it is enough of them to mean
    // something -- the same rate the ring flashes at.
    spikeText(c) {return `${(100 * c.spikes).toFixed(0)}% spikes`},
    spiking(c)   {return SPIKE_RATE <= c.spikes},


    voiceText(c) {
      const n = c.poly * c.stack
      return 1 < c.stack ? `${n} (${c.poly} x ${c.stack} stacked)` : `${n}`
    },


    byteText(n) {
      if (n < 1024)        return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
      return `${(n / (1024 * 1024)).toFixed(1)} MiB`
    },


    rename(oldId, newId) {
      newId = String(newId ?? '').trim()
      if (newId == oldId) return

      if (!newId || this.graph.components[newId]) {
        if (newId) this.$emit('msg', `Name "${newId}" already in use`)
        this.resetKey++            // revert the input to the current id
        return
      }

      this.$emit('rename', {oldId, newId})
    },
  },


  // Another component's face carries none of this one's elements, so what was
  // hovered is gone: back to explaining the component
  watch: {'one.id'() {this.hovered = null}},
}
</script>


<template lang="pug">
.inspector(@contextmenu.prevent="")
  .in-data
    .in-empty(v-if="!selected.length") No selection
    .in-item(v-for="s in selected", :key="s.id")
      .in-row
        span.in-label Type
        span.in-value {{s.comp.type}}
      .in-row
        span.in-label Name
        Input.in-name(:key="`${s.id}:${resetKey}`", :modelValue="s.id",
          @change="rename(s.id, $event)")
      .in-row(v-if="s.cost")
        span.in-label Voices
        span.in-value {{voiceText(s.cost)}}
      .in-row(v-if="s.cost")
        span.in-label Memory
        span.in-value {{byteText(s.cost.bytes)}}
      .in-row(v-if="s.cpu")
        span.in-label CPU
        span.in-value {{cpuText(s.cpu)}}
        span.in-spike(:class="{on: spiking(s.cpu)}") {{spikeText(s.cpu)}}

      //- What the component keeps in `data`: a button's text, a step size
      CompControls(v-if="one", :id="s.id", :comp="s.comp", settingsOnly)

    .in-item(v-if="total || totalCPU")
      .in-row(v-if="total")
        span.in-label Selection
        span.in-value {{byteText(total.bytes)}}
      .in-row(v-if="totalCPU")
        span.in-label CPU
        span.in-value {{cpuText(totalCPU)}}
        span.in-spike(:class="{on: spiking(totalCPU)}") {{spikeText(totalCPU)}}

  //- One component's face, enlarged.  Keyed by id so switching selection builds
  //- a fresh face rather than re-pointing the old one's controls.
  .in-face(v-if="one")
    CompFace(:key="one.id", :id="one.id", :comp="one.comp", :wired="wired")
    //- This face IS what the editor lays out, so laying it out is reached from
    //- the corner of it rather than from the panel's (see App.editClassFace)
    .in-edit-face(v-if="canEditFace", title="Lay out this component`s face",
      @click="$emit('edit-face', {id: one.id, comp: one.comp})") Edit

  .in-help(v-if="one")
    .in-help-title {{help.label}}
    Markdown(:text="help.text", soft)
</template>


<style lang="stylus">
.inspector
  flex 1
  display flex
  min-height 0
  min-width 0

  // The face's own column, so the button sits in its corner and not over the
  // help beside it
  .in-face
    flex 1
    display flex
    min-width 0
    min-height 0
    position relative

    .in-edit-face
      position absolute
      top 4px
      right 6px
      z-index 2
      padding 1px 8px
      font-size 8pt
      color #aaa
      border 1px solid #3a3a3a
      border-radius 3px
      background #1a1a1a
      cursor pointer
      user-select none

      &:hover
        color #fff
        border-color #4a9eff

  .in-data
    width 260px
    flex none
    overflow auto
    padding 8px 10px
    border-right 1px solid #2a2a2a

    .in-empty
      color #666
      font-size 9pt
      padding 12px 0

    .in-item
      margin-bottom 12px
      padding-bottom 10px
      border-bottom 1px solid #2a2a2a

      .in-row
        display flex
        align-items center
        gap 8px
        margin-bottom 4px

        .in-label
          width 72px
          font-size 8pt
          color #888
          text-transform uppercase

        .in-value
          font-size 10pt
          color #ddd

        .in-spike
          margin-left auto
          font-size 8pt
          color #666

          &.on
            color #ffcc33

        .in-name
          flex 1
          text-align left
          color #ddd
          background #000
          border 1px solid #3a3a3a
          border-radius 3px

  // The Markdown scrolls itself, so the column only has to hold it
  .in-help
    width 260px
    flex none
    display flex
    flex-direction column
    min-height 0
    padding 8px 10px
    border-left 1px solid #2a2a2a
    overflow hidden

    .in-help-title
      flex none
      margin-bottom 4px
      padding-bottom 4px
      border-bottom 1px solid #2a2a2a
      font-size 9pt
      color #ddd
      text-transform capitalize

    .markdown
      padding 0
</style>
