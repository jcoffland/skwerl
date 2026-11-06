<script>
import Dialog     from './Dialog.vue'
import registry, {baseName} from '../engine/MediaRegistry.js'
import {usageOf}  from '../engine/share.js'
import {sizeText} from '../engine/mediaTree.js'


// What the account holds against its quota, and what each remix costs of it:
// what it uses of someone else's is held for it, and paid for, until it goes
// (see docs/Storage.md, Sharing).  Deleting one here is deleting the project,
// which the next sync takes to the server, and its refs with it.
export default {
  name: 'StorageDialog',
  components: {Dialog},


  data() {
    return {usage: null, error: null, busy: false}
  },


  computed: {
    used() {
      const {quota, used} = this.usage ?? {}
      return +quota ? `${sizeText(+used)} of ${sizeText(+quota)}`
        : sizeText(+used || 0)
    },

    remixes() {
      return (this.usage?.projects ?? []).map(p => ({id: p.project,
        name: baseName(p.path ?? '').replace(/\.skwerl$/i, ''),
        size: sizeText(+p.size), frees: sizeText(+p.frees)}))
    },
  },


  methods: {
    sizeText,


    async open() {
      this.load()
      return await this.$refs.dialog.open()
    },


    close() {this.$refs.dialog.close()},


    async load() {
      this.error = null

      try {this.usage = await usageOf()}
      catch (e) {this.error = e.message}
    },


    async remove(r) {
      const root = this.$root
      if (!await root.confirm({title: 'Delete Remix', label: 'Delete',
        message: `Delete “${r.name}”?  ${r.frees} of what it uses is ` +
          'held for nothing else of yours, and is let go with it.'})) return

      this.busy = true
      try {
        await registry.remove(`asset:project/${r.id}`)
        await root._sync?.run()
        await this.load()

      } catch (e) {this.error = e.message}
      finally {this.busy = false}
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

    p(v-if="!remixes.length").
      None of your projects is a remix holding something of someone else's.

    template(v-else)
      p.
        What your remixes use of others' is kept for them in your account, and
        counts here.
      table
        tr
          th Remix
          th Uses
          th Frees
          th
        tr(v-for="r in remixes", :key="r.id")
          td {{r.name}}
          td {{r.size}}
          td {{r.frees}}
          td
            button(:disabled="busy", title="Delete this remix",
              @click="remove(r)")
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

    td:nth-child(2), td:nth-child(3), th:nth-child(2), th:nth-child(3)
      text-align right
</style>
