import {curOf, valOf, soundingOf} from './voiceValues.js'
import elemLeaf from './elemLeaf.js'


// Live input values for a visualization.  An input's `value` is only what its
// control was set to; the value the DSP actually used -- after a wire and any
// modulation -- is `_actual`, which the engine tracks and publishes at ~30Hz,
// but only for ports something has subscribed to (see BufferEngine._pub).
//
// What arrives is one value PER VOICE (see voiceValues).  `live()` reads the
// current voice, which is what a single-curve view wants; a view that draws the
// whole domain walks `liveVoices()` and reads each with `liveAt()`.
//
// A view lists the ports it draws in its own `liveInputs` option.  A view whose
// ports aren't fixed overrides the `livePorts` computed instead (see
// WaveformPlot's markers).  Numeric inputs only: an enum's `_actual` is a
// choice string, which the message queue can't carry.
//
// A port reaches the UI only where the component itself does -- a linked
// compound's face has no inner component to subscribe to, so a view that has to
// work on one takes its values from a state message instead (see Wavetable3D).
export default {
  mixins: [elemLeaf],
  data() {return {liveVals: {}}},


  computed: {
    livePorts() {return this.$options.liveInputs ?? []},


    // Message indexes are reallocated on load, so a view follows its ports
    liveIndexes() {
      return this.livePorts.map(p => this.leaf?.inputs?.[p]?._index).join()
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
    // The current voice's value, or a sounding one's where that voice has
    // nothing, falling back to what the control was set to
    live(port, dflt) {
      const d   = this.liveVals[port]
      const vos = soundingOf(d)          // the current voice is last

      return valOf(d, vos[vos.length - 1]) ??
        this.leaf?.inputs?.[port]?.value ?? dflt
    },


    liveAt(port, vo, dflt) {
      return valOf(this.liveVals[port], vo) ?? this.live(port, dflt)
    },


    // The voice that sounded last, which is the one a view draws brightest
    liveCurrent(port) {return curOf(this.liveVals[port])},
    liveVoices(port)  {return soundingOf(this.liveVals[port])},


    liveSub() {
      this._liveSubs = new Map
      for (const port of this.livePorts) {
        const index = this.leaf?.inputs?.[port]?._index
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
