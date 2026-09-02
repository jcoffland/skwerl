// What a view listens to on the message ring: the state its component publishes
// for it (see AudioComponent._mapStateParams and engine/VoicePlot).
//
// Nineteen views did the same three lines by hand -- add in `mounted`, remove in
// `unmounted`, off `config._index` -- and none of them followed the index when it
// MOVED.  Indexes are reallocated by a load, and a face element re-pointed at
// another leaf changes which one it means, so a view holding the old number
// listens to whatever now sits there.  Two hosts worked around that by folding
// `_index` into their remount key (UIView.subject, PanelView.subject); following
// it here is what a subscription should have done in the first place.
//
// The view supplies `onMessage(msg)`.  One that listens on more than its own
// element -- a wave plot and its markers -- overrides `subIndexes`.
//
// `ui/liveInputs.js` is the same idea for INPUT ports, and the split is real: a
// port's values are published by the engine for anything that asks, a state
// payload is composed by the component itself.
//
// No `_index != undefined` guard: `addMsgListener` drops a non-index itself, and
// deliberately -- keyed by `undefined` a mailbox would be re-armed as index 0 on
// the next rebuild (see AudioEngine.addMsgListener).
export default {
  computed: {
    subIndexes() {return [this.config?._index]},
  },


  watch: {
    subIndexes(now, was) {
      if (String(now) == String(was)) return
      this.stateUnsub(was)
      this.stateSub()
    },
  },


  mounted()   {this.stateSub()},
  unmounted() {this.stateUnsub()},


  methods: {
    stateSub(list = this.subIndexes) {
      for (const i of list)
        this.$root.engine?.addMsgListener(i, this.onMessage)
    },


    stateUnsub(list = this.subIndexes) {
      for (const i of list)
        this.$root.engine?.removeMsgListener(i, this.onMessage)
    },
  },
}
