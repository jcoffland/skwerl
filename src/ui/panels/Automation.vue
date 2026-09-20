<script>
import panelHost        from '../panelHost.js'
import AutomationEditor from '../../components/AutomationEditor.vue'
import ClipEditor       from '../../components/ClipEditor.vue'


// An Automation's lanes, all of them, on the song's own timeline.
//
// Not one lane: a lane is only worth anything against the others -- they share
// the axis, the zoom and the play head -- so clicking any of them opens the
// stack, on the one that was clicked (see components/AutomationEditor.vue).
//
// The only thing this panel does that the generic composition could not is
// exactly that: the editor is the stack, not an element of the face.
// ...and ONE clip's curve is the other view this panel has.  Two views and not
// one with a mode: they edit different things over different axes and want
// different toolbars, and jamming the curve editor into the stack left every
// Automation control on the bar with no lanes under it (Joseph, 2026-09-19).
//
// Which is up is the PANEL's state, not the editor's: an editor that owned it
// would have to keep drawing itself while the other one was on show.
export default {
  name:       'AutomationPanel',
  components: {AutomationEditor, ClipEditor},
  mixins:     [panelHost],
  panelIcon:  'fa-sliders',


  data() {return {editing: null}},


  computed: {lane() {return this.ui?.index ?? 0}},


  watch: {
    // A different component in the panel is a different stack: whatever clip
    // was open belonged to the last one
    id() {this.editing = null},
  },


  methods: {
    onEdit(at) {this.editing = at},
    onClose() {this.editing = null},
  },
}
</script>


<template lang="pug">
ClipEditor(v-if="editing", :compID="id", :comp="comp", :lane="editing.lane",
  :at="editing.at", @close="onClose")

AutomationEditor(v-else, :compID="id", :comp="comp", :lane="lane",
  @edit="onEdit")
</template>
