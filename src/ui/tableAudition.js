// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import resolveMedia, {audition} from '../engine/MediaResolve.js'

// Hearing a table from the browser before committing to it, on the component
// `auditionAt` names, {id, port}.  Worker only, so it leaves no undo entry (see
// MediaResolve.audition).  Shared by the face's own browser and the panel's
// Open (see Wavetable3D, panels/Wavetable.vue).
//
// `busy` is reactive where the host declares it, for an overlay while a table
// decodes.
export default {
  // Not reactive: audition bookkeeping only
  created() {
    this.auditioning = false
    this.token       = 0
  },


  methods: {
    // The token drops responses a newer selection has overtaken
    async onAudition(file) {
      const token = ++this.token
      const {id, port} = this.auditionAt
      this.busy = true

      if (await audition(id, port, file.uri, this.$root.engine) &&
          token == this.token) this.auditioning = true

      if (token == this.token) this.busy = false
    },


    // Back to whatever is committed: the resolver notices the worker holds a
    // table the config doesn't ask for and reloads the right one
    revert() {
      this.endAudition()
      if (!this.auditioning) return
      this.auditioning = false
      resolveMedia(this.$root.graph, this.$root.engine)
    },


    // ...or kept, by a pick: the commit resolves to the table already playing,
    // so the sound doesn't drop out
    keepAudition() {
      this.endAudition()
      this.auditioning = false
    },


    endAudition() {
      this.token++               // strand any audition still in flight
      this.busy = false
    },
  },
}
