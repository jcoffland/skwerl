<script>
import panelHost        from '../panelHost.js'
import LanesEditor from '../../components/LanesEditor.vue'
import ClipEditor       from '../../components/ClipEditor.vue'
import BeatSeqEditor   from '../../components/BeatSeqEditor.vue'
import PianoRollEditor from '../../components/PianoRollEditor.vue'
import SampleClipEditor from '../../components/SampleClipEditor.vue'
import {paintOf}        from '../clipPaint.js'
import {markRaw}        from 'vue'


// The editors a clip may open into, by the name its kind gives (see
// ui/clipPaint.js).  Named rather than imported at the point of use, so adding
// a kind is an entry in that table and an import here -- and so this panel
// never switches on a kind itself.
const EDITORS = {
  ClipEditor:      markRaw(ClipEditor),
  BeatSeqEditor:   markRaw(BeatSeqEditor),
  PianoRollEditor: markRaw(PianoRollEditor),
  SampleClipEditor: markRaw(SampleClipEditor),
}


// Where the open clip's PAYLOAD lives, which is what an editor opened on a bag
// is given.  The curve editor takes the whole clip -- it edits the region and
// the length as well as the shape -- so it is the one that does not want this.
const PAYLOAD = {seq: 'seq', note: 'notes'}


// A Lanes component's lanes, all of them, on the song's own timeline.
//
// Not one lane: a lane is only worth anything against the others -- they share
// the axis, the zoom and the play head -- so clicking any of them opens the
// stack, on the one that was clicked (see components/LanesEditor.vue).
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
//
// ...and it survives the panel being thrown away, per component, because
// selecting another component and coming back must not decide whether you are
// still in the clip you were editing.  It did: a component with no panel view
// left this one MOUNTED, so the clip was still open and its session still had
// the undo stack; one with a panel view remounted it, which closed the clip and
// pushed the session's one entry onto the project.  Two ways back from the same
// gesture (Joseph, 2026-09-22).
//
// Not in `comp.data`: what is open is not part of the project, and saving it
// would put a cursor position in the file.
const OPEN = new Map()

export default {
  name:       'LanesPanel',
  components: {LanesEditor},
  mixins:     [panelHost],
  panelIcon:  'fa-sliders',


  data() {return {editing: OPEN.get(this.id) ?? null}},


  computed: {
    lane() {return this.ui?.index ?? 0},

    clip() {
      if (!this.editing) return null

      return this.comp?.data?.lanes?.[this.editing.lane]
        ?.clips?.[this.editing.at]
    },


    // Which editor the open clip wants, and NOTHING where none is open.
    //
    // That second half is not free: `paintOf(undefined)` answers CURVE, because
    // a clip with no `kind` is a curve -- which is right, and means a missing
    // clip resolves to the curve editor just as a real one does.  So the guard
    // has to be the clip, not what its kind would open.  Guarding on this
    // instead of on `editing` is what crashed the panel the moment a Lanes was
    // selected (Joseph, 2026-09-20).
    editor() {
      if (!this.editing || !this.clip) return null

      return EDITORS[paintOf(this.clip.kind).editor] ?? null
    },


    // ...and the path it is opened ON.  A seq or a note editor edits its own
    // component's data unless it is handed one of these, so this is what points
    // it at the CLIP instead (see BeatSeqEditor.bag, rollDraw.patPath).
    //
    // A note clip IS a pattern -- `{notes, bars}` against a roll's
    // `{notes, len}` -- so the roll is handed the clip itself; a seq clip keeps
    // its pattern under `seq`, so that is what the step editor is handed.
    bag() {
      const key = PAYLOAD[this.clip?.kind]
      if (!this.editing || key == undefined) return null

      const base = ['data', 'lanes', this.editing.lane, 'clips',
        this.editing.at]

      return key == 'notes' ? base : [...base, key]
    },


    // ...and where the CLIP ITSELF lives, which is not always the same place: a
    // seq clip's editor is opened on the pattern under `seq`, and the play
    // region is the clip's (see components/BeatSeqEditor.clipAt)
    clipAt() {
      return this.editing && this.clip
        ? ['data', 'lanes', this.editing.lane, 'clips', this.editing.at] : null
    },
  },


  watch: {
    // A different component is a different set of clips, so what was open under
    // the last one is put away -- and what was open under THIS one comes back
    id(now) {this.editing = OPEN.get(now) ?? null},

    // ...and remembered, so it is still there however this panel was got back to
    editing(at) {
      if (at) OPEN.set(this.id, at)
      else OPEN.delete(this.id)
    },
  },


  // A clip that has gone -- the lane deleted, the clip removed -- is not a clip
  // to reopen.  Checked on the way in rather than on the way out: what happened
  // to it may have happened while this panel was not mounted at all.
  created() {
    if (this.editing && !this.clip) this.editing = null
  },


  methods: {
    onEdit(at) {this.editing = at},
    onClose() {this.editing = null},
  },
}
</script>


<template lang="pug">
//- Whatever the clip's KIND names, not ClipEditor by assumption: a curve opens
//- the curve editor, and the other three open theirs (see ui/clipPaint.js)
//- Both, and they are different things: `at` is the INDEX of the clip on its
//- lane, which is what the curve editor edits by, and `bag` is the PATH to the
//- payload, which is what a seq or note editor is opened on.  An editor reads
//- whichever of the two it declares.
component(v-if="editor", :is="editor", :compID="id", :comp="comp",
  :lane="editing.lane", :at="editing.at", :bag="bag", :clipAt="clipAt",
  @close="onClose")

LanesEditor(v-else, :compID="id", :comp="comp", :lane="lane",
  @edit="onEdit")
</template>
