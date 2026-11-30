// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {portSub} from './portSub.js'


// What a view listens to on the message ring: the state its component publishes
// for it (see AudioComponent._mapStateParams and engine/VoicePlot).
//
// Nineteen views did the same three lines by hand -- add in `mounted`, remove
// in `unmounted`, off `config._index` -- and none of them followed the index
// when it MOVED.  Indexes are reallocated by a load, and a face element
// re-pointed at another leaf changes which one it means, so a view holding the
// old number listens to whatever now sits there.  Two hosts worked around that
// by folding `_index` into their remount key (UIView.subject,
// PanelView.subject); following it here is what a subscription should have done
// in the first place.
//
// The following and the letting go are `ui/portSub.js` now, shared with the
// other two kinds of subject; what is left here is which index this kind means.
//
// The view supplies `onMessage(msg)`.  One that listens on more than its own
// element -- a wave plot and its markers -- overrides `subIndexes`.
//
// `ui/liveInputs.js` is the same idea for INPUT ports, and the split is real: a
// port's values are published by the engine for anything that asks, a state
// payload is composed by the component itself.
export default {
  computed: {
    subIndexes() {return [this.config?._index]},
  },


  mounted() {
    this.stopState = portSub(this,
      () => this.subIndexes.map(index => ({key: 'state', index})),
      {message: (key, msg) => this.onMessage(msg)})
  },


  unmounted() {this.stopState?.()},
}
