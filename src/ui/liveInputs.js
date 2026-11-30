// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {curOf, valOf, soundingOf} from './voiceValues.js'
import {portSub} from './portSub.js'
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
// SampleFace's markers).  Numeric inputs only: an enum's `_actual` is a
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
  },


  // Message indexes are reallocated on load, so a view follows its ports -- and
  // lets go of them on unmount.  Both are portSub's, shared with the other
  // kinds of subject; the port set itself is fixed, so what moves is which
  // index each one means.
  //
  // `drop` is why the values are cleared: a port whose index moved is a
  // different port, and what was read for the old one would otherwise be drawn
  // until the first message off the new one arrives.
  mounted() {
    this.stopLive = portSub(this,
      () => this.livePorts.map(port =>
        ({key: port, index: this.leaf?.inputs?.[port]?._index})),
      {live: true,
        message: (port, msg) => this.liveVals[port] = msg.data,
        drop:    port => delete this.liveVals[port]})
  },


  unmounted() {this.stopLive?.()},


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
  },
}
