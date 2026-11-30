<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog     from './Dialog.vue'
import {http}     from '../engine/server.js'
import {sharesOf, unpublish, linkOf} from '../engine/share.js'
import {sizeText} from '../engine/mediaTree.js'


// What the account holds against its quota (see docs/Storage.md, The server):
// every blob a library entry, a saved version, a share or a backed-up project
// lists, counted once -- and its shares, each a copy, which hold what they
// list until they are taken down
export default {
  name: 'StorageDialog',
  components: {Dialog},


  data() {
    return {usage: null, shares: [], error: null}
  },


  computed: {
    used() {
      const {quota, used} = this.usage ?? {}
      return +quota ? `${sizeText(+used)} of ${sizeText(+quota)}`
        : sizeText(+used || 0)
    },
  },


  methods: {
    async open() {
      this.load()
      return await this.$refs.dialog.open()
    },


    close() {this.$refs.dialog.close()},


    async load() {
      this.error = null

      try {
        ;[this.usage, this.shares] = await Promise.all([http.get('/usage'),
          sharesOf()])
      } catch (e) {this.error = e.message}
    },


    when: t => new Date(t).toLocaleString(),


    async copy(s) {
      await navigator.clipboard.writeText(linkOf(s.code))
      this.$root.message('Link copied')
    },


    async drop(s) {
      if (!await this.$root.confirm({title: 'Unpublish', label: 'Unpublish',
        message: `Take “${s.name}” down?  Its link stops working; remixes ` +
          'of it stay.'})) return

      try {
        await unpublish(s.code)
        await this.load()
      } catch (e) {this.error = e.message}
    },
  }
}
</script>


<template lang="pug">
Dialog.storage-dialog(ref="dialog", v-help, icon="database", title="Storage")
  .sd-error(v-if="error") {{error}}

  template(v-else-if="usage")
    .sd-used
      span Used: {{used}}
      progress(v-if="+usage.quota", :value="+usage.used",
        :max="+usage.quota")

    table(v-if="shares.length")
      tbody
        tr
          th Shared
          th
          th
        tr(v-for="s in shares", :key="s.code")
          td {{s.name}}
          td {{when(s.created)}}
          td
            button(title="Copy its link", @click="copy(s)")
              .fa.fa-link
            button(title="Take it down", @click="drop(s)")
              .fa.fa-trash

  .sd-loading(v-else) Loading…

  template(#footer)
    button.accept-button(@click="close()")
      .fa.fa-check
      label Ok
</template>


<style lang="stylus">
.storage-dialog .dialog-content
  display flex
  flex-direction column
  gap 1em
  min-width 30em

  .sd-used
    display flex
    flex-direction column
    gap 0.5em

    progress
      width 100%

  table
    border-collapse collapse

    th, td
      padding 0.25em 0.75em
      text-align left
</style>
