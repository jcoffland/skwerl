<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import BarGrid       from './BarGrid.vue'
import PanelFile     from './PanelFile.vue'
import mediaHolder   from './mediaHolder.js'
import registry      from '../engine/MediaRegistry.js'
import {elValue}     from '../components/uiElement.js'
import {MODES, defaults, isRandom, spreadValues} from '../algo/spread.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The face of the Voice Spread: one bar per voice, on the same grid as the
// step sequencer (see BarGrid.vue).  A bar grows from zero, so it reads as
// what it is -- an offset with a sign -- rather than as a level.
//
// A fixed mode is a formula over however many voices there are, so the bars
// are computed rather than stored and a voice count change needs no edit.
// Dragging one is what makes the spread free: from then on the values are its
// own, and entries past the current voice count are kept so losing voices and
// getting them back restores what was there.
export default {
  name:       'VoiceSpread',
  panel:      true,
  panelIcon:  'fa-sliders',
  components: {BarGrid, PanelFile},
  mixins:     [mediaHolder],
  mediaKind:  'spread',
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    data() {return elValue(this.comp, this.ui)},

    // An older project has no data subtree; see edit()
    spread() {return {...defaults(), ...this.data}},
    modes() {return MODES},
    random() {return isRandom(this.spread.mode)},
    range() {return this.spread.bipolar ? [-1, 1] : [0, 1]},


    // How many voices this instance runs across, straight from the analysis --
    // the stack it sits in, and one bar without one (see voiceStats)
    cols() {
      return Math.max(1, this.$root.voiceStats?.[this.compID]?.group ?? 1)
    },


    // What is drawn, and what a drag starts from.  Free mode's values past the
    // voice count ride along untouched.
    vals() {
      const stored = this.spread.values ?? []
      return [...spreadValues(this.spread, this.cols),
        ...stored.slice(this.cols)]
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
  },


  methods: {
    draw() {this.$refs.grid?.redraw()},


    // An older project's Voice Spread has no data subtree at all, and a patch
    // cannot write a key inside something that is not there -- so the first
    // edit lays the whole thing down.  Past that it is an ordinary host edit
    // (see ui/editHost.js).
    edit(patch, inverse, desc) {
      if (!this.data) {
        const at = this.dataPath()
        patch   = [['set', at, defaults()], ...patch]
        inverse = [...inverse, ['del', at]]
      }

      this.hostEdit(patch, inverse, desc)
    },


    setData(key, val) {
      if (val === this.spread[key]) return
      const at = [...this.dataPath(), key]
      this.edit([['set', at, val]], [['set', at, this.spread[key]]],
        'set ' + key)
    },


    // The random modes are one draw per voice off this, so a new seed is a new
    // set of values with nothing else moved
    refresh() {this.setData('seed', (this.spread.seed + 1) >>> 0)},


    // Live audio while dragging: worker only, no undo entry.  The mode travels
    // with the values -- left fixed, the worker would go on computing its own.
    preview(vals, mode) {
      const at = this.dataPath()
      this.hostPreview([['set', [...at, 'values'], vals],
        ['set', [...at, 'mode'], mode]])
    },


    onPreview(vals) {this.preview(vals, 'free')},


    // Editing a fixed mode is what makes it free: the bars stop being a formula
    // the moment one of them is moved by hand
    onCommit(vals) {
      const mode  = this.spread.mode
      const at    = this.dataPath()
      const patch = [['set', [...at, 'values'], vals]]
      const inv   = [['set', [...at, 'values'], this.spread.values ?? []]]

      if (mode != 'free') {
        patch.push(['set', [...at, 'mode'], 'free'])
        inv.push(['set', [...at, 'mode'], mode])
      }

      this.edit(patch, inv, 'set spread')
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel() {this.preview(this.spread.values ?? [], this.spread.mode)},


    // What a library spread replaces, with its mode -- or a `.skwerl-seq` one
    // was saved as before spreads had files of their own, a bar where a step
    // would be (see engine/mediaSave.SAVABLE.VoiceSpread)
    async mediaData(uri) {
      let file

      try {file = await registry.json(uri)}
      catch (e) {
        this.$root.message(`Could not read spread: ${e.message}`)
        return null
      }

      const vals = file.values ?? (file.items ?? file.patterns)?.[0]?.vels
      if (!Array.isArray(vals)) {
        this.$root.message('No values in that file')
        return null
      }

      const bipolar = file.bipolar ?? this.spread.bipolar
      const lo      = bipolar ? -1 : 0

      return {mode: file.mode ?? 'free', bipolar, seed: this.spread.seed,
        values: vals.map(v => clamp(+v || 0, lo, 1))}
    },


    // The bars are computed, so what is saved is what is on screen rather than
    // an empty `values` and a formula the other end may not have
    mediaComp() {
      return {type: this.elKind, data: {...this.spread, values: this.vals}}
    },


    renderScene(ctx, w, h, drag) {
      const n        = this.cols
      const vals     = drag ?? this.vals
      const [lo, hi] = this.range
      const bw       = w / n
      const pad      = 3 <= bw ? 1 : 0
      const barW     = Math.max(1, bw - pad * 2)
      const zero     = this.y(0, h)

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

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
        const v = clamp(vals[i] ?? 0, lo, hi)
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
    },


    // Where a value sits on the canvas
    y(v, h) {
      const [lo, hi] = this.range
      return h - (v - lo) / (hi - lo) * h
    },
  },
}
</script>


<template lang="pug">
teleport(to="body")
  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

BarGrid(v-bind="$attrs", ref="grid", :cols="cols", :vals="vals", :fill="0",
  :range="range", :render="renderScene",
  @preview="onPreview", @commit="onCommit", @cancel="onCancel")
  template(#tools)
    PanelFile(openTitle="Open a spread from the library",
      saveTitle="Save this spread to the library",
      @open="browsing = 'open'", @save="saveToLibrary")

  template(#toolbar)
    select(:value="spread.mode", title="How each voice's value is worked out",
      @change="setData('mode', $event.target.value)")
      option(v-for="m in modes", :value="m.key") {{m.label}}
    button(v-if="random", @click="refresh", title="Draw again") ↻
    span.bg-sep
    button(:class="{on: spread.bipolar}", title="Bipolar / unipolar",
      @click="setData('bipolar', !spread.bipolar)") +/-
    span.bg-sep
    span.vs-voices {{cols}} voice{{cols == 1 ? '' : 's'}}
</template>
