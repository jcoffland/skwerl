<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import XferPlot    from './XferPlot.vue'
import FrameDoc    from './FrameDoc.vue'
import FaceFrame   from './FaceFrame.vue'
import mediaHolder from './mediaHolder.js'
import viewTools   from './panelTools.js'
import stateSub    from './stateSub.js'
import xferBank    from './xferBank.js'
import {parse, stemName} from '../engine/MediaRegistry.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {pubState}  from '../engine/CompoundMap.js'
import {frameCount} from '../engine/frameDoc.js'
import {readTableDoc} from '../engine/wavetableFile.js'


// The `xfer` face element: a distortion's one view of itself.
//
// Which picture that is depends on how the frames are being READ, because the
// two readings have different questions:
//
//  - `series` chains every frame, so the combined curve is the only thing that
//    says what the signal goes through and no single frame resembles it.  The
//    composite, per voice (see XferPlot.vue).
//  - `scan` reads one frame at a time, so the combined curve is just whichever
//    frame `index` landed on -- and what is worth seeing is the TABLE it is
//    sweeping through (see FrameDoc.vue).
//
// A one-frame document is a plain curve either way, so it gets the composite: a
// waterfall of one row has no morph to show, and it would lose the identity
// diagonal and the level band, which are the two things that say whether the
// drive is right.
//
// A switch, plus the one thing that belongs to the ELEMENT rather than to either
// picture: this is where a frame document lives, so it is what a `.skwerl-wt`
// dropped on the component lands on, in whichever mode is showing.  Both halves
// are whole views with their own measuring, subscriptions and drawing; putting a
// waterfall renderer inside the curve plot would have made one file that does two
// things and shares nothing between them.
//
// The documents are BANKS (see audio/Distortion.js).  What is drawn and opened
// into is one of them: in a panel the bank on show, on a face the one PLAYING
// where `bank` is wired.  On a face it sits in the frame every file-playing face
// has: the banks and the folder over it, the document's name under it (see
// ui/FaceFrame.vue).
export default {
  name:       'XferView',
  panel:      true,
  panelIcon:  'fa-bolt',
  mixins:     [mediaHolder, viewTools, stateSub, xferBank],
  mediaKind:  'wavetable',
  // A distortion's tables are a folder of the wavetables, not a kind of their
  // own -- and its `curves` sibling is one row up (see engine/mediaPlaces.js)
  mediaPlace: 'distortion',
  // Not the component's type: the same document is a distortion's curves and an
  // oscillator's frames and belongs to neither (see engine/mediaSave.js)
  mediaType:  'WaveDoc',
  components: {XferPlot, FrameDoc, FaceFrame},
  inject:     {panelHost: {default: null}},
  // Where its tools go on the bar above (see ui/panelTools.js)
  toolKey:    '00:xfer-media',


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  // `playing`: the bank playing, -1 where nothing is wired to `bank`
  data() {return {playing: -1}},


  computed: {
    // The port's own value.  An enum has no live message to read instead: its
    // `_actual` is a choice string and the queue carries numbers (see
    // liveInputs), and nothing can modulate one anyway.
    mode()   {return this.comp?.inputs?.mode?.value ?? 'scan'},
    frames() {return frameCount({frames: elValue(this.comp, this.doc)})},
    view()   {return this.mode == 'scan' && 1 < this.frames ? FrameDoc : XferPlot},


    // The document, which is not where this element points: the element is the
    // component's `curve` state and the frames are the component's own data --
    // the bank drawn's -- so the waterfall half is handed a path to them.  Not
    // named there on a face, whose frame names it.
    doc() {
      return {...this.ui, data: [...this.inBank, 'frames'], index: undefined,
        label: this.onFace ? false : undefined}
    },


    // The banks, and the one drawn (see banks.js)
    bag()    {return elValue(this.comp, this.ui)},
    at()     {return elDataPath(this.comp, this.ui)},
    inBank() {return this.bag?.banks ? ['banks', this.drawn] : []},

    drawn() {
      const p = this.playing
      return this.onFace && this.bag?.banks?.[p] ? p : this.onShow
    },

    // ...which is where a file goes, and what a save writes (see mediaHolder)
    mediaUi() {
      return this.inBank.length ? {...this.ui, data: this.inBank} : this.ui
    },

    name() {return this.banks[this.drawn]?.name ?? ''},

    // Which bank is playing, where the component says (see Distortion.update)
    bankPort()   {return pubState(this.comp, 'bank')},
    subIndexes() {return [this.bankPort?._index]},


    // What the half being shown is handed.  The waterfall reads the document;
    // the composite reads the state message this element carries.
    forView() {
      return this.view == FrameDoc ? this.doc
        : {...this.ui, frames: [...this.inBank, 'frames']}
    },


    // The library pair.  On the toolbar above in a PANEL, and drawn in the
    // corner of the view itself on the face, where there is no toolbar -- the
    // same folder a wavetable and a sample plot carry there (see Wavetable3D,
    // SampleFace).  One gallery either way, and it AUDITIONS: a document is
    // heard in the patch as the selection moves and put back if nothing is
    // picked (see ui/mediaHolder.js).
    onFace() {return !this.panelHost},


    tools() {
      if (!this.compID || this.onFace) return []

      return [
        // First on the bar, ahead of Undo and Redo, wherever this view is
        // drawn -- the leading run is reserved for it (see ui/PanelTools.vue).
        // No separator: it opens the bar rather than closing it.
        {key: 'open', icon: 'folder-open',
          title: 'Open a wavetable or document',
          act: () => this.browsing = 'open'},
        {key: 'save', icon: 'floppy-o',
          title: 'Save these shapes to the library',
          act: () => this.saveToLibrary()},
      ]
    },
  },


  methods: {
    onMessage(msg) {this.playing = msg.data[0]},


    // One table replaces the shapes of the bank drawn, as a load does; a set,
    // or several picked, go after the last (see banks.openBanks)
    onMediaDrop(uri, uris = [uri]) {
      return this.openBanks(uris, () => this.loadMedia(uri))
    },


    onPickMedia(files) {
      this.browsing = null
      this.openBanks(files.map(f => f.uri), () => this.loadMedia(files[0].uri))
    },


    // A document replaces the SHAPES and nothing else -- not the selected frame,
    // not a control.  Through the document's own gate, so neither a hand-edited
    // file nor a foreign one can land a frame this build could not draw (see
    // frameDoc.docOf).
    //
    // A `.wav` arrives as `raw` frames: samples, not a projection, since a
    // wavetable's harmonics run well past the 32 a bar row holds (see
    // engine/wtWave.js).
    async mediaData(uri) {
      try {
        return {frames: (await readTableDoc(uri)).frames, frame: 0,
          name: stemName(parse(uri).path)}

      } catch (e) {
        this.$root.message(`Could not read that table: ${e.message}`)
        return null
      }
    },
  },
}
</script>


<template lang="pug">
//- A root of its own, so the folder icon has somewhere to be: the half being
//- shown fills it and it fills whatever box it was given (see ui/kinds/curve/CurveFace.vue,
//- which is laid out the same way).  `el-stack` because it lays out its own
//- child -- `.el-box` centres one at its content size instead.
.xfer-view.el-stack
  //- Open alone: saving belongs in the panel, with the disk (see
  //- ui/kinds/curve/CurveFace.vue)
  FaceFrame(:count="banks.length", :shown="onShow", :playing="playing",
    :name="name", :bare="!onFace", @bank="setBank",
    :browse="compID ? 'Open a wavetable or document' : ''",
    @open="browsing = 'open'")
    component(:is="view", :key="view.name", :compID="compID", :comp="comp",
      :port="port", :config="config", :ui="forView")

  //- Teleported, because it belongs to the SCREEN and not to this box
  teleport(to="body")
    MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
      :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
      @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.xfer-view
  position relative
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
</style>
