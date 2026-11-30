<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import NoteEditor      from './NoteEditor.vue'
import elBox    from '../../elBox.js'
import elemLeaf from '../../elemLeaf.js'
import noteDraw from './noteDraw.js'
import editHost from '../../editHost.js'
import FaceFrame    from '../../FaceFrame.vue'
import MediaGallery from '../../../components/MediaGallery.vue'
import {midiPattern} from '../../../engine/mediaDrop.js'
import {parse, stemName} from '../../../engine/MediaRegistry.js'


// The `pianoroll` face element: the pattern fitted to whatever box it is given
// -- and, in a PANEL, the editor instead (see ui/kinds/note/NoteEditor.vue).
//
// Drawn in a panel or not, rather than big or small (elBox's `roomy`, which is
// how a Beat Seq decides): the editor is the panel's, so a grid cell dragged
// wide stays the picture it was.  The test is exact -- a `panelHost` is
// provided by every panel and by nothing else -- where a size threshold is a
// guess, and it is what makes a COMPOUND work: a compound can have no panel
// file of its own, so its panel is the generic one, and the element it puts in
// it is this (see panels/index.js).
//
// On a face it sits in the frame every file-playing face has: the banks and the
// folder over it, the name of the pattern drawn under it (see ui/FaceFrame.vue).
export default {
  name:       'NoteFace',
  panel:      true,

  // Two toolbar rows and a roll under them: 64px of chrome, and a roll worth
  // looking at is an octave or so of rows under it.  Below this the panel
  // SCROLLS rather than clipping the editor, which is what it did at every
  // height -- the body's child is absolutely placed, so nothing inside can
  // push it taller (see PanelStack.floor).
  panelMin:   180,
  panelIcon:  'fa-music',
  components: {NoteEditor, FaceFrame, MediaGallery},
  mixins:     [elBox, elemLeaf, noteDraw, editHost],
  inject:     {panelHost: {default: null}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.pattern port
    ui:     {type: Object, default: {}},
    // Declared so the generic element title (see UIView) stays off the root:
    // one native tooltip over the whole canvas can't name what it points at
    title:  {type: String},
  },


  data() {return {browsing: false}},


  computed: {
    inPanel() {return !!this.panelHost},
    editor()  {return NoteEditor},
    place()   {return 'midi'},
  },


  methods: {
    // A MIDI file dropped from the library (see UIView), or opened from the
    // folder, replaces the bank drawn -- named for the file
    async onMediaDrop(uri) {
      try {
        const pat = await midiPattern(uri, this.barBeats)
        this.loadPattern(pat, uri, 'load MIDI')

      } catch (e) {
        this.$root.message(`Could not load MIDI: ${e.message}`)
      }
    },


    loadPattern(pat, uri, desc) {
      const path = this.patPath
      const name = stemName(parse(uri).path)
      this.hostEdit([['set', path, {...pat, name}]],
        [['set', path, this.pattern]], desc)
    },


    onPick(files) {
      this.browsing = false
      if (files[0]) this.onMediaDrop(files[0].uri)
    },
  },
}
</script>


<template lang="pug">
.piano-roll.el-stack(:title="inPanel ? null : 'Click to edit'")
  component(v-if="inPanel", :is="editor", :compID="compID", :comp="comp",
    :el="ui", :head="playhead", :headBank="playBank")
  FaceFrame(v-else-if="banked", :count="banks.length", :shown="onShow",
    :playing="playBank", :name="pattern.name ?? ''",
    :browse="compID ? 'Open from the library' : ''", @bank="setBank",
    @open="browsing = true")
    canvas(ref="canvas")
  canvas(v-else, ref="canvas")
  MediaGallery(v-if="browsing", :place="place", @pick="onPick",
    @close="browsing = false")
</template>


<style lang="stylus">
.piano-roll
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  overflow hidden
  background var(--editor-bg)

  canvas
    flex 1
    min-height 0
    height 100%
    width 100%
    display block
    cursor pointer                  // it is a preview: click to edit
</style>
