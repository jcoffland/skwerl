<script>
import Dialog     from './Dialog.vue'
import libraries  from '../engine/Libraries.js'


// Pick the library and slot to publish a compound to.  The slot may be an
// existing component (replaced) or a new name.  Defaults to the component's
// source slot when it has one.
export default {
  name:       'SaveLibDialog',
  components: {Dialog},


  data() {
    return {
      libs:     [],
      lib:      '',   // '' selects "new library"
      newLib:   '',
      name:     '',
      slots:    [],   // component names in the selected library
      accepted: false,
    }
  },


  computed: {
    creating() {return !this.lib},
    target()   {return (this.creating ? this.newLib : this.lib).trim()},
    exists()   {return this.slots.includes(this.name.trim())},


    // A new library can't shadow a read-only one from here -- that's what
    // opening the library file does.
    taken() {
      return this.creating && !!this.target && libraries.has(this.target) &&
        !this.libs.some(l => l.name == this.target)
    },


    valid() {return !!this.target && !!this.name.trim() && !this.taken},
  },


  watch: {
    lib() {this.updateSlots()},
  },


  methods: {
    // Read from the library on open, not from a computed: `libraries` is a
    // plain module singleton, so a computed over it would cache and go stale
    // after a publish.
    updateSlots() {
      this.slots =
        Object.keys(libraries.libs[this.lib]?.components || {}).sort()
    },


    async open(ref, name, libs) {
      this.libs     = libs
      this.lib      = (ref && libs.some(l => l.name == ref.lib)) ?
        ref.lib : (libs[0]?.name ?? '')
      this.newLib   = ''
      this.name     = ref?.name ?? name ?? ''
      this.accepted = false
      this.updateSlots()

      await this.$refs.dialog.open()
      if (!this.accepted || !this.valid) return null

      return {lib: this.target, name: this.name.trim(), create: this.creating}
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
Dialog.save-lib-dialog(ref="dialog", icon="save", title="Save to Library")
  .setting-group
    label Library
    select(v-model="lib")
      option(v-for="l in libs", :key="l.name", :value="l.name") {{l.name}}
      option(value="") — New library —

  .setting-group(v-if="creating")
    label New name
    input(type="text", v-model="newLib", spellcheck="false", placeholder="Library name")

  .setting-group(v-if="slots.length")
    label Replace
    select(:value="exists ? name.trim() : ''",
      @change="name = $event.target.value")
      option(value="") — New component —
      option(v-for="s in slots", :key="s", :value="s") {{s}}

  .setting-group
    label Name
    input(type="text", v-model="name", spellcheck="false")

  .lib-warning(v-if="taken") “{{target}}” is a built-in library
  .lib-warning(v-else-if="exists") Replaces the existing “{{name.trim()}}”

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="!valid", @click="close(true)")
      .fa.fa-check
      label Save
</template>


<style lang="stylus">
.save-lib-dialog
  .dialog-content
    padding 20px

    .setting-group
      display flex
      align-items center
      gap 10px
      margin-bottom 14px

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

    .lib-warning
      color #e0b050
      font-size 9pt

  .accept-button[inert]
    opacity 0.4
</style>
