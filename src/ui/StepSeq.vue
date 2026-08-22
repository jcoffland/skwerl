<script>
import BarGrid      from './BarGrid.vue'
import {DIVISIONS}  from '../engine/MusicalTime.js'
import {elData}     from '../components/uiElement.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// Reusable step-grid editor: a bank of patterns, each `steps` long, carrying
// one 0-1 value array per lane (velocity, length, ...).  The frame, the drag
// and the dialog are BarGrid's; what a column means, and where the values are
// kept, is here.
//
// The host supplies the lanes and owns everything the pattern means; the data
// shape (config.data.patterns / .pattern / .div) is this editor's, and edits go
// through the generic `edit` command, so undo and the worker come for free.
export default {
  name: 'StepSeq',
  components: {BarGrid},
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
    // [{key, label, default, color, cap}]; the first lane gates the rest -- a
    // step with no value there is a rest, and has no length to show
    lanes:  {type: Array, required: true},
    icon:   {type: String, default: 'th'},
    label:  {type: String, default: 'Steps'},
  },


  data() {
    return {
      playhead: 0,                           // 0-1 within the pattern
      mode:     this.lanes[0].key,           // lane being edited
    }
  },


  computed: {
    data() {return elData(this.comp, this.ui)},


    pattern() {
      const d = this.data
      return d.patterns[d.pattern]
    },


    steps() {return clamp(Math.round(this.pattern.steps || 1), 1, MAXSTEPS)},
    lane()  {return this.laneOf(this.mode)},
    divs()  {return DIVISIONS},


    // What a drag starts from: the lane being edited
    laneVals() {return this.pattern[this.mode] ?? []},


    bankLabel() {
      const d = this.data
      return `${d.pattern + 1}/${d.patterns.length}`
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
    lanes()     {this.draw()},
    mode()      {this.draw()},
    playhead()  {this.$refs.grid?.repaint()},   // per-frame: cache + playhead
  },


  mounted() {
    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)
  },


  unmounted() {
    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  methods: {
    onPlayhead(msg) {this.playhead = msg.data},
    draw() {this.$refs.grid?.redraw()},
    noop() {},


    laneOf(key) {return this.lanes.find(l => l.key == key) ?? this.lanes[0]},
    lanePath(key) {
      return ['data', 'patterns', this.data.pattern, key]
    },


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // A lane is written as one whole-array op: values past `steps` are
    // preserved (so shrinking a pattern isn't destructive) and holes filled.
    nextVals(key) {
      const def  = this.laneOf(key).default
      const vals = (this.pattern[key] ?? []).slice()
      for (let i = 0; i < this.steps; i++) vals[i] = vals[i] ?? def
      return vals
    },


    setVals(key, vals, desc) {
      const path = this.lanePath(key)
      this.edit([['set', path, vals]],
        [['set', path, this.pattern[key] ?? []]], desc)
    },


    changed(key, vals) {
      const cur = this.pattern[key] ?? []
      const def = this.laneOf(key).default
      if (vals.length != cur.length) return true
      return vals.some((v, i) => v != (cur[i] ?? def))
    },


    // Live audio while dragging: worker only, no undo entry
    preview(key, vals) {
      this.$root.engine.previewEdit(this.compID,
        [['set', this.lanePath(key), vals]], this.port)
    },


    onPreview(vals) {this.preview(this.mode, vals)},


    onCommit(vals) {
      this.setVals(this.mode, vals,
        'set ' + this.lane.label.toLowerCase())
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel() {this.preview(this.mode, this.laneVals.slice())},


    setSteps(val) {
      const steps = clamp(Math.round(+val || 1), 1, MAXSTEPS)
      const cur   = this.pattern.steps
      if (steps == cur) return
      const path = ['data', 'patterns', this.data.pattern, 'steps']
      this.edit([['set', path, steps]], [['set', path, cur]], 'set steps')
    },


    // Twice as long, the current pattern copied into the new half
    double() {
      const steps = this.steps * 2
      if (MAXSTEPS < steps) return
      const base  = ['data', 'patterns', this.data.pattern]
      const patch = [['set', [...base, 'steps'], steps]]
      const inv   = [['set', [...base, 'steps'], this.pattern.steps]]

      for (const lane of this.lanes) {
        const vals = this.nextVals(lane.key).slice(0, this.steps)
        patch.push(['set', [...base, lane.key], [...vals, ...vals]])
        inv.push(['set', [...base, lane.key], this.pattern[lane.key] ?? []])
      }

      this.edit(patch, inv, 'double steps')
    },


    // Every lane back to its default, over the current steps only
    clear() {
      const patch = []
      const inv   = []

      for (const lane of this.lanes) {
        const vals = this.nextVals(lane.key)
        for (let i = 0; i < this.steps; i++) vals[i] = lane.default
        if (!this.changed(lane.key, vals)) continue
        const path = this.lanePath(lane.key)
        patch.push(['set', path, vals])
        inv.push(['set', path, this.pattern[lane.key] ?? []])
      }

      if (patch.length) this.edit(patch, inv, 'clear pattern')
    },


    // Ports, as opposed to setData's config.data settings
    setValue(port, end) {
      const start = this.comp.inputs[port]?.value
      if (start === end) return
      this.$root.command('set-value', {id: this.compID, port, start, end})
    },


    // Step size settings live in data (they are not modulation targets)
    setData(key, val) {
      const cur = this.data[key]
      if (val == cur) return
      this.edit([['set', ['data', key], val]],
        [['set', ['data', key], cur]], 'set ' + key)
    },


    setBank(i) {
      const d = this.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
    },


    // A new bank is empty on every lane; a duplicate is this one, verbatim
    addBank() {
      const d   = this.data
      const i   = d.patterns.length
      const pat = {steps: this.steps}
      for (const lane of this.lanes) pat[lane.key] = []

      this.edit(
        [['ins', ['data', 'patterns', i], pat],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
    },


    dupBank() {
      const d    = this.data
      const i    = d.patterns.length
      const copy = {steps: this.steps}
      for (const lane of this.lanes)
        copy[lane.key] = (this.pattern[lane.key] ?? []).slice()

      this.edit(
        [['ins', ['data', 'patterns', i], copy],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'duplicate bank')
    },


    delBank() {
      const d = this.data
      if (d.patterns.length <= 1) return
      const i       = d.pattern
      const removed = d.patterns[i]
      const active  = Math.min(i, d.patterns.length - 2)
      this.edit(
        [['del', ['data', 'patterns', i]],
          ['set', ['data', 'pattern'], active]],
        [['ins', ['data', 'patterns', i], removed],
          ['set', ['data', 'pattern'], i]], 'delete bank')
    },


    renderScene(ctx, w, h, drag) {
      const steps = this.steps
      const bw    = w / steps
      const gate  = this.lanes[0]           // the lane that says what sounds

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Shade alternating groups of 4 so the beat reads at any step count
      ctx.fillStyle = '#262626'
      for (let i = 0; i < steps; i += 8) ctx.fillRect(i * bw, 0, 4 * bw, h)

      // A divider per step, and a brighter one per group of 4, each once the
      // steps are wide enough to tell apart; the shading carries denser ones
      if (4 <= bw) this.divisions(ctx, h, bw, 1, 1, '#4d4d4d')
      if (8 <= bw) this.divisions(ctx, h, bw, 4, 4, '#6a6a6a')

      // The lane being edited, over a ghost of the gate lane -- which steps
      // sound at all is context every other lane is read against
      if (this.mode == gate.key) this.bars(ctx, w, h, gate, 1, null, drag)
      else {
        this.bars(ctx, w, h, gate, 0.3, null, drag)
        this.bars(ctx, w, h, this.lane, 1, this.vals(gate.key, drag), drag)
      }

      ctx.strokeStyle = '#444'                // floor, so rests still read
      this.line(ctx, 0, h - 0.5, w, h - 0.5)
    },


    // The current step and the playhead, over the cached bars
    paintHead(ctx, w, h) {
      const bw = w / this.steps
      const x  = this.playhead * w

      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.fillRect(Math.floor(x / bw) * bw, 0, Math.max(1, bw), h)
      ctx.strokeStyle = '#fff'
      this.line(ctx, x, 0, x, h)
    },


    // The values to draw for a lane: the live drag copy while it is the one
    // being dragged, else what is committed
    vals(key, drag) {
      return drag && key == this.mode ? drag : this.pattern[key] ?? []
    },


    // One bar per step, height = value.  `sounds`, when given, is the gate
    // lane's values: a step that rests has nothing to show here.
    bars(ctx, w, h, lane, alpha, sounds, drag) {
      const steps = this.steps
      const bw    = w / steps
      const pad   = 3 <= bw ? 1 : 0
      const barW  = Math.max(1, bw - pad * 2)
      const vals  = this.vals(lane.key, drag)

      ctx.globalAlpha = alpha

      for (let i = 0; i < steps; i++) {
        const v = vals[i] ?? lane.default
        if (!v || (sounds && !sounds[i])) continue
        const x  = i * bw + pad
        const bh = Math.max(1, v * (h - 2))
        ctx.fillStyle = lane.color
        ctx.fillRect(x, h - bh, barW, bh)
        ctx.fillStyle = lane.cap
        ctx.fillRect(x, h - bh, barW, Math.min(2, bh))   // cap for readability
      }

      ctx.globalAlpha = 1
    },


    // Step dividers from `from`, every `every` steps, in one path
    divisions(ctx, h, bw, from, every, color) {
      ctx.strokeStyle = color
      ctx.beginPath()

      for (let i = from; i < this.steps; i += every) {
        const x = Math.round(i * bw) + 0.5   // crisp, whatever the step width
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()
    },


    line(ctx, x0, y0, x1, y1) {
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    },
  },
}
</script>


<template lang="pug">
BarGrid(v-bind="$attrs", ref="grid", :cols="steps", :vals="laneVals",
  :fill="lane.default", :render="renderScene", :overlay="paintHead",
  :icon="icon", :label="label", @preview="onPreview", @commit="onCommit",
  @cancel="onCancel")
  template(#tools)
    slot(name="tools")
    i.fa.fa-eraser(@click="clear", title="Clear the pattern")

  template(#toolbar)
    button(@click="setBank(data.pattern - 1)", title="Previous bank") ‹
    span.ss-bank {{bankLabel}}
    button(@click="setBank(data.pattern + 1)", title="Next bank") ›
    button(@click="addBank", title="Add bank") +
    button(@click="dupBank", title="Duplicate bank") ⧉
    button(@click="delBank", title="Delete bank") ✕
    span.bg-sep
    label.ss-steps(title="Number of steps")
      | Steps
      input(type="number", min="1", max="1024", :value="steps",
        @change="setSteps($event.target.value)", @keydown.stop="noop")
    button(@click="double", title="Double the steps, pattern and all") ×2
    select(:value="data.div", title="Step size, in note values",
      @change="setData('div', $event.target.value)")
      option(v-for="d in divs", :value="d") {{d}}
    select(v-if="comp.inputs.play", :value="comp.inputs.play.value",
      title="What a gate edge starts",
      @change="setValue('play', $event.target.value)")
      option(v-for="m in comp.inputs.play.choices", :value="m") {{m}}
    template(v-if="1 < lanes.length")
      span.bg-sep
      select(:value="mode", title="What a drag edits",
        @change="mode = $event.target.value")
        option(v-for="l in lanes", :value="l.key") {{l.label}}
    span.bg-sep
    span.ss-hint(title="A drag stays on the step it started on") shift = sweep
</template>


<style lang="stylus">
.bar-grid .bg-toolbar
  .ss-steps input
    width 4em

  .ss-bank
    min-width 30px
    text-align center

  .ss-hint
    color #777
    font-size 8pt
    white-space nowrap
</style>
