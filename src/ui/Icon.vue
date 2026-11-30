<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {hasIcon} from '../icons.js'


export default {
  name: 'Icon',
  props: {ui: {type: Object, default: {}}},


  computed: {
    name() {return this.ui.icon},
    comp() {return `${this.name}Icon`},


    // Whether nothing is registered under that name, in which case it is a Font
    // Awesome class instead.
    //
    // Asked of the icon registry rather than of Vue: `resolveDynamicComponent`
    // may only be called inside a render or setup, and a computed is neither
    // when something else invalidates it -- which is what picking an icon does.
    //
    // Computed, not settled once in `mounted`: the name changes under a live
    // element, and an instance that decided it was Font Awesome on the way in
    // went on drawing an `fa-` class that matches nothing, so a picked icon
    // only appeared after a reload.
    isFA() {return !hasIcon(this.name)},
  },
}
</script>


<template lang="pug">
.ui-icon.fa(v-if="isFA", :class="`fa-${name}`")
component.ui-icon(v-else, :is="comp")
</template>


<style lang="stylus" scoped>
</style>