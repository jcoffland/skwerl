<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import BaseCtrl     from './BaseCtrl.vue'
import {voiceColor} from './voiceColor.js'


let knobID = 0


export default {
  name:    'KnobCtrl',
  ctrl:      true,      // a control, so a panel's bar shows it (PanelCtrls)
  extends: BaseCtrl,


  data() {
    return {
      klass:    'knob-ctrl',
      kid:      knobID++,
      arcAngle: 270,
    }
  },


  computed: {
    markerRotation() {
      return 45 + (this.arcAngle * this.getScaledValue(this.ui.marker))
    },


    rotation() {return 45 + (this.arcAngle * this.percent)},

    // Drawn from where the port rests to where it is set, so a control that
    // rests in the middle reads as off at the middle rather than half on
    setRingStyle() {
      return this.getRingStyle(this.percent - this.restPct, 92, this.restPct)
    },


    // One ring per sounding voice, drawn from where the knob is set to where
    // that voice's modulation took it.  The current voice keeps the white ring
    // and comes last, so it reads on top; the rest sit behind it in the color
    // the Scope gives them, which is how a poly patch shows all of its notes.
    valueRings() {
      return this.actualMarks.map(m => ({vo: m.vo, style: {
        ...this.getRingStyle(m.at - this.percent, 92, this.percent),
        stroke:      m.live ? undefined : voiceColor(m.vo, 0.6),
        strokeWidth: m.live ? undefined : 8,
      }}))
    },


    // Where a full-scale signal takes it, and the band it sweeps to get there.
    // Both follow the mode: an offset departs from the knob, a scale from where
    // the port rests (see BaseCtrl.modBase).
    modRotation() {
      return 45 + (this.arcAngle * (this.modBase + this.modDepth))
    },


    modRingStyle() {
      return this.getRingStyle(this.modDepth, 84, this.modBase)
    },


    markerStyle() {
      const color = this.value < this.ui.marker ? '#2e2e2e' : '#cf0f76'
      return {fill: color}
    },
  },


  methods: {
    getRingStyle(percent, radius, offset = 0) {
      const circ = 2 * Math.PI * radius // c = 2πr
      const len  = Math.abs(percent) * circ * this.arcAngle / 360
      const rot  = 135 + (offset + Math.min(percent, 0)) * this.arcAngle

      return {
        transform:       `rotate(${rot}deg)`,
        strokeDasharray: `${len} ${circ}`
      }
    },


  }
}
</script>


<template lang="pug">
svg.knob-svg(viewBox="-100 -100 200 200", width="100%", height="100%")
  defs
    radialGradient#radgrad(cx="0", cy="0", r="84",
      gradientUnits="userSpaceOnUse")
      stop(offset="90%", stop-color="#fff")
      stop(offset="100%", stop-color="#eee")

    linearGradient#shadow(x1="0", y1="-84", x2="0", y2="84",
        gradientUnits="userSpaceOnUse")
      stop(offset="0%" stop-color="#000" stop-opacity="0")
      stop(offset="100%" stop-color="#000" stop-opacity="0.25")

    mask(:id="`mask-${kid}-${rotation}`")
      rect(x="-100", y="-100", width="200", height="200", fill="#fff")

      g(:transform="`rotate(${rotation} 0 0)`")
        line(x1="0", y1="65", x2="0", y2="100", stroke="#000",
          stroke-width="12")

      text.knob-value(fill="#222") {{display}}

  g(:mask="`url(#mask-${kid}-${rotation}`")
    circle.knob-body(r="84", fill="url(#radgrad)")
    circle.knob-shadow(r="84", fill="url(#shadow)")

    polygon.knob-marker(v-if="isFinite(ui.marker)",
      :transform="`rotate(${markerRotation} 0 0)`",
      points="0,84 -15,60, 15,60", :style="markerStyle")

  circle.set-ring(r="92", :style="setRingStyle")
  circle.value-ring(v-for="r in valueRings", :key="r.vo", r="92",
    :style="r.style")

  g.modulation(v-if="modDepth")
    g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
      line(x1="0", y1="65", x2="0", y2="87")
    circle.mod-ring(r="84", :style="modRingStyle")
</template>


<style lang="stylus" scoped>
.knob-ctrl
  flex-direction column
  align-items center
  user-select none
  pointer-events none

  .knob-svg
    pointer-events none

    > *
      cursor pointer
      pointer-events auto

    .set-ring, .value-ring, .mod-ring
      fill none
      stroke #cf0f76
      stroke-width 10

    .value-ring
      stroke rgba(#fff, 0.6)
      stroke-width 14

    .modulation
      filter drop-shadow(0 0 1px #222)

      .mod-ring, .mod-indicator
        stroke #0066ff
        stroke-width 6

    .knob-value
      font-size 26pt
      font-weight 600
      text-anchor middle
      dominant-baseline middle
      pointer-events none
</style>