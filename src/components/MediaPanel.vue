<script>
import MediaPreview  from './MediaPreview.vue'
import WaveEditor    from './WaveEditor.vue'
import WaveDocEditor from './WaveDocEditor.vue'
import CompFace      from './CompFace.vue'
import panel         from './panelState.js'
import {stemName, isSampDoc} from '../engine/MediaRegistry.js'

// Kinds that get the wave editor rather than a picture: anything you might want
// to hear, cut a piece out of, and export.  A recording is one of these -- it is
// user media like everything else, so it needs no browser of its own.
const AUDIO = new Set(['sample', 'recording'])


// What is selected in the library, at panel size: the wave editor for audio, a
// picture and a fact sheet for everything else, and the component itself for a
// library entry.
export default {
  name:       'MediaPanel',
  components: {MediaPreview, WaveEditor, WaveDocEditor, CompFace},
  emits:      ['msg'],


  // `shown` is what is on screen, which is not always what is selected: an
  // editor with unsaved work in it holds the panel until it has been asked.
  data() {
    return {panel, shown: null, was: null, clip: null, error: null,
      loading: false, backing: false}
  },


  computed: {
    sel()  {return panel.media.sel},
    item() {return this.sel?.item ?? null},
    comp() {return this.sel?.comp ?? null},
    // Not a sample DOCUMENT, which is a page of JSON naming audio rather than
    // audio: handed to the editor as a clip, it tried to decode it and showed
    // nothing (Joseph, 2026-09-23).  It is drawn as a lane would draw it (see
    // MediaPreview).
    audio() {
      return AUDIO.has(this.shown?.kind) && !isSampDoc(this.shown?.path)
    },

    // A wavetable gets an editor of its own, for the same reason a clip does: it
    // is a thing you WORK on, and a picture of one is no use.  BOTH extensions --
    // a `.skwerl-wt` as the descriptions it holds and a `.wav` as one `raw` frame
    // per frame in the table -- because a table is worth editing whichever it
    // arrived as, and saving one writes a document either way (see
    // WaveDocEditor.vue).
    waveDoc() {return this.shown?.kind == 'wavetable'},

    // Whichever editor is up, for the questions the panel asks of one
    editor() {return this.$refs.wave ?? this.$refs.doc},
  },


  watch: {
    // Keyed on the uri, so a selection that moves on while a read is in flight
    // discards it.
    //
    // The editor is asked before the panel lets go of it, and `shown` is what
    // keeps it alive to be asked: the selection has already moved, so keying
    // the editor on that would have Vue tear it down -- and the document with
    // it -- in the render that follows this handler, before the dialog is
    // even answered.  Refusing puts the selection back, and the tree jumps to
    // where it was, which is what cancelling the move means.
    'item.uri': {immediate: true, async handler() {
      if (this.backing) return this.backing = false

      const wave = this.editor

      if (wave?.dirty && !await wave.confirmLeave()) {
        this.backing = true
        panel.media.sel = this.was

        return
      }

      this.was   = this.sel
      this.shown = this.item
      this.load()
    }},

    // The tree's double-click: the transport is here, so it asks rather than
    // reaching for a preview it no longer holds.  The wave editor plays from its
    // own playhead and the preview from the top -- each is its own transport.
    'panel.media.play'() {
      const w = this.$refs.wave
      if (w) return w.playing ? w.stop() : w.play()
      // A frame document has nothing to play: it is shapes, not a signal
      if (this.$refs.doc) return
      this.$refs.preview?.togglePlay()
    },
  },


  methods: {
    async load() {
      this.clip = this.error = null
      if (!this.audio) return

      const item = this.shown
      this.loading = true

      try {
        // The uri, not the bytes.  The editor decides for itself whether the
        // clip is short enough to decode into memory, and reading a twelve
        // hour recording in here to find out would be the very thing it is
        // avoiding (see WaveEditor.seconds).
        this.clip = {name: stemName(item.path), uri: item.uri,
          sec: item.meta?.sec ?? 0}

      } catch (e) {
        if (this.shown?.uri == item.uri) this.error = e.message

      } finally {
        if (this.shown?.uri == item.uri) this.loading = false
      }
    },
  },
}
</script>


<template lang="pug">
.media-panel(v-help)
  .mn-empty(v-if="!shown && !comp") Select an item in the library

  //- A library entry is not media: it is the component, drawn inert -- there is
  //- nothing behind it to make its controls live.  Double-click opens it for
  //- editing, the same as double-clicking its row in the tree: the face is what
  //- the entry IS, so it is the thing you reach for.  The catcher sits OVER the
  //- face rather than around it -- `inert` does not dispatch events at all, so
  //- a handler on an ancestor would never hear a press on the face itself.
  .mn-comp(v-else-if="comp")
    CompFace(:key="`${comp.ref.lib}/${comp.ref.name}`", :comp="comp", inert)
    .mn-open(title="Double-click to edit this library component",
      @dblclick="$root.editLibComponent(comp)")

  template(v-else-if="audio")
    .mn-msg(v-if="loading") Loading…
    .mn-msg(v-else-if="error") {{error}}
    WaveEditor(v-else-if="clip", ref="wave", :key="shown.uri", :clip="clip",
      @msg="$emit('msg', $event)")

  //- A frame document is authored here rather than looked at
  WaveDocEditor(v-else-if="waveDoc", ref="doc", :key="shown.uri",
    :item="shown", @msg="$emit('msg', $event)")

  MediaPreview(v-else, ref="preview", :item="shown", transport)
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

  .wave-editor, .wd-editor
    flex 1
    min-width 0

  // The inert face, with a live layer over it to catch the double-click
  .mn-comp
    position relative
    flex 1
    display flex
    min-width 0
    min-height 0

    .mn-open
      position absolute
      inset 0
</style>
