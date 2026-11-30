<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import EQ from './EQ.vue'

// The four-band EQ's panel, which is the EQ's: it lays out the columns the
// component HAS rather than a fixed eight, so there is nothing here to say (see
// EQ.vue).
//
// A file all the same, because in this directory the FILE is the declaration --
// a class without one has no panel at all (see panels/index.js).  A copy of the
// options rather than the same object, so each file keeps its own identity in
// dev: the plugin stamps a hot-reload id onto whatever a `.vue` exports.
export default {...EQ, name: 'EQ4Panel'}
</script>
