<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import SliderCtrl from '../ui/SliderCtrl.vue'
import SelectCtrl from '../ui/SelectCtrl.vue'
import ButtonCtrl from '../ui/ButtonCtrl.vue'
import editHost   from '../ui/editHost.js'
import {isPortEl, elCompID, elPort, elConfig} from './uiElement.js'


// What an inspector row inherits from the face element: its presentation and its
// spec overrides, but not its binding or its place on the face.
const ctrlUI = el => {
  const {input, output, state, ref, ui, l, r, t, b, w, h, units, ...rest} = el
  return rest
}


// A generic view of one component's controls: a labelled row per control, laid
// out the same for every component -- sliders where the face has knobs.  A
// control is anything that carries a value, found the same way for every
// component:
//
//  - each face element resolving to one (a compound's face carries what its
//    internals publish, so its elements resolve like any other component's)
//  - any remaining input with a value, which a class component may expose as a
//    bare port with no control of its own (a loop range, say)
//  - the settings a component declares in `controls`, which live in config.data
//    and are written with the undoable `edit` command
//
// Everything but the data settings is driven through the real ctrls, so
// modulation, typing and MIDI keep working.
export default {
  name:       'CompControls',
  mixins:     [editHost],
  components: {SliderCtrl, SelectCtrl, ButtonCtrl},
  inject:     {compoundPath: {default: ''}},


  props: {
    id:   {type: String},
    comp: {type: Object},
    // Only the `controls` settings, which is what the inspector wants: every
    // port control is on the face beside it, at a size worth reaching for, and
    // a second column of sliders would be the same thing said twice
    settingsOnly: {type: Boolean, default: false},
  },


  computed: {
    // Address the worker by full path, as a face control does
    compID() {return elCompID(this.id, this.compoundPath)},


    controls() {
      if (this.settingsOnly) return []

      const out  = []
      const seen = new Set()

      for (const el of this.comp.ui || []) {
        if (isPortEl(el)) continue
        const cfg = elConfig(this.comp, el)
        if (cfg?.value == undefined) continue       // a display, not a control

        const port = elPort(el)
        seen.add(port)
        out.push({key: `el:${port}`, cfg, port,
          label:  el.label ?? this.humanize(port),
          compID: this.compID,
          ui:     this.widget(cfg, el),
          ctrlUI: ctrlUI(el)})
      }

      // A port with no face element of its own still reads off the port: how
      // its value formats lives there (see SPEC_KEYS), and so does its label.
      for (const [port, cfg] of Object.entries(this.comp.inputs || {})) {
        if (seen.has(port) || cfg.value == undefined) continue
        out.push({key: `in:${port}`, cfg, port, compID: this.compID,
          label: cfg.label ?? this.humanize(port),
          ui:    this.widget(cfg, {}), ctrlUI: {}})
      }

      return out
    },


    settings() {
      return (this.comp.controls || []).map(c =>
        ({...c, value: this.dataValue(c.path)}))
    },
  },


  methods: {
    // A port name as a label: 'loopStart' -> 'loop Start', which the row's
    // capitalize renders as 'Loop Start'
    humanize(s) {return s.replace(/([a-z])([A-Z])/g, '$1 $2')},


    // Knobs and number readouts become sliders; a choice or a button keeps its
    // kind -- the layout is generic, not the control
    widget(cfg, el) {
      if (cfg.type == 'enum' || el.ui == 'select') return 'select'
      if (el.ui == 'button')  return 'button'
      return 'slider'
    },


    // A '@key' segment indexes by data[key] -- e.g. the active pattern
    dataPath(path) {
      const d = this.comp.data
      return path.map(k =>
        typeof k == 'string' && k[0] == '@' ? d[k.slice(1)] : k)
    },


    dataValue(path) {
      let o = this.comp.data
      for (const k of this.dataPath(path)) o = o?.[k]
      return o
    },


    // Coerce a widget's string back to the declared type
    parse(c, raw) {
      if (c.ui == 'text')   return String(raw ?? '')
      if (c.ui == 'toggle') return !!raw
      if (c.ui == 'select')
        return typeof c.choices?.[0] == 'number' ? +raw : raw

      const step = c.step || 1
      const val  = Math.round((+raw || 0) / step) * step
      return Math.max(c.min ?? 0, Math.min(c.max ?? Infinity, val))
    },


    // A declared SETTING, not an editor pref: it is what the component is, so
    // it is undoable like any other change to it (see ui/editHost.js)
    setData(c, raw) {
      this.hostEditAt(['data', ...this.dataPath(c.path)], this.parse(c, raw),
        this.dataValue(c.path),
        c.label ?? String(c.path[c.path.length - 1]))
    },
  },
}
</script>


<template lang="pug">
.comp-controls(v-if="controls.length || settings.length")
  .cc-row(v-for="c in controls", :key="c.key")
    span.cc-label {{c.label}}
    SelectCtrl(v-if="c.ui == 'select'", :compID="c.compID", :port="c.port",
      :comp="comp", :config="c.cfg", :ui="c.ctrlUI")
    ButtonCtrl(v-else-if="c.ui == 'button'", :compID="c.compID",
      :port="c.port", :comp="comp", :config="c.cfg", :ui="c.ctrlUI")
    SliderCtrl(v-else, :compID="c.compID", :port="c.port", :comp="comp",
      :config="c.cfg", :ui="c.ctrlUI")

  .cc-row(v-for="(c, i) in settings", :key="`data:${i}`")
    span.cc-label {{c.label}}
    select.cc-select(v-if="c.ui == 'select'", :value="c.value",
      @change="setData(c, $event.target.value)")
      option(v-for="ch in c.choices", :value="ch") {{c.labels?.[ch] ?? ch}}
    input.cc-check(v-else-if="c.ui == 'toggle'", type="checkbox",
      :checked="!!c.value", @change="setData(c, $event.target.checked)")
    input.cc-num(v-else-if="c.ui == 'text'", type="text", :value="c.value",
      :placeholder="c.placeholder", @change="setData(c, $event.target.value)")
    input.cc-num(v-else, type="number", :value="c.value", :min="c.min",
      :max="c.max", :step="c.step ?? 1",
      @change="setData(c, $event.target.value)")
</template>


<style lang="stylus">
.comp-controls
  margin-top 6px

  .cc-row
    display flex
    align-items center
    gap 8px
    margin-bottom 4px

    .cc-label
      width 72px
      flex-shrink 0
      font-size 8pt
      color #888
      text-transform capitalize

    .cc-select, .cc-num
      flex 1
      min-width 0
      height 16px
      font-size 8.5pt
      color #ddd
      background #1c1c1c
      border 1px solid #3a3a3a
      border-radius 3px

    .cc-check
      margin 0
      accent-color #cf0f76

    // Square like every other button, so it keeps its shape in the row
    .button-ctrl
      flex none
      width 22px
      height 22px
      height 20px
      min-height 20px

    // The generic layout owns the label column
    .base-ctrl-label
      display none
</style>
