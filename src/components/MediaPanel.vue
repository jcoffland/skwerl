<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import SampleEditor  from '../ui/kinds/sample/SampleEditor.vue'
import WaveDocEditor from './WaveDocEditor.vue'
import SampleDocEditor from '../ui/kinds/sample/SampleDocEditor.vue'
import panel         from './panelState.js'
import registry, {stemName, baseName, isSampleDoc, parse}
  from '../engine/MediaRegistry.js'
import {clipSeconds}  from '../engine/SampleCache.js'
import {EDIT_SECONDS} from '../engine/samplePages.js'


// The library item opened for editing, at panel size, with no project around
// it: the sample document editor for audio and documents alike, the wave
// editor on its own for a clip too long to hold, and the frame editor for a
// wavetable.  Audio is edited in regions everywhere else, so it is here too
// (Joseph, 2026-10-12).  What is merely selected is previewed in the
// library's own column (see LibraryTree.vue).
export default {
  name:       'MediaPanel',
  components: {SampleEditor, WaveDocEditor, SampleDocEditor},
  emits:      ['msg'],


  // `long` is unknown until the container has been read, and nothing is shown
  // until it is: opening the wrong editor first would decode the clip twice
  data() {return {panel, long: null}},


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


  methods: {
    // A stretch of a long clip, written out to be edited in full: opened as the
    // library lists it (see SampleEditor.editPart, MediaRegistry.list).  The
    // clip it came from is asked about first, as anything leaving is.
    async openPart(uri) {
      const {source, kind, path} = parse(uri)
      const rec = await registry.item(uri)

      if (rec) panel.openMedia({...rec, source, kind, path, uri,
        name: baseName(path)})
    },
  },


  watch: {
    // A header read and not a decode (see SampleCache.clipSeconds), else what
    // the library recorded
    'shown.uri': {immediate: true, async handler(uri) {
      this.long = null
      if (!uri || !this.audio) return

      const sec = await clipSeconds(uri) || this.shown.meta?.sec || 0
      if (this.shown?.uri == uri) this.long = EDIT_SECONDS < sec
    }},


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
    template(v-if="audio && long == null")
    SampleEditor(v-else-if="audio && long", ref="editor", :key="shown.uri",
      :clip="clip", @msg="$emit('msg', $event)", @edit-part="openPart")

    SampleDocEditor(v-else-if="doc || audio", ref="editor", :key="shown.uri",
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
