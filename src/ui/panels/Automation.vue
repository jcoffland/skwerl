<script>
import panelHost        from '../panelHost.js'
import AutomationEditor from '../../components/AutomationEditor.vue'


// An Automation's lanes, all of them, on the song's own timeline.
//
// Not one lane: a lane is only worth anything against the others -- they share
// the axis, the zoom and the play head -- so clicking any of them opens the
// stack, on the one that was clicked (see components/AutomationEditor.vue).
//
// The only thing this panel does that the generic composition could not is
// exactly that: the editor is the stack, not an element of the face.
export default {
  name:       'AutomationPanel',
  components: {AutomationEditor},
  mixins:     [panelHost],
  panelIcon:  'fa-sliders',


  computed: {lane() {return this.ui?.index ?? 0}},
}
</script>


<template lang="pug">
AutomationEditor(:compID="id", :comp="comp", :lane="lane")
</template>
