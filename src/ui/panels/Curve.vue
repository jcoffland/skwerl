<script>
import panelHost   from '../panelHost.js'
import PanelCtrl   from '../PanelCtrl.vue'
import Select      from '../../components/Select.vue'
import FrameEditor from '../FrameEditor.vue'
import elemLeaf    from '../elemLeaf.js'
import {pointsOf}  from '../../algo/CurveShape.js'


// A Curve at panel size: its shape, and the timing that reads it.
//
// A MAP's panel is this one (see panels/Map.vue).  Nothing here is a Curve's
// alone: the bottom row draws whichever of the controls the component actually
// HAS -- a Map has no time base, no rate and no play mode, and its mix and
// bipolar instead -- so the two differ by what they declare and not by a file.
//
// The shape is the SHARED frame editor, which is what makes a curve authorable as
// harmonics or as an expression and not only by dragging points -- a curve is a
// one-frame wavetable, which is the whole claim the frame document makes (see
// ui/FrameEditor.vue and docs/Wavetable_Editor.md).  `single`, so there is no
// waterfall to switch to and nothing to add: one frame is all a curve can be.
//
// The DSP and the FACE read `data.points` and know nothing about descriptions, so
// `derive` keeps that polyline in step with frame 0 on every edit -- exact where
// the frame is drawn, and the same fit a file already carries for the same reason
// where it is not (see frameDoc.docFile).  Which is why none of Curve.js, Map.js
// or Automation.js changed at all.
//
// The document is materialized on the way in and dropped again if nothing was
// touched, exactly as the oscillator's panel does it (see panels/Wavetable.vue):
// entering is not a decision and leaves no undo step, and the editor's own stack
// is what the toolbar's undo steps while it is open.
//
// An Automation LANE still reaches none of this: it keeps its stack editor,
// whose curves live at `data.lanes[n]` where this one addresses `data.frames`.
export default {
  name:       'CurvePanel',
  components: {PanelCtrl, FrameEditor, Select},
  mixins:     [panelHost, elemLeaf],
  panelIcon:  'fa-line-chart',


  // What the shape was on the way in, so closing untouched can put it back
  data() {return {was: null}},


  mounted() {this.take()},


  beforeUnmount() {
    if (this.was && !this.$refs.frames?.dirty) this.put(null, this.was)
  },


  computed: {
    // A panel is the component's, so the element it writes through is the one it
    // draws -- and on a compound's face that is the only handle it has on the
    // leaf's ports (see elemLeaf; `port` and `bag` come with panelHost)
    compID() {return this.id},

    timed()  {return !!this.leaf.inputs?.timebase},
    modes()  {return this.leaf.inputs?.play?.choices ?? []},
    bases()  {return this.leaf.inputs?.timebase?.choices ?? []},
    play()     {return this.leaf.inputs?.play?.value ?? this.modes[0]},
    timebase() {return this.leaf.inputs?.timebase?.value ?? this.bases[0]},
    bipolar()  {return 0.5 < (this.leaf.inputs?.bipolar?.value ?? 0)},


    // What undoing a whole editing session has to put back besides the frames:
    // the document goes away entirely -- the panel laid it down and the patch
    // never asked for one -- and `points` goes back to the shape that was there,
    // since the exit entry is the only edit of the session that does NOT get its
    // derived op from `hostEdit` (see `take` and FrameEditor's `derive`).
    exit() {
      return this.was && {
        patch:   [],
        inverse: [['set', ['data', 'frames'], null],
          ['set', ['data', 'points'], this.was]],
      }
    },
  },


  methods: {
    toggle(port) {this.setSib(port, this.leaf.inputs[port]?.value ? 0 : 1)},


    // The shape as a document: one DRAWN frame, which stores exactly the list the
    // component already holds, so nothing is fitted and nothing is lost.
    take() {
      const d = this.bag ?? {}
      if (d.frames?.length) return

      const points = pointsOf(d.points)
      if (!points) return

      this.was = JSON.parse(JSON.stringify(d.points))
      this.put([{kind: 'spline', points}], null)
    },


    // Transient: it reaches the graph and the worker, so the shape plays, and it
    // leaves nothing on the project's stack (see panels/Wavetable.vue)
    put(frames, points) {
      const patch = [['set', ['data', 'frames'], frames]]
      if (points) patch.push(['set', ['data', 'points'], points])

      this.$root.command('begin-transient')
      this.$root.command('edit',
        {id: this.id, port: this.port, desc: 'curve document', patch,
          inverse: []})
      this.$root.command('end-transient')
    },
  },
}
</script>


<template lang="pug">
.curve-panel
  //- The editor's own toolbar is the editor's: what is on it belongs to the
  //- SHAPE, and the views inside put their own tools there too (see
  //- ui/panelTools.js).
  FrameEditor(ref="frames", single, derive, :exit="exit")

  //- ...and what belongs to the COMPONENT goes along the bottom, where every
  //- other panel keeps its controls (Joseph, 2026-09-02).  It read as part of
  //- the editor up there, and a Curve was the only panel whose knobs were not
  //- where a panel's knobs are (see panels/Distortion.vue, PanelStack.vue).
  .cp-lower
    .cp-grp
      Select.cp-sel(v-if="timed", :modelValue="timebase", :choices="bases",
        title="What one pass of the shape spans",
        @update:modelValue="setSib('timebase', $event)")

      PanelCtrl.cp-knob(v-if="timed", port="rate",
        :ui="{label: 'Rate', format: 'float'}")
      PanelCtrl.cp-knob(v-if="leaf.inputs.mix", port="mix", :ui="{label: 'Mix'}")

    span.cp-vrule

    .cp-grp
      button.cp-sw(v-if="leaf.inputs.bipolar", :class="{on: bipolar}",
        @click="toggle('bipolar')", title="Bipolar / unipolar") +/-

      Select.cp-sel(v-if="timed", :modelValue="play", :choices="modes",
        title="What a gate edge starts",
        @update:modelValue="setSib('play', $event)")
</template>


<style lang="stylus">
.curve-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // The scroll container, and it holds everything: the editor above holds its own
  // content height rather than being squeezed under it (see ui/FrameEditor.vue)
  overflow-y auto

  // Centred, as every other panel's control row is (see PanelStack.vue)
  .cp-lower
    flex none
    display flex
    justify-content center
    align-items center
    gap 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

  .cp-grp
    display flex
    align-items center
    gap 8px

  .cp-sel
    flex none
    width 96px
    height 24px

  .cp-knob
    flex none
    width 54px
    height 54px

  .cp-sw
    flex none
    height 26px
    padding 3px 10px
    background #2e2e2e
    color #ccc
    border 1px solid #444
    border-radius 3px
    font-size 13px
    cursor pointer

    &.on
      background #10242c
      border-color #00ccff
      color #9ef

  .cp-vrule
    flex none
    width 1px
    align-self stretch
    min-height 16px
    background #333
</style>
