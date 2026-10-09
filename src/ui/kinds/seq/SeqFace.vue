<script>
import NoteFace  from '../note/NoteFace.vue'
import SeqEditor from './SeqEditor.js'
import registry  from '../../../engine/MediaRegistry.js'
import {SeqKind} from '../../../engine/kinds/SeqKind.js'


// The `beatseq` face element: the pattern on show, fitted to its box with the
// play head across it -- and, in a PANEL, the editor instead (see
// ui/kinds/seq/SeqEditor.js).
//
// The piano roll's face, told it has no pitch (see NoteFace,
// ui/kinds/note/noteDraw.pitched): one row, each event as tall as it is struck.
export default {
  name:       'SeqFace',
  extends:    NoteFace,
  // Read off the options as they are written, which `extends` does not reach
  // (see panels/registry.viewFor): a Beat Seq without them had no panel at all
  panel:      true,
  panelMin:   180,
  panelIcon:  'fa-th',
  components: {SeqEditor},


  computed: {
    pitched() {return false},
  },


  methods: {
    // A sequence dropped from the library (see UIView) replaces this bank --
    // its first, a row of steps as the events it plays
    async onMediaDrop(uri) {
      try {
        const [pat] = SeqKind.patternsOf(await registry.json(uri), this.barBeats)
        if (!pat) return this.$root.message('No sequence in that file')

        this.hostEdit([['set', this.patPath, pat]],
          [['set', this.patPath, this.pattern]], 'load sequence')

      } catch (e) {
        this.$root.message(`Could not load sequence: ${e.message}`)
      }
    },
  },
}
</script>


<template lang="pug">
.piano-roll.el-stack(:title="inPanel ? null : 'Click to edit'")
  SeqEditor(v-if="inPanel", :compID="compID", :comp="comp", :el="ui",
    :head="playhead", :headBank="playBank")
  canvas(v-else, ref="canvas")
</template>
