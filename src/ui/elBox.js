// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The box a face element was given, for a view that has to redraw when it
// changes -- and WHERE it is drawn, for one that draws two different things.
//
// `roomy` is the second of those, and it is a CONTEXT and not a measurement
// (Joseph, 2026-09-02).  It was a size threshold: 560 x 150, so a Curve two
// cells wide was a thumbnail and one dragged big on the grid became the editor.
// What that bought was one rule for the panel and the grid; what it cost was a
// component that silently changed what it was when it was resized, and a widget
// whose mode nobody could predict without knowing the number.  A panel is an
// editor, a grid cell is a picture, and that is the whole of it.
//
// The test is exact: a `panelHost` is provided by every panel and by nothing
// else -- which is also what makes a COMPOUND work, since a compound can have no
// panel file and its panel is the generic one (see panels/index.js and
// ui/kinds/note/NoteFace.vue, which decided it this way first).
//
// The OBSERVER half is for a view whose data arrives ONCE -- an Oscillator
// publishes its cycle only when the waveform changes -- and whose box then
// changes with no draw to follow: stale until the next change.  A view that
// draws on every frame needs none of this: `Canvas.js` re-measures
// clientWidth/clientHeight per draw, and the first draw already has a real box
// (see PanelView).  Nine of these views were given an observer they did not
// need; do not give them one again.
export default {
  inject: {panelHost: {default: null}},


  data() {return {roomW: 0, roomH: 0}},


  computed: {
    // Whether this is the EDITOR or the picture of one
    roomy() {return !!this.panelHost},
  },


  mounted() {
    // Synchronously first: the observer's first callback is a frame away, and
    // until it arrives `roomy` is false -- so the panel showed the THUMBNAIL for
    // a frame and then snapped to the editor.  Reading the box here costs one
    // layout, once, and the render it causes happens before paint.
    this.measureRoom()

    this._elBox = new ResizeObserver(() => this.measureRoom())
    this._elBox.observe(this.$refs.room ?? this.$el)
  },


  unmounted() {this._elBox?.disconnect()},


  methods: {
    measureRoom() {
      const el = this.$refs.room ?? this.$el
      if (!el) return

      const w = el.clientWidth, h = el.clientHeight
      if (w == this.roomW && h == this.roomH) return

      // Zero is hidden, not tiny: the panel's tab was switched away.  Taking
      // that as a size would tear the view down and rebuild it on the way
      // back, and it holds a canvas, a scroll position and a live subscription
      // -- which is what the old teleport existed to protect.
      if (!w || !h) return

      this.roomW = w
      this.roomH = h

      // After the render this size may have caused, not before it: a view that
      // swapped what it draws has to draw the thing it switched to.
      //
      // On EVERY size change, not only where it swapped.  Curve, Harmonics,
      // PianoRoll and BarGrid each had an observer of their own doing exactly
      // this, and they need it: their pictures are cached at the size they were
      // drawn, so a box that changed leaves a stale one scaled to fit.
      this.$nextTick(() => this.redrawBox())
    },


    // Whichever of them the view has.  `redraw` rebuilds a cached scene and then
    // paints it; `draw` is the same thing where there is no cache to rebuild.
    // Some have neither -- a Beat Seq lane and a wave plot are drawn by the
    // component inside them, which does its own measuring.
    redrawBox() {
      if (this.redraw) this.redraw()
      else this.draw?.()
    },
  },
}
