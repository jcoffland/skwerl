// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import liveInputs   from './liveInputs.js'
import {voicePen, elHue} from './voiceColor.js'
import {soundingOf} from './voiceValues.js'


// A view that draws every voice of a domain rather than just the first: one
// shape per sounding voice, the newest bright on top and the rest faint behind
// it.  What a view knows is the shape it draws; what is here is everything the
// views share -- which voices there are and what each one's ports are worth
// (liveInputs), which of them are worth drawing twice, and the pen and
// resolution each gets.
export default {
  mixins: [liveInputs],


  // The phosphor the face element asked for (see voiceColor.js)
  computed: {
    hue() {return elHue(this.ui)},
  },


  // What every one of these redraws for: a knob moved, the DSP reported what it
  // actually used, or the component was resized
  watch: {
    'comp.inputs': {handler() {this.redraw()}, deep: true},
    liveVals:      {handler() {this.redraw()}, deep: true},
  },


  mounted() {
    const canvas = this.$refs.canvas
    if (canvas) {
      this.ro = new ResizeObserver(() => this.redraw())
      this.ro.observe(canvas)
    }

    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    cancelAnimationFrame(this.raf)
  },


  methods: {
    // Ports publish independently, so a redraw per message was several full
    // passes over the shapes for one frame's worth of news
    redraw() {
      if (this.raf) return
      this.raf = requestAnimationFrame(() => {this.raf = 0; this.draw()})
    },


    // One entry per sounding voice, the current one LAST so it lands on top.
    // `params(vo)` is whatever the view needs to draw that voice; two voices
    // that come out identical are drawn once -- a unison stack or an
    // unmodulated poly patch is one shape rather than sixteen stacked, which is
    // also what keeps the per-pixel evaluation below cheap.
    //
    // `src` says which voices there are: the name of any port the view reads
    // (they all belong to one component, so any of them names the same set), or
    // a per-voice payload for a view reading one of those instead.
    voiceDraws(src, params) {
      const vos  = typeof src == 'string'
        ? this.liveVoices(src) : soundingOf(src)

      const seen = new Map

      // Nothing sounding is still one shape to draw: what the knobs say
      for (const vo of (vos.length ? vos : [0])) {
        const p = params(vo)
        const k = JSON.stringify(p)

        seen.delete(k)            // a duplicate takes the later voice's place
        seen.set(k, {...p, vo})
      }

      return [...seen.values()]
    },


    pen(ctx, vo, live) {voicePen(ctx, vo, live, this.hue)},


    // y(x) across the width, at full resolution for the newest voice and half
    // for the rest -- enough to read where a voice sits, and not enough to cost
    // anything with sixteen of them
    trace(ctx, w, y, live) {
      ctx.beginPath()

      for (let x = 0; x <= w; x += live ? 1 : 2) {
        if (x) ctx.lineTo(x, y(x))
        else ctx.moveTo(x, y(x))
      }

      ctx.lineTo(w, y(w))
      ctx.stroke()
    },
  },
}
