<script>
import SampleEditor  from '../ui/kinds/sample/SampleEditor.vue'
import WaveDocEditor from './WaveDocEditor.vue'
import SampleDocEditor from '../ui/kinds/sample/SampleDocEditor.vue'
import panel         from './panelState.js'
import {stemName, isSampleDoc} from '../engine/MediaRegistry.js'


// The library item opened for editing, at panel size, with no project around
// it: the wave editor for audio, the sample document editor for a document and
// the frame editor for a wavetable.  What is merely selected is previewed in
// the library's own column (see LibraryTree.vue).
export default {
  name:       'MediaPanel',
  components: {SampleEditor, WaveDocEditor, SampleDocEditor},
  emits:      ['msg'],


  data() {return {panel}},


  computed: {
    shown() {return panel.media.open},
    doc()   {return isSampleDoc(this.shown?.path)},

    // A sample DOCUMENT is a page of JSON naming audio rather than audio:
    // handed to the wave editor as a clip, it tried to decode it and showed
    // nothing (Joseph, 2026-09-23)
    audio() {return this.shown?.kind != 'wavetable' && !this.doc},

    // The uri, not the bytes.  The editor decides for itself whether the clip
    // is short enough to decode into memory, and reading a twelve hour
    // recording in here to find out would be the very thing it is avoiding
    // (see SampleEditor.seconds).
    clip() {
      const item = this.shown
      return {name: stemName(item.path), uri: item.uri, sec: item.meta?.sec ?? 0}
    },
  },


  watch: {
    // Every editor is asked before the panel lets go of it: the request is
    // settled here rather than where it was made, because only this holds the
    // editor that has to be asked.  Refusing leaves it open.
    async 'panel.media.want'(want) {
      if (!want) return
      panel.media.want = null

      const {item} = want
      if (item && item.uri == this.shown?.uri && !item.version && !this.shown.version)
        return panel.setTab('media')
      if (this.$refs.editor && !await this.$refs.editor.confirmLeave()) return

      panel.media.open = item
      if (item) panel.setTab('media')
    },
  },
}
</script>


<template lang="pug">
.media-panel(v-help)
  template(v-if="shown")
    SampleEditor(v-if="audio", ref="editor", :key="shown.uri", :clip="clip",
      @msg="$emit('msg', $event)")

    SampleDocEditor(v-else-if="doc", ref="editor", :key="shown.uri",
      :item="shown", @msg="$emit('msg', $event)")

    //- A frame document is authored here rather than looked at
    WaveDocEditor(v-else, ref="editor", :key="shown.uri + (shown.version?.stamp ?? '')",
      :item="shown",
      @msg="$emit('msg', $event)", @done="panel.closeMedia()")
</template>


<style lang="stylus">
.media-panel
  flex 1
  display flex
  min-height 0
  min-width 0
  padding 6px 10px

  .wave-editor, .wd-editor, .sd-editor
    flex 1
    min-width 0
</style>
