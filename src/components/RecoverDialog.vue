<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog   from './Dialog.vue'
import registry from '../engine/MediaRegistry.js'
import {taken, accountScratch, copyScratch} from '../engine/scratch.js'


// What was being worked on that no tab has open (see docs/Storage.md,
// Scratch): a tab closed on unsaved work, a project left in another browser
// window -- and, signed in, the account's from another browser, copied here
// when picked.  Picked, it is opened as it was, undo and all; kept 30 days.
export default {
  name: 'RecoverDialog',
  components: {Dialog},


  data() {
    return {list: null, picked: null}
  },


  methods: {
    // -> the scratch id picked, or null
    async open(except) {
      this.list   = null
      this.picked = null
      this.load(except)
      await this.$refs.dialog.open()
      return this.picked
    },


    async load(except) {
      const [tabs, here, there] = await Promise.all([taken(),
        registry.store('user').scratches(), accountScratch()])
      this.list = [...here.filter(s => s.id != except && !tabs.has(s.id)),
        ...there].sort((a, b) => b.touched - a.touched)
    },


    when: t => new Date(t).toLocaleString(),


    async pick(s) {
      try {this.picked = s.account ? await copyScratch(s.id) : s.id}
      catch (e) {
        return this.$root.alert({title: 'Recover',
          message: `Could not fetch “${s.name}”: ${e.message}`})
      }
      this.$refs.dialog.close()
    },


    async drop(s) {
      if (!await this.$root.confirm({title: 'Delete', label: 'Delete',
        message: `Delete the unsaved work on “${s.name}”?`})) return

      await registry.store('user').dropScratch(s.id)
      this.list = this.list.filter(x => x != s)
    },
  }
}
</script>


<template lang="pug">
Dialog.recover-dialog(ref="dialog", v-help, icon="life-ring", title="Recover")
  p(v-if="list && !list.length") Nothing to recover.

  table(v-else-if="list")
    tbody
      tr(v-for="s in list", :key="s.id")
        td.rd-name
          a(@click="pick(s)") {{s.name || 'Untitled'}}
          span(v-if="s.modified")  (unsaved)
          span(v-if="s.account")  (from another browser)
        td {{when(s.touched)}}
        td
          button(v-if="!s.account", title="Delete this work",
            @click="drop(s)")
            .fa.fa-trash

  p(v-else) Loading…
</template>


<style lang="stylus">
.recover-dialog .dialog-content
  min-width 30em

  table
    border-collapse collapse

    td
      padding 0.25em 0.75em

  .rd-name a
    cursor pointer
    text-decoration underline
</style>
