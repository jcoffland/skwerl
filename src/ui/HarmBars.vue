<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import BarGrid       from './BarGrid.vue'
import mediaHolder   from './mediaHolder.js'
import registry      from '../engine/MediaRegistry.js'
import {sampleCurve} from '../algo/CurveShape.js'
import {soloColor, elHue} from './voiceColor.js'
import {elValue}     from '../components/uiElement.js'
import framePos from './framePos.js'
import {frameHarm, framePoints} from '../engine/frameDoc.js'
import {MAX_HARM, MAX_AMP,
  analyze, fejer, flipX, flipY, oddOnly, evenOnly, stretch}
  from '../algo/Chebyshev.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The `harmbars` face element: one signed bar per harmonic, which is the
// harmonic mode of a frame document (see engine/frameDoc.js).  Bar k is harmonic
// k for a 0 dB sine in, and the curve is what they add up to.
//
// The element addresses ONE FRAME, and a frame carries exactly one authoring
// description.  A frame authored some other way -- an equation -- is shown as its
// 32-term projection, and DRAGGING a bar replaces the description with those
// bars.  That is the one place a mode switch happens by gesture rather than by
// asking for it, and it is exact to undo because the whole description is the
// inverse.
//
// Signed, so the bars grow from the CENTRE rather than from the floor: a
// coefficient's sign is which way that harmonic goes into the sum, and a curve
// is as often built by subtracting a harmonic as by adding one.  There is no
// phase row: this is the CHEBYSHEV basis, which is cosine-only, and a transfer
// curve has no phase.  A frame in the Fourier basis has one, and is edited by
// the amp/phase pair instead (see ui/FrameHarm.vue).
//
// The same drag gesture as every other bar grid in the app: drag to set, Shift
// to sweep a run, right-drag to clear (see BarGrid.vue).
//
// No toolbar of its own.  The transforms act on the FRAME being edited, so they
// belong beside the rest of that frame's controls on the host's toolbar -- as one
// MENU, since seven buttons on a bar read as seven modes -- and the host drives
// them through this view's methods (see ui/barTools.js and ui/FrameEditor.vue).
// A strip of buttons inside the grid was 18px of editor spent on the wrong thing.
//
// The classic curves are gone with the preset menu: they are shipped documents
// now, opened through `File` like anything else.
export default {
  name:       'HarmBars',
  panel:      true,
  panelIcon:  'fa-bar-chart',
  components: {BarGrid},
  mixins:     [mediaHolder, framePos],
  mediaKind:  'curve',
  mediaType:  'Curve',
  inheritAttrs: false,                     // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  watch: {
    frame: {handler() {this.$refs.grid?.redraw()}, deep: true},
  },


  computed: {
    hue()     {return elHue(this.ui)},
    frame()   {return elValue(this.comp, this.ui)},
    cols()    {return MAX_HARM},
    range()   {return [-MAX_AMP, MAX_AMP]},

    // The frame's bars: its own where it has them, its projection where it does
    // not.  Padded and clamped, so a description written by another build draws
    // as what it means rather than as a short row.
    vals() {return frameHarm(this.frame, this.framePos.m, 'cheb', this.framePos.i).amps},
  },


  methods: {
    // Committed edit: the whole FRAME, so one drag is one undo step -- and so
    // that a frame authored another way becomes a harmonic one, with its old
    // description as the inverse
    edit(amps, desc) {
      const at = this.dataPath()

      this.hostEdit([['set', at, this.harmFrame([...amps])]],
        [['set', at, JSON.parse(JSON.stringify(this.frame ?? null))]], desc)
    },


    harmFrame(amps) {return {kind: 'harm', basis: 'cheb', amps}},


    onCommit(vals) {this.edit(vals, 'edit harmonics')},


    // Live, worker-only while dragging (no undo entry)
    onPreview(vals) {
      this.hostPreview([['set', this.dataPath(), this.harmFrame([...vals])]])
    },


    // The worker still holds the abandoned drag; put back what is committed --
    // the whole description, since a preview may have replaced its kind
    onCancel() {
      this.hostPreview([['set', this.dataPath(),
        JSON.parse(JSON.stringify(this.frame ?? null))]])
    },


    // Each of these reads the row and writes it back, so every one of them is
    // one ordinary undoable edit and none of them needs a mode
    apply(fn, desc) {
      this.edit(fn(frameHarm(this.frame, this.framePos.m, 'cheb', this.framePos.i).amps), desc)
    },

    flipY()   {this.apply(c => flipY(c), 'flip polarity')},
    flipX()   {this.apply(c => flipX(c), 'flip curve')},
    odd()     {this.apply(c => oddOnly(c), 'odd harmonics')},
    even()    {this.apply(c => evenOnly(c), 'even harmonics')},
    smooth()  {this.apply(c => fejer(c, 0.5), 'smooth curve')},
    left()    {this.apply(c => stretch(c, 1.4), 'stretch curve')},
    right()   {this.apply(c => stretch(c, 1 / 1.4), 'stretch curve')},


    // A `.skwerl-curve` landing on a frame.  A curve file is 0..1 both ways and
    // a transfer curve is -1..1, so the shape is read through the mapping
    // between them -- and then ANALYZED, which is lossy by construction: what
    // will not fit in 32 harmonics is gone, and a corner comes back with ripple.
    // Dropped on the DRAWN view instead it is kept exactly, since a `spline`
    // frame stores the same list the file does (see ui/FrameSpline.vue).
    async mediaData(uri) {
      try {
        const {points} = await registry.json(uri)
        if (!points?.length) return null

        return this.harmFrame([...analyze(x =>
          sampleCurve(points, x * 0.5 + 0.5) * 2 - 1)])

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // ...and out again as an ordinary curve file, so a shape authored here can
    // be dropped on a Curve or a Map.  Written as a polyline rather than as the
    // description -- a file nothing else could read would not be a curve file --
    // and through the same fit a document's own derived `points` goes through, so
    // the two cannot disagree (see frameDoc.framePoints).
    mediaComp() {
      return {type: 'Curve',
        data: {points: framePoints(this.frame, this.framePos.m, undefined, this.framePos.i)}}
    },


    // Bars from the centre line, odd harmonics brighter: the odd series is the
    // symmetric half of a curve and telling it from the even one at a glance is
    // most of what the row is read for.
    renderScene(ctx, w, h, drag) {
      const vals = drag ?? this.vals
      const bw   = w / MAX_HARM
      const pad  = 3 <= bw ? 1 : 0
      const barW = Math.max(1, bw - pad * 2)
      const mid  = Math.round(h / 2)

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Unity, where a bar means "this harmonic at full scale".  The row runs
      // to MAX_AMP because a curve bounded by 1 needs coefficients past it, so
      // without this mark there is nothing on screen saying where 1 is.
      ctx.strokeStyle = '#2f3f46'
      for (const s of [-1, 1]) {
        const y = Math.round(mid - s * (h / 2 - 1) / MAX_AMP) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      for (let i = 0; i < MAX_HARM; i++) {
        const v = clamp(vals[i] ?? 0, -MAX_AMP, MAX_AMP)
        if (!v) continue

        const bh  = Math.max(1, Math.abs(v) / MAX_AMP * (h / 2 - 1))
        const top = 0 < v ? mid - bh : mid

        ctx.fillStyle = i & 1 ? '#5b6b78' : soloColor(this.hue)
        ctx.fillRect(i * bw + pad, top, barW, bh)
      }

      // Harmonic numbers, where the bars are wide enough to label
      if (14 <= bw) {
        ctx.fillStyle = '#666'
        ctx.font      = '8px sans-serif'
        ctx.textAlign = 'center'

        for (let i = 0; i < MAX_HARM; i += 2)
          ctx.fillText(i + 1, (i + 0.5) * bw, h - 2)

        ctx.textAlign = 'left'
      }

      ctx.fillStyle = '#777'
      ctx.fillRect(0, mid - 0.5, w, 1)
    },
  },
}
</script>


<template lang="pug">
teleport(to="body")
  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

BarGrid(v-bind="$attrs", ref="grid", :cols="cols", :vals="vals", :fill="0",
  :range="range", :render="renderScene",
  @preview="onPreview", @commit="onCommit", @cancel="onCancel")
</template>