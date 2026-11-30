<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Input        from './Input.vue'
import CompFace     from './CompFace.vue'
import CompControls from './CompControls.vue'
import SliderCtrl   from '../ui/SliderCtrl.vue'
import {elCompID}   from './uiElement.js'
import {SPIKE_RATE} from '../ui/cpuColor.js'


// What is selected on the grid: the facts on the left and the component's own
// face enlarged beside them.  A tab of the bottom panel now -- it was the side
// panel's second tab, a column too narrow to show a face in.
//
// It lists no port controls: every one of them is on the face to the right, at
// a size worth reaching for, so a second column of sliders was the same thing
// said twice.  What it does list is the SETTINGS a component declares
// (`controls`, which address config.data) -- those have no port and no face
// element, so this is the only place they can be reached (see CompControls).
//
// The Voices row is the same case in the other direction: a note source's
// polyphony is a value-only input, so the row that REPORTS how wide a component
// runs is where the one that DECIDES it is set.
//
// It had the help box, and does not now: an element explained itself only while
// this tab was the one on show, which left the same knob on the grid, on a
// compound's face and in a panel with nothing to say.  Every element declares
// where its help lives instead, and the panel down the right of the window
// reads it wherever the pointer finds it (see src/help/panel.js).
export default {
  name:       'Inspector',
  components: {Input, CompFace, CompControls, SliderCtrl},
  inject:     {compoundPath: {default: ''}},
  emits:      ['rename', 'msg', 'edit-face'],


  props: {
    graph:       {type: Object, default: () => ({components: {}, connections: []})},
    selectedIds: {type: Array,  default: () => []},
  },


  data() {return {resetKey: 0}},


  computed: {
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
    // Inputs on this component that the plan reads a BLOCK LATE without having
    // been asked to.  A loop has to be cut somewhere or it cannot be ordered at
    // all, and when nothing in it says where, the cut falls wherever the walk
    // came back on itself -- so it is worth saying out loud, because an edit
    // somewhere else can move it (see BufferEngine.implicitBreaks).
    //
    // Keyed by the same path cpuFor resolves, since both come from the worker,
    // where a leaf is named by its whole path.
    breaksFor(id) {
      const path = [this.compoundPath, id].filter(Boolean).join('/')

      // By PREFIX, not by the exact path: a break falls on a LEAF, and the
      // leaves of a compound are inside it -- so selecting the compound has to
      // answer for the wires in it, or a matrix built out of compounds says
      // nothing at the level it is drawn at.
      return (this.$root.graphBreaks ?? [])
        .filter(b => b.dstId == path || b.dstId.startsWith(path + '/'))
        .map(b => ({...b, text: this.breakText(b, path)}))
    },


    // `port <- source`, both relative to where the user is standing: the inner
    // component's name comes along when the break is below the selection, and
    // the source drops the path they already know they are inside.
    breakText(b, path) {
      const base  = this.compoundPath ? this.compoundPath + '/' : ''
      const inner = b.dstId == path ? '' : b.dstId.slice(path.length + 1) + '.'
      const src   = b.srcId.startsWith(base) ? b.srcId.slice(base.length) : b.srcId

      return `${inner}${b.port} \u2190 ${src}`
    },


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


    // The input a note source decides its own polyphony with, if this is one:
    // `port: false`, so no wire and no face element reaches it, and structural,
    // so setting it re-analyzes the graph (see engine/VoiceDomains).
    polyPort(comp) {
      return comp.polySource ? comp.inputs?.voices : null
    },


    // Only where it means anything: a component that renders differently in
    // every voice, or a compound that may contain one.  Pinned, it runs once
    // and every voice hears the same thing.
    canShare(comp) {return comp.perVoice || comp.type == 'compound'},


    // `disabled` and `shared`, the flags every component carries
    setFlag(id, key, end) {
      const start = !!this.graph.components[id][key]
      if (start != end)
        this.$root.command('set-value', {id: this.compID(id), key, start, end})
    },


    // By the path the worker knows it as, as every other control is
    compID(id) {return elCompID(id, this.compoundPath)},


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
}
</script>


<template lang="pug">
.inspector(v-help, @contextmenu.prevent="")
  .in-data
    .in-empty(v-if="!selected.length") No selection
    .in-item(v-for="s in selected", :key="s.id")
      .in-row(v-help="'part.type'")
        span.in-label Type
        span.in-value {{s.comp.type}}
      .in-row(v-help="'part.name'")
        span.in-label Name
        Input.in-name(:key="`${s.id}:${resetKey}`", :modelValue="s.id",
          @change="rename(s.id, $event)")
      .in-row(v-help="'part.active'")
        span.in-label Active
        input.in-check(type="checkbox", :checked="!s.comp.disabled",
          @change="setFlag(s.id, 'disabled', !$event.target.checked)")
      .in-row(v-if="s.cost || polyPort(s.comp)", v-help="'part.voices'")
        span.in-label Voices
        SliderCtrl(v-if="polyPort(s.comp)", :compID="compID(s.id)",
          port="voices", :comp="s.comp", :config="polyPort(s.comp)")
        span.in-value(v-else) {{voiceText(s.cost)}}
      .in-row(v-if="canShare(s.comp)", v-help="'part.one-voice'")
        span.in-label One voice
        input.in-check(type="checkbox", :checked="!!s.comp.shared",
          @change="setFlag(s.id, 'shared', $event.target.checked)")
      .in-row(v-if="s.cost", v-help="'part.memory'")
        span.in-label Memory
        span.in-value {{byteText(s.cost.bytes)}}
      .in-row(v-if="s.cpu", v-help="'part.cpu'")
        span.in-label CPU
        span.in-value {{cpuText(s.cpu)}}
        span.in-spike(:class="{on: spiking(s.cpu)}") {{spikeText(s.cpu)}}

      //- One row per input the plan had to break a loop on.  Named rather than
      //- counted: which wire pays for the cut is the whole of what is
      //- surprising about it (see Inspector.breaksFor).
      .in-row.in-break(v-for="b in breaksFor(s.id)",
        :key="`brk:${b.dstId}.${b.port}`", v-help="'part.break'")
        span.in-label Delayed
        span.in-value {{b.text}}

      //- What the component keeps in `data`: a button's text, a step size
      CompControls(v-if="one", :id="s.id", :comp="s.comp", settingsOnly)

    .in-item(v-if="total || totalCPU", v-help="'part.selection'")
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
    //- the corner of it rather than from the panel's (see App.editClassFace).
    //- The pencil, and the button, a Comment's editor carries: both open what
    //- is under them for editing (see src/base.styl)
    .corner-btn(v-if="canEditFace", v-help="'tool.edit-face'",
      title="Lay out this component`s face",
      @click="$emit('edit-face', {id: one.id, comp: one.comp})")
      .fa.fa-pencil
</template>


<style lang="stylus">
.inspector
  flex 1
  display flex
  min-height 0
  min-width 0

  input
    text-align left

  // The face's own column, so the button sits in its corner and not over the
  // help beside it
  .in-face
    flex 1
    display flex
    min-width 0
    min-height 0
    position relative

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

        .in-check
          margin 0
          accent-color #cf0f76

        .in-spike
          margin-left auto
          font-size 8pt
          color #666

          &.on
            color #ffcc33

      // A cut the patch did not ask for.  Amber rather than red: the loop runs,
      // it just runs a block late somewhere nobody chose (see BlockDelay).
      &.in-break .in-value
        color #ffcc33

        .in-name
          flex 1
          text-align left
          color #ddd
          background #000
          border 1px solid #3a3a3a
          border-radius 3px
</style>
