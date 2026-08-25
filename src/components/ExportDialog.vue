<script>
import Dialog   from './Dialog.vue'
import registry from '../engine/MediaRegistry.js'

// Where a clip is going, in what shape, and under what name.  One question
// rather than three: saving to the library and writing a file are the same
// decision made two ways, and splitting them left "Export" meaning something
// different depending on whether anything happened to be selected.
//
// The library is the default because it is where a sample is usually wanted --
// a file on disk is for getting it out of Skwerl.  The library only holds WAV,
// so choosing it settles the format, which is said rather than silently
// ignoring what was picked.
export default {
  name:       'ExportDialog',
  components: {Dialog},


  data() {
    return {fmts: [], fmt: 'wav', dest: 'lib', part: 'all', name: '',
      paths: [], hasSel: false, accepted: false}
  },


  computed: {
    toLib() {return this.dest == 'lib'},
    valid() {return !this.toLib || !!this.name.trim()},


    // The select shows a slot only while the name still names it
    existing() {
      const name = this.name.trim()
      return this.paths.includes(name) ? name : ''
    },
  },


  methods: {
    // Resolves with {dest, fmt, whole, name}, or null if it was dismissed
    async open({fmts, fmt, hasSel, name = ''}) {
      this.fmts     = fmts
      this.fmt      = fmt
      this.hasSel   = hasSel
      this.name     = name
      this.part     = 'all'
      this.accepted = false
      this.paths    = (await registry.list({source: 'user', kind: 'sample'}))
        .map(i => i.path).sort((a, b) => a.localeCompare(b))

      this.$nextTick(() => this.$refs.input?.select())
      await this.$refs.dialog.open()
      if (!this.accepted || !this.valid) return null

      return {dest: this.dest, fmt: this.toLib ? 'wav' : this.fmt,
        whole: this.part == 'all', name: this.name.trim()}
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
Dialog.export-dialog(ref="dialog", icon="floppy-o", title="Save Audio")
  .setting-group
    label To
    select(v-model="dest")
      option(value="lib") The sample library
      option(value="disk") A file on disk

  .setting-group
    label Range
    select(v-model="part")
      option(value="all") The whole clip
      option(value="sel", :disabled="!hasSel") The selection

  template(v-if="toLib")
    .setting-group(v-if="paths.length")
      label Replace
      select(:value="existing", @change="name = $event.target.value")
        option(value="") — New —
        option(v-for="p in paths", :key="p", :value="p") {{p}}

    .setting-group
      label Name
      input(ref="input", type="text", v-model="name", spellcheck="false",
        @keyup.enter="close(true)")

  .setting-group(v-else)
    label Format
    select(v-model="fmt")
      option(v-for="f in fmts", :key="f.id", :value="f.id")
        | {{f.label}} (.{{f.ext}})

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="!valid", @click="close(true)")
      .fa(:class="toLib ? 'fa-floppy-o' : 'fa-download'")
      label {{toLib ? 'Save' : 'Export'}}
</template>


<style lang="stylus">
.export-dialog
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
