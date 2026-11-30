<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import BarGrid     from './BarGrid.vue'
import NumberField from './NumberField.vue'
import Select      from '../components/Select.vue'
import editHost    from './editHost.js'
import {plain}  from './banks.js'
import {paintSeq, viewOf, LABELS} from './nesView.js'
import {RANGE, REST, MAX_STEPS, ARP_MODES, PITCH_MODES}
  from '../algo/nesInst.js'

const MODES = {arp: ARP_MODES, pitch: PITCH_MODES}
const LENGTH = {min: 0, max: MAX_STEPS, step: 1}
const MODE_TITLES = {
  arp:   'Offset the note, name one, or step from the last',
  pitch: 'Add each step to the period, or set the offset',
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// One of an NES instrument's sequences in its panel: the steps as bars, with
// the length and, for the arpeggio and pitch, the mode.  The loop and release
// points are tabs on top of the bars, always there while there are steps: a
// point that is set is bright, on its line, and drags; one that is not is dim,
// at the start (the loop) or the end (the release), and a drag or a click sets
// it where it lands.  A right-click clears one.  The tabs take the pointer only
// where they are, so the bars draw everywhere else.  Stored from 0, -1 for
// none.
//
// A drag is an audition until it lands, and its undo puts back the steps as
// they were when it STARTED (see ui/editHost.js).
export default {
  name:       'NesSeqRow',
  components: {BarGrid, NumberField, Select},
  mixins:     [editHost],


  props: {
    compID: {type: String},
    port:   {type: String},     // the element an edit names (see editHost)
    name:   {type: String, required: true},
    seq:    {type: Object, default: null},
    at:     {type: Array, required: true},    // the sequence's edit path
    step:   {type: Number, default: -1},      // the step playing
  },


  computed: {
    label()  {return LABELS[this.name]},
    steps()  {return this.seq?.steps ?? []},
    cols()   {return Math.max(1, this.steps.length)},
    range()  {return viewOf(this.name, this.seq)},
    modes()  {return MODES[this.name]},
    modeTitle() {return MODE_TITLES[this.name]},
    length() {return LENGTH},
    vals()   {return this.steps.length ? [...this.steps] : [REST[this.name]]},

    // The sequence as drawn: a point on its way somewhere, where it is
    shown() {
      const m = this.mark
      return m ? {...this.seq, [m.key]: m.at} : this.seq
    },

    // The tabs, where their lines are, as a fraction: on the point where it
    // is set, else dim at the start or the end
    marks() {
      const len = this.steps.length, s = this.shown
      if (!len) return []

      return [['loop', 'L', 0, 0], ['release', 'R', len - 1, 1]]
        .map(([key, letter, rest, end]) => {
          const on = 0 <= s?.[key] && s[key] < len
          const at = on ? s[key] : rest
          return {key, letter, on, at, x: (at + end) / this.cols, title: on
            ? `Drag to move the ${key} point; right-click to clear it`
            : `Drag or click to set the ${key} point`}
        })
    },
  },


  watch: {
    step()  {this.$refs.grid?.redraw()},
    mark()  {this.$refs.grid?.redraw()},
    seq: {handler() {this.$refs.grid?.redraw()}, deep: true},
  },


  // The length a drag on its field is at, and the point a drag on its tab,
  // `{key, at}`, until they land
  data() {return {dragLen: null, mark: null}},


  // Not reactive: the steps a running drag started from
  created() {this.start = null},


  methods: {
    render(ctx, w, h, drag) {
      paintSeq(ctx, this.name, this.shown, w, h,
        {at: this.step, cols: this.cols, vals: drag && this.whole(drag)})
    },


    // The bars as steps: whole, and inside what the sequence can hold
    whole(vals) {
      const [lo, hi] = RANGE[this.name]
      return vals.map(v => clamp(Math.round(v), lo, hi))
    },


    set(key, value, desc) {
      this.hostEdit([['set', [...this.at, key], value]],
        [['set', [...this.at, key], plain(this.seq?.[key])]], desc)
    },


    onPreview(vals) {
      this.start ??= plain(this.steps)
      this.hostPreview([['set', [...this.at, 'steps'], this.whole(vals)]])
    },


    onCommit(vals) {
      const was = this.start ?? plain(this.steps)
      this.start = null

      this.hostEdit([['set', [...this.at, 'steps'], this.whole(vals)]],
        [['set', [...this.at, 'steps'], was]], `draw ${this.label}`)
    },


    onCancel() {
      if (this.start)
        this.hostPreview([['set', [...this.at, 'steps'], this.start]])
      this.start = null
    },


    // A longer sequence repeats its last step into the new ones; a loop or a
    // release point the new length no longer holds goes with what was cut
    setLength(v) {
      this.dragLen = null
      const n = clamp(Math.round(v) || 0, 0, MAX_STEPS)
      const s = this.steps
      if (n == s.length) return

      const fill   = s.length ? s[s.length - 1] : REST[this.name]
      const steps  = Array.from({length: n},
        (_, i) => i < s.length ? s[i] : fill)
      const inside = i => i < n ? i : -1
      const was    = plain(this.seq)

      this.hostEdit(
        [['set', this.at, {...was, steps, loop: inside(was?.loop ?? -1),
          release: inside(was?.release ?? -1)}]],
        [['set', this.at, was]], `${this.label} length`)
    },


    // --- The tabs ---------------------------------------------------------
    // A right press clears the point; a left one drags it -- from where it is,
    // or from where a dim one rests -- heard as it goes, landing as one step
    // from where it started, so a click on a dim one sets it there
    onMarkDown(m, e) {
      e.preventDefault()
      e.stopPropagation()
      if (e.button == 2) {
        if (m.on) this.set(m.key, -1, `${this.label} ${m.key} off`)
        return
      }
      if (e.button != 0) return

      e.target.setPointerCapture(e.pointerId)
      this.mark = {key: m.key, at: m.at, was: this.seq?.[m.key] ?? -1}
      if (!m.on) this.hostPreview([['set', [...this.at, m.key], m.at]])
    },


    // The loop's line is before its step and the release's after it, so a
    // tab lands on the boundary nearest the pointer
    onMarkMove(e) {
      const m = this.mark
      if (!m) return

      const r  = this.$refs.plot.getBoundingClientRect()
      const x  = (e.clientX - r.left) / r.width * this.cols
      const at = clamp(Math.round(x) - (m.key == 'loop' ? 0 : 1), 0,
        this.steps.length - 1)
      if (at == m.at) return

      this.mark = {...m, at}
      this.hostPreview([['set', [...this.at, m.key], at]])
    },


    onMarkUp() {
      const m = this.mark
      this.mark = null
      if (!m || m.at == m.was) return

      this.hostEdit([['set', [...this.at, m.key], m.at]],
        [['set', [...this.at, m.key], m.was]], `${this.label} ${m.key}`)
    },
  },
}
</script>


<template lang="pug">
.nes-row
  .nr-head
    span.nr-name {{label}}
    label(title="How many steps: 0 leaves the sequence out") n
    NumberField.nr-num(:modelValue="dragLen ?? steps.length", :spec="length",
      format="uint", title="How many steps: 0 leaves the sequence out",
      @input="dragLen = $event", @change="setLength")
    Select.nr-mode(v-if="modes", :modelValue="seq?.mode ?? modes[0]",
      :choices="modes", :title="modeTitle",
      @change="set('mode', $event, `${label} mode`)")
  .nr-plot(ref="plot")
    BarGrid.nr-grid(ref="grid", :cols="cols", :vals="vals", :fill="0",
      :range="range", :render="render",
      @preview="onPreview", @commit="onCommit", @cancel="onCancel")
    .nr-mark(v-for="m in marks", :key="m.key", :class="[m.key, {off: !m.on}]",
      :style="{left: `${m.x * 100}%`}", :title="m.title",
      @pointerdown="onMarkDown(m, $event)", @pointermove="onMarkMove",
      @pointerup="onMarkUp", @pointercancel="onMarkUp",
      @contextmenu.prevent) {{m.letter}}
</template>


<style lang="stylus">
.nes-row
  display flex
  min-height 0
  border-bottom 1px solid #2a2a2a

  .nr-head
    flex none
    display flex
    align-items center
    gap 4px
    width 190px
    padding 2px 6px
    font-size 11px
    color #9ab

  // One width for every row's, so the lengths line up in a column and the
  // modes after them
  .nr-name
    flex none
    width 56px
    color #cde
    font-weight bold

  .nr-mode
    width 74px
    height 20px

  .nr-num
    width 30px
    height 20px

    &.input, .input
      padding 0 3px

  .nr-plot
    position relative
    flex 1
    display flex
    min-width 0

  .nr-grid
    flex 1
    min-width 0

  // On top of its line: the loop's to the right of it, the release's to the
  // left, as the lines are drawn
  .nr-mark
    position absolute
    top 0
    width 11px
    height 11px
    font-size 8px
    line-height 11px
    text-align center
    color #000
    border-radius 0 0 3px 3px
    cursor ew-resize
    touch-action none
    user-select none

    &.loop
      background #4ade80

    &.release
      background #f59e0b
      transform translateX(-100%)

    // Not set: where it would start, waiting
    &.off
      opacity 0.35
</style>
