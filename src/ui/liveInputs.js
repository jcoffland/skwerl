// Live input values for a visualization.  An input's `value` is only what its
// control was set to; the value the DSP actually used -- after a wire and any
// modulation -- is `_actual`, which the engine tracks and publishes at ~30Hz,
// but only for ports something has subscribed to (see BufferEngine._pub).
//
// What arrives is one value PER VOICE: `[current voice, ...values]`, NaN where
// a voice is not sounding.  `live()` reads the current voice, which is what a
// single-curve view wants; a view that draws the whole domain walks
// `liveVoices()` and reads each with `liveAt()`.
//
// A view lists the ports it draws in its own `liveInputs` option.  A view whose
// ports aren't fixed overrides the `livePorts` computed instead (see
// WaveformPlot's markers).  Numeric inputs only: an enum's `_actual` is a
// choice string, which the message queue can't carry.
export default {
  data() {return {liveVals: {}}},


  computed: {
    livePorts() {return this.$options.liveInputs ?? []},


    // Message indexes are reallocated on load, so a view follows its ports
    liveIndexes() {
      return this.livePorts.map(p => this.comp?.inputs?.[p]?._index).join()
    },
  },


  watch: {
    liveIndexes() {
      this.liveUnsub()
      this.liveSub()
    },
  },


  mounted()   {this.liveSub()},
  unmounted() {this.liveUnsub()},


  methods: {
    // The current voice's value, or any sounding voice's where that one has
    // nothing, falling back to what the control was set to
    live(port, dflt) {
      const d = this.liveVals[port]

      if (d) {
        const cur = d[(d[0] | 0) + 1]
        if (isFinite(cur)) return cur

        for (let vo = 1; vo < d.length; vo++)
          if (isFinite(d[vo])) return d[vo]
      }

      return this.comp?.inputs?.[port]?.value ?? dflt
    },


    liveAt(port, vo, dflt) {
      const v = this.liveVals[port]?.[vo + 1]
      return isFinite(v) ? v : this.live(port, dflt)
    },


    // Which voices this port is sounding, the current one LAST -- a view that
    // draws them in order lands the newest on top, the way the Scope does
    liveVoices(port) {
      const d = this.liveVals[port]
      if (!d) return []

      const cur = d[0] | 0
      const vos = []

      for (let vo = 0; vo < d.length - 1; vo++)
        if (vo != cur && isFinite(d[vo + 1])) vos.push(vo)

      if (isFinite(d[cur + 1])) vos.push(cur)
      return vos
    },


    liveSub() {
      this._liveSubs = new Map
      for (const port of this.livePorts) {
        const index = this.comp?.inputs?.[port]?._index
        if (index == undefined) continue

        const cb = msg => this.liveVals[port] = msg.data
        this._liveSubs.set(index, cb)
        this.$root.engine.subscribe(index, cb)
      }
    },


    liveUnsub() {
      for (const [index, cb] of this._liveSubs ?? [])
        this.$root.engine.unsubscribe(index, cb)

      this._liveSubs = null
      this.liveVals  = {}
    },
  },
}
