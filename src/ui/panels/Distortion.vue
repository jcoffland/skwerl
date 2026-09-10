<script>
import panelHost    from '../panelHost.js'
import PanelView    from '../PanelView.vue'
import PanelCtrl    from '../PanelCtrl.vue'
import FrameEditor  from '../FrameEditor.vue'
import {saveMedia}  from '../../engine/mediaSave.js'
import {parse, baseName} from '../../engine/MediaRegistry.js'
import {docFile, frameCount} from '../../engine/frameDoc.js'

const GAIN   = ['index', 'drive', 'trim', 'mix']
const CHAR   = ['bias', 'surge', 'hyst', 'coerce']
const SWITCH = ['norm', 'dc', 'link']


// A Harmonic Distortion at panel size.
//
// The document and its frames are the shared editor's (see ui/FrameEditor.vue),
// which is the same one the library's own opens -- so what is here is only what
// makes this component a distortion rather than a wavetable: the `.wav` export,
// the `scan` / `series` mode, the oversampling, and the controls along the
// bottom.
//
// Opening and SAVING are not here either: the document lives on the element, so
// they belong to the view that draws it and are published to this toolbar from
// there (see ui/XferView.vue).  Which is also what makes them audition, since
// that view is the media holder (see ui/mediaHolder.js).
//
// There is no preset menu.  The built-in settings are `.skwerl-wt` documents in
// the shipped library now (media/wavetables/skwerl/distortion), opened like
// anything else -- so a shape worked out here and a shape that came with the app
// are the same kind of thing in the same place.  What that gives up is the PORT
// half of a setting: a preset used to bring its own drive, trim, oversampling
// and hysteresis, and a document carries shapes and nothing about how they are
// read (see docs/Wavetable_Editor.md).
//
// Those controls are the face's own -- same widget, same range, same format (see
// PanelCtrl) -- so nothing about a port is stated twice.
//
// The one picture the editor cannot supply is the WAVE view: this component shows
// the document as the SIGNAL is reading it, which is the table in `scan` and the
// combined curve in `series`, and that is the same element the face draws (see
// ui/XferView.vue).  It goes in the editor's `wave` slot.
export default {
  name:       'DistortionPanel',
  components: {PanelView, PanelCtrl, FrameEditor},
  mixins:     [panelHost],

  // A toolbar over a picture: 47px of bar and the 80px every panel picture
  // floors at.  The HOST scrolls below that -- a panel that scrolls inside
  // a panel that scrolls is two scrollbars for one panel (see
  // PanelStack.floor, PanelSlot.floor).
  panelMin:   130,
  panelIcon:  'fa-bolt',


  computed: {
    gain()     {return GAIN},
    character(){return CHAR},
    switches() {return SWITCH},

    mode()      {return this.comp.inputs?.mode?.value ?? 'scan'},
    usesIndex() {
      return this.mode == 'scan' && 1 < frameCount(this.bag)
    },
  },


  methods: {
    // `.wav` is Serum interop and lossy by nature: it holds samples, so an
    // export keeps the shapes and loses every description behind them -- which
    // is why it is an export and never the store (see engine/wtWave.js).
    onExport() {
      this.write('Export Wavetable',
        {type: 'WaveDocWav', data: docFile(this.bag)})
    },


    async write(title, what) {
      const name = await this.$root.prompt(
        {title, value: this.comp.name || 'Distortion'})
      if (!name) return

      try {
        const uri = await saveMedia(what, name)
        if (uri) this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },

  },
}
</script>


<template lang="pug">
.dist-panel
  FrameEditor(ref="frames")
    //- EXPORT alone.  Opening and saving belong to the VIEW, which is the
    //- element the document lives on -- so they are published to this toolbar
    //- from there, and its gallery auditions each document in the patch as the
    //- selection moves (see ui/XferView.vue, ui/mediaHolder.js).  Both here
    //- and there was two folders on one bar.
    //-
    //- NOTE the named template: pug swallows anything indented under a `//-`
    //- block comment, and these buttons once vanished into one -- silently,
    //- with the mode and os selects after them.
    template(#tools)
      button(title="Export the frames as a .wav table", @click="onExport")
        i.fa.fa-download

    //- ...and the document as the SIGNAL reads it, in place of the plain
    //- waterfall: the table in `scan`, the combined curve in `series`
    template(#wave)
      PanelView.fe-vis(key="wave", name="curve")

  .dist-lower(v-if="!nested")
    //- How the document is READ, and at what rate: the two settings that decide
    //- what every knob beside them means, so they sit with them rather than up
    //- on the editor's bar (Joseph, 2026-09-02)
    .dist-grp
      PanelCtrl.dist-sel(port="mode")
      PanelCtrl.dist-sel.dist-os(port="os")
    span.dist-vrule
    .dist-grp
      //- `index` reads nothing in series, and nothing at all on one frame, but
      //- it is still a port a wire may be driving -- so faded, not disabled
      PanelCtrl.dist-knob(v-for="p of gain", :key="p", :port="p",
        :class="{dim: p == 'index' && !usesIndex}")
    span.dist-vrule
    .dist-grp
      PanelCtrl.dist-knob(v-for="p of character", :key="p", :port="p")
    span.dist-vrule
    .dist-grp
      PanelCtrl.dist-sw(v-for="p of switches", :key="p", :port="p")
</template>


<style lang="stylus">
.dist-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // The SCROLL container, and it holds the control rows as well as the editor:
  // a scrollbar that leaves a toolbar floating over what it is scrolling is
  // worse than none.  Which needs the editor above to hold its own content
  // height rather than being squeezed under it (see ui/FrameEditor.vue).
  // NOT a scroll container: the host is (see PanelSlot, PanelStack)
  overflow hidden

  .dist-sel
    flex none
    width 90px
    height 24px

    &.dist-os
      width 60px

  .dist-vrule
    flex none
    width 1px
    align-self stretch
    min-height 16px
    background #333

  // A control the mode is not using.  Still live -- a wire may be driving it --
  // so it is faded rather than disabled.
  .dim
    opacity 0.35

  // Never shrunk and never scrolled past: the editor above overflows and the
  // PANEL scrolls, which is what stops a bar grid ending up behind these
  .dist-lower
    flex none
    display flex
    align-items center
    gap 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

  .dist-grp
    display flex
    align-items center
    gap 8px

  .dist-knob
    flex none
    width 54px
    height 54px

  .dist-sw
    flex none
    width 48px
    height 26px
</style>
