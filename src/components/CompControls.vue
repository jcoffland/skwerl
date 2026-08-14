<script>
import SliderCtrl from '../ui/SliderCtrl.vue'
import SelectCtrl from '../ui/SelectCtrl.vue'
import ButtonCtrl from '../ui/ButtonCtrl.vue'
import {isPortEl, elCompID, elPort, elConfig} from './uiElement.js'


// What an inspector row inherits from the face element: its presentation and its
// spec overrides, but not its binding or its place on the face.
const ctrlUI = el => {
  const {input, output, state, ref, ui, l, r, t, b, w, h, units, ...rest} = el
  return rest
}


// The inspector's generic view of one component's controls: a labelled row per
// control, laid out the same for every component -- sliders where the face has
// knobs.  A control is anything that carries a value, found the same way for
// every component:
//
//  - each face element resolving to one (a compound's face controls are proxies
//    onto its internals, so they resolve like any other element)
//  - any remaining input with a value, which a class component may expose as a
//    bare port with no control of its own (a loop range, say)
//  - the settings a component declares in `controls`, which live in config.data
//    and are written with the undoable `edit` command
//
// Everything but the data settings is driven through the real ctrls, so
// modulation, typing and MIDI keep working.
export default {
  name:       'CompControls',
  components: {SliderCtrl, SelectCtrl, ButtonCtrl},
  inject:     {compoundPath: {default: ''}},


  props: {
    id:   {type: String},
    comp: {type: Object},
  },


  computed: {
    // Address the worker by full path, as a face control does
    compID() {
      return [this.compoundPath, this.id].filter(Boolean).join('/')
    },


    controls() {
      const out  = []
      const seen = new Set()

      for (const el of this.comp.ui || []) {
        if (isPortEl(el)) continue
        const cfg = elConfig(this.comp, el)
        if (cfg?.value == undefined) continue       // a display, not a control

        const port = elPort(this.comp, el)
        const name = el.input ?? port
        seen.add(name)
        out.push({key: `el:${name}`, cfg, port,
          label:  el.label ?? this.humanize(name),
          compID: elCompID(this.comp, this.id, el, this.compoundPath),
          ui:     this.widget(cfg, el),
          ctrlUI: ctrlUI(el)})
      }

      // Presentation normally rides on the face element; a bare port has none,
      // so how its value reads comes off the port itself.
      for (const [port, cfg] of Object.entries(this.comp.inputs || {})) {
        if (seen.has(port) || cfg.value == undefined) continue
        out.push({key: `in:${port}`, cfg, port, compID: this.compID,
          label: cfg.label ?? this.humanize(port),
          ui:    this.widget(cfg, {}), ctrlUI: {format: cfg.format}})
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
      if (c.ui == 'toggle') return !!raw
      if (c.ui == 'select')
        return typeof c.choices?.[0] == 'number' ? +raw : raw

      const step = c.step || 1
      const val  = Math.round((+raw || 0) / step) * step
      return Math.max(c.min ?? 0, Math.min(c.max ?? Infinity, val))
    },


    setData(c, raw) {
      const val = this.parse(c, raw)
      const cur = this.dataValue(c.path)
      if (val === cur) return

      const path = ['data', ...this.dataPath(c.path)]
      this.$root.command('edit', {id: this.compID,
        patch:   [['set', path, val]],
        inverse: [['set', path, cur]],
        desc:    c.label ?? String(c.path[c.path.length - 1])})
    },
  },
}
</script>


<template lang="pug">
.comp-controls(v-if="controls.length || settings.length")
  .cc-row(v-for="c in controls", :key="c.key")
    span.cc-label {{c.label}}
    SelectCtrl(v-if="c.ui == 'select'", :compID="c.compID", :port="c.port",
      :config="c.cfg", :ui="c.ctrlUI")
    ButtonCtrl(v-else-if="c.ui == 'button'", :compID="c.compID",
      :port="c.port", :config="c.cfg", :ui="c.ctrlUI")
    SliderCtrl(v-else, :compID="c.compID", :port="c.port", :config="c.cfg",
      :ui="c.ctrlUI")

  .cc-row(v-for="(c, i) in settings", :key="`data:${i}`")
    span.cc-label {{c.label}}
    select.cc-select(v-if="c.ui == 'select'", :value="c.value",
      @change="setData(c, $event.target.value)")
      option(v-for="ch in c.choices", :value="ch") {{c.labels?.[ch] ?? ch}}
    input.cc-check(v-else-if="c.ui == 'toggle'", type="checkbox",
      :checked="!!c.value", @change="setData(c, $event.target.checked)")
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

    // Share the widget column with the sliders, without their row height
    .button-ctrl
      flex 1
      height 20px
      min-height 20px

    // The generic layout owns the label column
    .base-ctrl-label
      display none
</style>
