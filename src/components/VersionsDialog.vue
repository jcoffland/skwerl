<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog   from './Dialog.vue'
import registry from '../engine/MediaRegistry.js'


const size = n =>
  1e6 <= n ? `${(n / 1e6).toFixed(1)} MB`
    : 1e3 <= n ? `${Math.round(n / 1e3)} KB` : `${n} B`

// To the second: three saves in one minute are three versions
const when = t => new Date(t).toLocaleString([],
  {dateStyle: 'medium', timeStyle: 'medium'})


// A file's saved versions, newest first, and the one to open.  Resolves to that
// version, or null.  One can be deleted here too, which is final.
//  Opening is the caller's, in whatever edits the file.
// Nothing is put back from here: a version opened is saved over the file, or
// not, as any other work is (Joseph, 2026-09-27).
export default {
  name:       'VersionsDialog',
  components: {Dialog},


  data() {
    return {name: '', versions: [], pick: null, accepted: false}
  },


  methods: {
    size, when,


    // What stands there now heads the list, under the stamp a save over it
    // will keep it by (see MediaRegistry.keep).  `current` is the caller's for
    // what is not a stored file of its own: a library entry.
    async open(uri, name, current) {
      if (current === undefined) {
        const item = await registry.item(uri)
        current = item?.done && {...item, stamp: item.mtime}
      }

      this.uri      = uri
      this.name     = name
      this.versions = [...current ? [{...current, current: true}] : [],
        ...await registry.versions(uri)]
      this.pick     = null
      this.accepted = false

      await this.$refs.dialog.open()

      return this.accepted ? this.pick : null
    },


    async remove() {
      if (!this.pick || this.pick.current) return

      try {await registry.removeVersion(this.uri, this.pick)}
      catch (e) {return this.$root.message(`Could not delete: ${e.message}`)}

      this.versions = this.versions.filter(v => v != this.pick)
      this.pick     = null
    },


    close(accept = false) {
      if (accept && !this.pick) return
      this.accepted = accept
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog.versions-dialog(ref="dialog", icon="history",
  :title="`History of ${name}`")
  .versions-none(v-if="!versions.length") No earlier versions yet: one is kept
    |  each time it is saved.

  .versions-list(v-else)
    .version(v-for="v in versions", :key="v.stamp",
      :class="{picked: pick == v}", @click="pick = v",
      @dblclick="pick = v; close(true)")
      span.version-when {{v.stamp && when(v.stamp)}}
        span.version-current(v-if="v.current")  Current
      span.version-size {{size(v.size)}}

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.cancel-button(:inert="!pick || pick.current", @click="remove")
      .fa.fa-trash
      label Delete

    button.accept-button(:inert="!pick", @click="close(true)")
      .fa.fa-folder-open
      label Open
</template>


<style lang="stylus">
.versions-dialog
  .dialog-content
    padding 12px 20px
    min-width 320px

  .versions-none
    color #888
    padding 8px 0

  .versions-list
    max-height 50vh
    overflow-y auto
    border 1px solid #3a3a3a
    border-radius 3px

  .version
    display flex
    justify-content space-between
    gap 20px
    padding 4px 8px
    cursor pointer

    &:hover
      background #2a2a2a

    &.picked
      background #2d4a6b

  .version-current
    color #9fd

  .version-size
    color #888
    font-variant-numeric tabular-nums
</style>
