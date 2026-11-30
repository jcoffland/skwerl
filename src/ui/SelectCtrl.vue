<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Select from '../components/Select.vue'
import elemLeaf from './elemLeaf.js'
import {elSpec, specChoices} from '../components/uiElement.js'


export default {
  name: 'SelectCtrl',
  ctrl:      true,
  mixins:    [elemLeaf],
  components: {Select},


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},     // for `labelsBy` -- see labels()
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {value: ''}},


  watch: {
    'config.value'(value) {this.value = value}
  },


  computed: {
    spec() {return elSpec(this.config, this.ui)},


    // A face element may offer a subset of the port's choices (see elSpec).  It
    // still sends a real choice, so the port is none the wiser.  A stepped
    // range enumerates its own, which is what a root note picker is.
    choices() {return specChoices(this.spec)},


    // Where it rests with nothing stored: the default the port or the face
    // element says (see elSpec), else the first choice.  It has to be one this
    // element OFFERS -- narrowing the list can leave the port's default
    // outside it, and a select showing a value it cannot list reads as broken.
    defaultChoice() {
      const def = this.spec.default
      return this.choices.includes(def) ? def : this.choices[0]
    },


    // What the values are called: the port's own names for them, which a set
    // brings with it (see engine/enums.js), under this element's remap of them.
    //
    // A port may also say that its labels FOLLOW another port -- `labelsBy`
    // names it and `labelSets` holds one set per value of it.  An EQ band's
    // domain is the case: the same three stored values read Left/Right or
    // Mid/Side depending on the basis the EQ is in, and the stored value must
    // not change meaning when that switch moves.  Read through `leaf`, so it
    // is the same lookup on a compound's face as on a class's.
    labels() {
      const {labels, labelsBy, labelSets} = this.spec
      const by  = labelsBy && this.leaf?.inputs?.[labelsBy]?.value
      const set = by != undefined && labelSets?.[by]

      // A set that FOLLOWS another port wins over a copy on the element.  The
      // face editor bakes the labels it resolved into whatever it writes, so
      // without this a designed face would freeze one basis's names and go on
      // showing them after the switch moved.
      if (set) return {...labels, ...this.ui.labels, ...set}

      return labels || this.ui.labels ? {...labels, ...this.ui.labels} : null
    },


    // ...and what those names stand for, shown in the menu alone (Select.vue).
    // A face three cells wide has room for `LP24` and not for `Low-pass 24dB`,
    // and one without the other is either a control nobody can read or a
    // control that does not fit.
    long() {
      const {long} = this.spec
      return long || this.ui.long ? {...long, ...this.ui.long} : null
    },


    // An element may own the color of its control (see Select.vue)
    style() {return this.ui.color ? {'--sel-color': this.ui.color} : {}},
  },


  mounted() {
    this.value = this.config.value || this.defaultChoice
  },


  methods: {
    onChange(value) {
      const start = this.value
      const end   = value

      if (start != end) {
        const data = {id: this.compID, port: this.port, start, end}
        this.$root.command('set-value', data)
      }
    }
  }
}
</script>

<template lang="pug">
Select(:modelValue="value", :choices="choices", :labels="labels",
  :long="long", :style="style", @change="onChange")
</template>

<style lang="stylus" scoped>
</style>
