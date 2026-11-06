<script>
import Dialog   from './Dialog.vue'
import registry from '../engine/MediaRegistry.js'
import {taken}  from '../engine/scratch.js'


// What was being worked on that no tab has open (see docs/Storage.md,
// Scratch): a tab closed on unsaved work, a project left in another browser
// window.  Picked, it is opened as it was, undo and all; kept 30 days.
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
      const tabs = await taken()
      this.list  = (await registry.store('user').scratches())
        .filter(s => s.id != except && !tabs.has(s.id))
    },


    when: t => new Date(t).toLocaleString(),


    pick(s) {
      this.picked = s.id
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
          a(@click="pick(s)") {{s.name}}
          span(v-if="s.modified")  (unsaved)
        td {{when(s.touched)}}
        td
          button(title="Delete this work", @click="drop(s)")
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
