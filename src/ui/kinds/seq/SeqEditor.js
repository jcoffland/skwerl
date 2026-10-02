import NoteEditor from '../note/NoteEditor.vue'
import registry   from '../../../engine/MediaRegistry.js'
import {SeqKind}  from '../../../engine/kinds/SeqKind.js'
import {noCross}  from '../../editor/editorBase.js'
import {selTables} from '../../editor/tools.js'
import TOOLS, {EXPRS} from '../note/noteTools.js'
import {SeqEdit}  from './seqEdit.js'
import {SeqUI}    from './SeqUI.js'
import T from '../../theme.js'

// What a sequence's expression row offers: pressure, chance and range.  Its
// velocity is the event's own height, and it has no pitch to glide between.
const EXPR_SEL = selTables(EXPRS.filter(l =>
  ['', 'pres', 'chance', 'range'].includes(l.id)))

// ...and the commands, less the one that works on pitch
const COMMANDS = TOOLS.filter(t => t.fn != 'invert')

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A sequence: a Beat Seq's pattern on show, or a seq clip's -- and a piano
// roll with no keys and one row (see docs/Clip_Kinds.md).  Events go anywhere,
// as long as they like, with the roll's tools, snap, time ranges, loop, banks,
// clipboard and commands; an event is as tall as it is struck hard, and the
// row under it is pressure, chance and range.
//
// So it IS the roll, told it has no pitch (see ui/kinds/note/noteDraw.pitched):
// what is here is the one row -- a cross axis with nothing to scroll or zoom --
// the velocity up it, the gestures that go with that (see seqEdit.js), and a
// sequence's own file.
//
// A module and not a `.vue`: a single-file component with no template is given
// an empty render of its own, and that is what it drew instead of the roll.
export default {
  name:      'SeqEditor',
  extends:   NoteEditor,
  mixins:    [noCross],
  prefsKind: 'seq',
  mediaKind: 'seq',


  created() {this.itemEdit = new SeqEdit(this)},


  computed: {
    pitched() {return false},
    exprSel() {return EXPR_SEL},
    tools()   {return COMMANDS},
  },


  methods: {
    // --- one row ---------------------------------------------------------------
    // Nothing above or below it to fit (see editorBase.noCross)
    fitRows() {},


    // ...and up it, how hard: an event's velocity is its height in the row
    mapOf() {
      const top = this.rulerH, h = Math.max(1, this.exprTop() - top)

      return {...NoteEditor.methods.mapOf.call(this),
        yOf: v => top + (1 - v) * h, ch: 0,
        cOf: y => clamp(1 - (y - top) / h, 0, 1)}
    },


    // Where a roll has its keys: how hard, up the row -- a tick a quarter, the
    // ends and the middle named, as a sample's amplitude is (see
    // SampleView.drawGutter)
    drawKeys(ctx, h) {
      const m = this.mapOf(), w = this.keyW

      ctx.save()
      ctx.fillStyle = T.scaleBg
      ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = T.scaleEdge
      this.line(ctx, w - 0.5, 0, w - 0.5, h)

      ctx.font         = '9px monospace'
      ctx.textAlign    = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillStyle    = T.scaleInk

      for (const v of [0, 0.25, 0.5, 0.75, 1]) {
        const y     = Math.round(m.yOf(v)) + 0.5
        const named = v % 0.5 == 0

        ctx.strokeStyle = named ? T.scaleTick : T.scaleTickDim
        this.line(ctx, w - 6, y, w, y)
        if (named)
          ctx.fillText(String(v), w - 8, clamp(y, m.top + 5, m.bottom - 5))
      }

      ctx.restore()
    },


    // Nothing to hear: an event has no pitch to play it at
    audition()     {},
    sendPreview()  {},
    previewAllOff() {},


    // --- the library -------------------------------------------------------------
    // What Save writes: the banks, or the one sequence a clip is
    mediaComp() {
      return {type: SeqUI.save,
        data: this.banked ? this.doc : SeqUI.saveData(this.doc)}
    },


    // A `.skwerl-seq`: its sequences into the banks, or its first into a clip
    // -- a row of steps as the events it plays (see SeqKind.patternsOf)
    async loadMedia(uri) {
      let pats

      try {
        pats = SeqKind.patternsOf(await registry.json(uri), this.barBeats)
      } catch (e) {
        return this.$root.message(`Could not read sequence: ${e.message}`)
      }

      if (!pats.length) return this.$root.message('No sequence in that file')
      this.putPatterns(pats, 'open sequence')
    },
  },
}
