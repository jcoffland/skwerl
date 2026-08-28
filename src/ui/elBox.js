// The box a face element was given, for a view that draws two different things
// depending on how big it is.
//
// A face element is drawn in more than one place -- a cell of the grid, the
// Inspector's face, the bottom panel -- and the only difference between them is
// how big the box is.  So there is no flag saying which; there is a measurement.
// A Curve two cells wide is a thumbnail, a Curve given a panel is the editor,
// and so is one simply made big on the grid.
//
// ONLY for those.  A view that draws one thing needs none of this: `Canvas.js`
// re-measures clientWidth/clientHeight on every draw and resizes the bitmap, so
// a box that changed is corrected by the next draw -- and the first draw already
// has a real box, because a panel element is placed absolutely against one (see
// PanelView) and a face element is laid out in px.  Nine of these views were
// given an observer they did not need; do not give them one again.
//
// What is left over is a view whose data arrives ONCE (an Oscillator publishes
// its cycle only when the waveform changes) and whose box then changes with no
// draw to follow: stale until the next change.  That is true on the grid too,
// and has been all along.
//
// Wider than any class asks for by default -- the widest is a Piano Roll at six
// cells, 482px inside its box -- so a component put on the grid stays the small
// thing until it is deliberately made big.  A panel is the width of the graph
// column and clears this by a mile.  The height is the weaker test on purpose: a
// panel dragged down to a third of its size is still a panel, and a component
// seven cells wide and two tall is not an editor.
const BIG_W = 560
const BIG_H = 150


export default {
  data() {return {roomW: 0, roomH: 0}},


  computed: {
    // False until the first measurement, so a view that has not been laid out
    // yet draws the small thing and grows into the big one.  The other way round
    // builds an editor into a box the size of a postage stamp.
    roomy() {return BIG_W <= this.roomW && BIG_H <= this.roomH},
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
