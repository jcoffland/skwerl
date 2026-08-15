<script>
import Dialog   from './Dialog.vue'
import registry from '../engine/MediaRegistry.js'


// Name a project, or a component's own data, on its way into the user's
// library.  Picking one of the existing items aims the write at that slot --
// the registry is what asks before it replaces it (see MediaRegistry.put).
export default {
  name:       'SaveMediaDialog',
  components: {Dialog},


  data() {
    return {title: '', label: 'Name', name: '', paths: [], accepted: false}
  },


  computed: {
    valid() {return !!this.name.trim()},


    // The select shows a slot only while the name still names it
    existing() {
      const name = this.name.trim()
      return this.paths.includes(name) ? name : ''
    },
  },


  methods: {
    // Resolves with the name to save under, or null if it was dismissed
    async open({kind, title = 'Save to Library', label = 'Name', name = ''}) {
      this.title    = title
      this.label    = label
      this.name     = name
      this.accepted = false
      this.paths    = (await registry.list({source: 'user', kind}))
        .map(i => i.path).sort((a, b) => a.localeCompare(b))

      this.$nextTick(() => this.$refs.input?.select())
      await this.$refs.dialog.open()

      return this.accepted && this.valid ? this.name.trim() : null
    },


    close(accept = false) {
      if (accept && !this.valid) return
      this.accepted = accept
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog.save-media-dialog(ref="dialog", icon="book", :title="title")
  .setting-group(v-if="paths.length")
    label Replace
    select(:value="existing", @change="name = $event.target.value")
      option(value="") — New —
      option(v-for="p in paths", :key="p", :value="p") {{p}}

  .setting-group
    label {{label}}
    input(ref="input", type="text", v-model="name", spellcheck="false",
      @keyup.enter="close(true)")

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="!valid", @click="close(true)")
      .fa.fa-check
      label Save
</template>


<style lang="stylus">
.save-media-dialog
  max-width 420px

  .setting-group
    display flex
    align-items center
    gap 10px
    margin-bottom 14px

    &:last-child
      margin-bottom 0

    label
      width 70px
      color #aaa

    select, input
      flex 1
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      border-radius 3px
      padding 4px 6px
</style>
