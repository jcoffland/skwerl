<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import HarmonicsEditor from './HarmonicsEditor.vue'
import editHost        from './editHost.js'
import framePos        from './framePos.js'
import {elHue}          from './voiceColor.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {frameOf, frameHarm} from '../engine/frameDoc.js'
import {FOUR_OPS}     from '../algo/harmBasis.js'

const raw = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))


// The `harmbins` element: one frame of a document in the FOURIER basis -- an
// amplitude per harmonic and a phase per harmonic, which is the pair of rows
// Serum's harmonic editor shows.
//
// Which is the additive oscillator's editor pointed at a frame, and it is the
// same widget for the same reason `spline` reuses the curve editor: this basis
// stores exactly what that editor edits (see ui/HarmonicsEditor.vue).  Its own
// wave pane is off -- the frame plot above draws the shape, and a document does
// not peak-normalize, so that pane would be a picture of a different waveform.
//
// A phase row exists here and not on the bar row because that is what the two
// bases ARE: Chebyshev is cosine-only, so a transfer curve has no phase, while a
// Fourier frame's phase is the whole difference between a lumpy squiggle and a
// saturated sine (see algo/harmBasis.js and ui/HarmBars.vue).
//
// A frame authored some other way is shown as its 32-harmonic analysis, and
// dragging a bin replaces the description with the bag.  Same gesture-switches-
// mode rule the bar row follows, and exact to undo because the whole old
// description is the inverse.
//
// No media pair and no preset list.  A curve FILE is a transfer shape and belongs
// on the bar row or on the drawn view, and the classic waveforms are shipped
// documents opened through `File` like anything else.
export default {
  name:       'FrameHarm',
  panel:      true,
  panelIcon:  'fa-bar-chart',
  components: {HarmonicsEditor},
  mixins:     [editHost, framePos],


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  computed: {
    hue()   {return elHue(this.ui)},
    frame() {return frameOf(elValue(this.comp, this.ui))},


    bins() {
      return frameHarm(this.frame, this.framePos.m, 'four', this.framePos.i)
    },
  },


  methods: {
    fourFrame({amps, phases}) {
      return {kind: 'harm', basis: 'four', amps, phases}
    },


    edit(bins, desc) {
      const at = elDataPath(this.comp, this.ui)

      this.hostEdit([['set', at, this.fourFrame(bins)]],
        [['set', at, raw(this.frame)]], desc)
    },


    onChange(bins) {this.edit(bins, 'edit harmonics')},


    // The frame editor's transforms, by the names the bar row answers to
    // (see ui/barTools.js, FrameEditor.onBarTool)
    flipY()  {this.edit(FOUR_OPS.flipY(this.bins), 'flip polarity')},
    flipX()  {this.edit(FOUR_OPS.flipX(this.bins), 'flip curve')},
    odd()    {this.edit(FOUR_OPS.odd(this.bins), 'odd harmonics')},
    even()   {this.edit(FOUR_OPS.even(this.bins), 'even harmonics')},
    smooth() {this.edit(FOUR_OPS.smooth(this.bins), 'smooth curve')},


    // Live, worker-only while dragging (no undo entry)
    onPreview(bins) {
      this.hostPreview([['set', elDataPath(this.comp, this.ui),
        this.fourFrame(bins)]])
    },

  },
}
</script>


<template lang="pug">
HarmonicsEditor.frame-harm(:amps="bins.amps", :phases="bins.phases",
  :wave="false", bare, :hue="hue", @preview="onPreview", @change="onChange",
  @cancel="hostCancel")
</template>


<style lang="stylus">
.frame-harm
  width 100%
  height 100%
  min-width 0
</style>
