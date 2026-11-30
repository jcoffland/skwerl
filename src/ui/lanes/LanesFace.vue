<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import elBox         from '../elBox.js'
import stateSub      from '../stateSub.js'
import {elHue}       from '../voiceColor.js'
import {elValue, elData} from '../../components/uiElement.js'
import {laneOff}     from '../../engine/laneGroups.js'
import {sortClips, lanesEnd} from '../../engine/clips.js'
import {bagKey}      from '../../engine/MediaResolve.js'
import {barBeats}    from '../../engine/MusicalTime.js'
import {clipSpec, drawClip} from '../kinds/index.js'
import {paintPlot, OFF} from '../editor/chrome.js'
import {clamp}       from '../../engine/transport.js'
import {fitCanvas, Scene, rescaling} from '../Canvas.js'
import T             from '../theme.js'


// The `lanes` face element: one lane of a Lanes, every clip on it where it sits
// on the song, each drawn by its KIND (see audio/Lanes.LANE_UI).  It runs on the
// Lanes' one head rather than on a play head per voice, and its whole stack is
// edited together in the panel (see ui/lanes/LanesEditor.vue) -- so this only
// draws.
export default {
  name:       'LanesFace',
  panel:      true,             // worth a panel (see panels/index.js)
  panelIcon:  'fa-sliders',
  mixins:     [elBox, stateSub, rescaling()],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // the Lanes' head, `state.curve`
    ui:     {type: Object, default: {}},
  },


  // Where the Lanes is playing, in bars, or -1 where nothing is (see
  // audio/Lanes.update)
  data() {return {head: -1}},


  watch: {
    // The whole LANE, not just the clip this element addresses: the face draws
    // every clip on it, so a change to any of them is a redraw -- and so is the
    // song's length, which is what they are placed against (see faceBars)
    clips:     {handler() {this.draw()}, deep: true},
    faceBars() {this.draw()},
    specs()    {this.draw()},
    laneOff()  {this.draw()},
    // Per-frame: blit the cached lane and draw the head over it
    playheads() {this.paint()},
  },


  mounted() {this.draw()},


  computed: {
    // The phosphor the face element asked for (see voiceColor.js)
    hue() {return elHue(this.ui)},


    // What the face spans, in bars: the Lanes' length, which is the end of the
    // last clip on ANY of its lanes, so every lane is drawn to one scale -- and
    // the song's where there are no clips at all yet
    faceBars() {
      const lanes = elValue(this.comp, {data: this.ui.data.slice(0, -2)})
      return lanesEnd(lanes) || this.$root.songBars || 1
    },


    // The lane's clips.  The element addresses ONE of them -- that is what a
    // load, a save and a drop act on -- but what it DRAWS is the whole lane, so
    // this reads the list the element's own path sits in (see
    // audio/Lanes.LANE_UI and uiElement.elPath).
    clips() {
      const list = elValue(this.comp, {data: this.ui.data})
      return sortClips((list ?? []).filter(c => c && 0 < c.len))
    },


    // One entry a clip, placed on the song's own axis, and each drawn by ITS
    // KIND -- a sample as its audio, a pattern as its notes -- exactly as the
    // panel draws it, at a few dozen pixels (see ui/kinds/index.clipSpec,
    // ui/lanes/LanesEditor.laneSpecs).
    //
    // A computed and not worked out in the draw: a sample's picture is the
    // audio that went to the DSP, which arrives after the clip does, and
    // reading it here is what redraws the face when it lands (see
    // MediaResolve.sentPeaks).
    specs() {
      const total = this.faceBars
      const opts  = {beats: barBeats(this.$root.timeSig), bpm: this.$root.bpm,
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}

      return this.clips.map(c => ({
        ...clipSpec(c, {...opts, key: bagKey(this.compID, c)}), row: 0,
        span: {start: c.at / total, end: (c.at + c.len) / total},
        off: !!c.disabled}))
    },


    // The lane these clips are on: its bag is one step up the element's path
    // from the list.  Whether it is switched off (see LanesEditor.toggleLanes),
    // and its color (see LanesEditor.editLane).
    lane()    {return elValue(this.comp, {data: this.ui.data.slice(0, -1)})},
    laneOff() {return laneOff(elData(this.comp, this.ui), this.lane)},


    // The Lanes' head in the face's length.  Clamped: the whole song is on this
    // preview, so there is nowhere off the end to put the line.
    playheads() {
      return this.head < 0 ? []
        : [{value: clamp(this.head / this.faceBars, 0, 1), vo: 0, live: true}]
    },
  },


  methods: {
    onMessage(msg) {this.head = msg.data},


    // Rebuild the cached lane, then paint it plus the head.  Runs only when the
    // clips change -- NOT on every head frame.
    draw() {
      const c = this.$refs.preview
      if (!c) return
      // Drawn in CSS px on a bitmap at the display's resolution, `w` by `h`
      // (see ui/Canvas.fitCanvas)
      const {w, h, scale} = fitCanvas(c)
      if (!w || !h) return

      this.scale = scale
      this.cw    = w
      this.ch    = h

      this.scene ??= new Scene
      this.renderScene(this.scene.begin(c, this.scale).ctx, w, h)
      this.paint()
    },


    // Blit the cached lane, then overlay the head.  Cheap enough to run every
    // update frame.
    paint() {
      const c = this.$refs.preview
      if (!c?.width || this.scene?.el.width != c.width) return
      const ctx = c.getContext('2d')
      this.scene.blit(ctx)
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      for (const m of this.playheads) {
        const x = Math.round(m.value * this.cw) + 0.5

        ctx.strokeStyle = T.head
        ctx.lineWidth   = 1
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, this.ch)
        ctx.stroke()
      }
    },


    // Every clip where it sits on the song, each drawn by its KIND's painter --
    // the same call the panel makes, into a rect of the face -- and NOTHING
    // between them.  This used to sample the lane's curve value across the
    // whole song, which is Automation's picture: a sample or a pattern has no
    // curve, so it drew as a line along the bottom, and a gap drew as the value
    // held over it (Joseph, 2026-09-23).
    //
    // Lanes sit with no gap between them, so what tells them apart is the strip
    // along the top of each clip: its lane's color, or the grey a clip's name
    // strip is in the editor where the lane has none (see lanePaint.paintClip).
    renderScene(ctx, w, h) {
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = T.face
      ctx.fillRect(0, 0, w, h)

      const top = Math.max(2, Math.round(h * 0.12))

      for (const s of this.specs) {
        const x0   = Math.round(s.span.start * w)
        const x1   = Math.round(s.span.end * w)
        const rect = {x: x0, y: top + 1, w: Math.max(1, x1 - x0), h: h - top - 2}
        // Behind it, the plot's own grey -- the panel's, by the panel's call --
        // so a clip reads as a block against the black between clips
        paintPlot(ctx, {x: rect.x, y: top, w: rect.w, h: h - top})

        ctx.fillStyle = this.lane?.color ?? T.clipHead
        ctx.fillRect(rect.x, 0, rect.w, top)

        ctx.save()
        ctx.beginPath()
        ctx.rect(rect.x, top, rect.w, h - top)
        ctx.clip()

        this._ys = drawClip(ctx, s, rect, {hue: this.hue, buf: this._ys})

        ctx.restore()

        if (s.off) {
          ctx.fillStyle = OFF
          ctx.fillRect(rect.x, 0, rect.w, h)
        }
      }

      // ...and the whole lane, gaps and all
      if (this.laneOff) {
        ctx.fillStyle = OFF
        ctx.fillRect(0, 0, w, h)
      }
    },
  },
}
</script>


<template lang="pug">
.lanes-face.el-stack
  canvas(ref="preview", title="Click to edit")
</template>


<style lang="stylus">
.lanes-face
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  background var(--face)

  canvas
    flex 1
    min-height 0
    height 100%
    width 100%
    display block
    cursor pointer
</style>
