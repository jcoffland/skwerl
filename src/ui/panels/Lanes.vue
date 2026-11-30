<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost        from '../panelHost.js'
import stateSub         from '../stateSub.js'
import LanesEditor      from '../lanes/LanesEditor.vue'
import CurveEditor      from '../kinds/curve/CurveEditor.vue'
import SeqEditor        from '../kinds/seq/SeqEditor.js'
import NoteEditor       from '../kinds/note/NoteEditor.vue'
import SampleClipEditor from '../kinds/sample/SampleClipEditor.vue'
import {uiOf}           from '../kinds/index.js'
import {phaseOf, clipEnd} from '../../engine/clips.js'
import {barBeats}       from '../../engine/MusicalTime.js'
import {markRaw}        from 'vue'


// The editors a clip may open into, by the name its kind gives (see
// ui/kinds/).  Named rather than imported at the point of use, so adding
// a kind is an entry in that table and an import here -- and so this panel
// never switches on a kind itself.
const EDITORS = {
  CurveEditor:      markRaw(CurveEditor),
  SeqEditor:        markRaw(SeqEditor),
  NoteEditor:       markRaw(NoteEditor),
  SampleClipEditor: markRaw(SampleClipEditor),
}


// A Lanes component's lanes, all of them, on the song's own timeline.
//
// Not one lane: a lane is only worth anything against the others -- they share
// the axis, the zoom and the play head -- so clicking any of them opens the
// stack, on the one that was clicked (see ui/lanes/LanesEditor.vue).
//
// The only thing this panel does that the generic composition could not is
// exactly that: the editor is the stack, not an element of the face.
// ...and ONE clip's curve is the other view this panel has.  Two views and not
// one with a mode: they edit different things over different axes and want
// different toolbars, and jamming the curve editor into the stack left every
// stack control on the bar with no lanes under it (Joseph, 2026-09-19).
//
// Which is up is the PANEL's state, not the editor's: an editor that owned it
// would have to keep drawing itself while the other one was on show.
//
// ...and it survives the panel being thrown away, per component, because
// selecting another component and coming back must not decide whether you are
// still in the clip you were editing.  It did: a component with no panel view
// left this one MOUNTED, so the clip was still open; one with a panel view
// remounted it, which closed the clip.  Two ways back from the same gesture
// (Joseph, 2026-09-22).
//
// Not in `comp.data`: what is open is not part of the project, and saving it
// would put a cursor position in the file.
const OPEN = new Map()

export default {
  name:       'LanesPanel',
  components: {LanesEditor},
  mixins:     [panelHost, stateSub],
  panelIcon:  'fa-sliders',


  data() {
    return {
      editing: OPEN.get(this.id) ?? null,
      pos:     -1,     // where the Lanes is playing, in bars (the worker)
    }
  },


  computed: {
    // The ROW that was clicked on the face, which is what the stack opens on
    lane() {return this.ui?.grow ?? 0},

    clip() {
      if (!this.editing) return null

      return this.comp?.data?.lanes?.[this.editing.lane]
        ?.clips?.[this.editing.at]
    },


    // Which editor the open clip wants, and NOTHING where none is open.
    //
    // That second half is not free: `uiOf(undefined)` answers CURVE, because
    // a clip with no `kind` is a curve -- which is right, and means a missing
    // clip resolves to the curve editor just as a real one does.  So the guard
    // has to be the clip, not what its kind would open.  Guarding on this
    // instead of on `editing` is what crashed the panel the moment a Lanes was
    // selected (Joseph, 2026-09-20).
    editor() {
      if (!this.editing || !this.clip) return null

      return EDITORS[uiOf(this.clip.kind).editor] ?? null
    },


    // ...and the element it is opened ON: the clip, or what its kind keeps
    // its content under (see ClipUI.payload) -- a note or a seq clip IS a
    // pattern, and its editor is handed the clip.
    // The same element an editor gets from its own component's face, so no
    // editor knows which it was opened from (see docs/Clip_Kinds.md).
    el() {
      if (!this.clip) return null

      const {lane, at} = this.editing
      return {data: ['lanes', lane, 'clips', at, ...uiOf(this.clip.kind).payload]}
    },


    // ...and where the Lanes is playing, in that editor's units, while it is
    // playing this clip (see ClipUI.headOf)
    head() {
      const c = this.clip
      if (!c || this.pos < c.at || clipEnd(c) <= this.pos) return -1

      const beats = barBeats(this.$root.timeSig)
      return uiOf(c.kind).headOf(c, phaseOf(c, this.pos, beats), beats)
    },

    // The Lanes' own head, as its editor subscribes to it (see stateSub)
    subIndexes() {return [this.comp?.state?.curve?._index]},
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
    onMessage(msg) {this.pos = msg.data},
  },
}
</script>


<template lang="pug">
//- Whatever the clip's KIND names, not CurveEditor by assumption: a curve opens
//- the curve editor, and the other three open theirs (see ui/kinds/).  Every
//- one is handed the same props (see docs/Clip_Kinds.md).
component(v-if="editor", :is="editor", :compID="id", :comp="comp", :el="el",
  :head="head", @close="onClose")

LanesEditor(v-else, :compID="id", :comp="comp", :lane="lane",
  @edit="onEdit")
</template>
