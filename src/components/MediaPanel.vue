<script>
import MediaPreview from './MediaPreview.vue'
import WaveEditor   from './WaveEditor.vue'
import CompFace     from './CompFace.vue'
import panel        from './panelState.js'
import registry, {stemName} from '../engine/MediaRegistry.js'

// Kinds that get the wave editor rather than a picture: anything you might want
// to hear, cut a piece out of, and export.  A recording is one of these -- it is
// user media like everything else, so it needs no browser of its own.
const AUDIO = new Set(['sample', 'recording'])


// What is selected in the library, at panel size: the wave editor for audio, a
// picture and a fact sheet for everything else, and the component itself for a
// library entry.
export default {
  name:       'MediaPanel',
  components: {MediaPreview, WaveEditor, CompFace},
  emits:      ['msg'],


  data() {return {panel, clip: null, error: null, loading: false}},


  computed: {
    sel()  {return panel.media.sel},
    item() {return this.sel?.item ?? null},
    comp() {return this.sel?.comp ?? null},
    audio() {return AUDIO.has(this.item?.kind)},
  },


  watch: {
    // Keyed on the uri, so a selection that moves on while a read is in flight
    // discards it
    'item.uri': {immediate: true, handler() {this.load()}},

    // The tree's double-click: the transport is here, so it asks rather than
    // reaching for a preview it no longer holds.  The wave editor plays from its
    // own playhead and the preview from the top -- each is its own transport.
    'panel.media.play'() {
      const w = this.$refs.wave
      if (w) return w.playing ? w.stop() : w.play()
      this.$refs.preview?.togglePlay()
    },
  },


  methods: {
    async load() {
      this.clip = this.error = null
      if (!this.audio) return

      const item = this.item
      this.loading = true

      try {
        const bytes = await registry.bytes(item.uri)
        if (this.item?.uri != item.uri) return

        // `sec` is what the wave editor refuses to decode an hour of audio on.
        // A recording knows its own length; a sample file does not say.
        this.clip = {name: stemName(item.path), sec: item.meta?.sec ?? 0,
          blob: new Blob([bytes])}

      } catch (e) {
        if (this.item?.uri == item.uri) this.error = e.message

      } finally {
        if (this.item?.uri == item.uri) this.loading = false
      }
    },
  },
}
</script>


<template lang="pug">
.media-panel
  .mn-empty(v-if="!item && !comp") Select an item in the library

  //- A library entry is not media: it is the component, drawn inert -- there is
  //- nothing behind it to make its controls live
  CompFace(v-else-if="comp", :key="`${comp.ref.lib}/${comp.ref.name}`",
    :comp="comp", inert)

  template(v-else-if="audio")
    .mn-msg(v-if="loading") Loading…
    .mn-msg(v-else-if="error") {{error}}
    WaveEditor(v-else-if="clip", ref="wave", :key="item.uri", :clip="clip",
      @msg="$emit('msg', $event)")

  MediaPreview(v-else, ref="preview", :item="item", transport)
</template>


<style lang="stylus">
.media-panel
  flex 1
  display flex
  min-height 0
  min-width 0
  padding 6px 10px

  .mn-empty, .mn-msg
    margin auto
    color #666
    font-size 9pt

  .wave-editor
    flex 1
    min-width 0
</style>
