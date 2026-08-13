// Live input values for a visualization.  An input's `value` is only what its
// control was set to; the value the DSP actually used -- after a wire and any
// modulation -- is `_actual`, which the engine tracks and publishes at ~30Hz,
// but only for ports something has subscribed to (see BufferEngine._accSignal).
//
// A view lists the ports it draws in its own `liveInputs` option and reads them
// through `live()`, which falls back to the set value when nothing is driving
// the port.  A view whose ports aren't fixed overrides the `livePorts` computed
// instead (see WaveformPlot's markers).  Numeric inputs only: an enum's
// `_actual` is a choice string, which the message queue can't carry.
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
    live(port, dflt) {
      return this.liveVals[port] ?? this.comp?.inputs?.[port]?.value ?? dflt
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
