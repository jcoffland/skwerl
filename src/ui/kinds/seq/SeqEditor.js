import NoteEditor from '../note/NoteEditor.vue'
import registry, {parse, stemName} from '../../../engine/MediaRegistry.js'
import {SeqKind}  from '../../../engine/kinds/SeqKind.js'
import {noCross}  from '../../editor/editorBase.js'
import {selTables} from '../../editor/tools.js'
import TOOLS from '../note/noteTools.js'
import {KEYW}     from '../note/noteDraw.js'
import {SeqEdit}  from './seqEdit.js'
import {SeqUI}    from './SeqUI.js'
import {PHOSPHOR} from '../../voiceColor.js'
import T from '../../theme.js'

// What a drag on an event does: MOVE it, in time alone, or set one of its
// values -- each drawn up the row in a color of its own.  They were one drag,
// so an event off the grid could not be given a velocity without snapping it,
// and the rest were a second row of bars under the first (Joseph, 2026-10-06).
const MODES = [
  {id: '',       name: 'Move',   icon: 'arrows'},
  {id: 'vel',    name: 'Vel',    icon: 'signal',         hue: PHOSPHOR.cyan},
  {id: 'pres',   name: 'Press',  icon: 'hand-pointer-o', hue: PHOSPHOR.green},
  {id: 'chance', name: 'Chance', icon: 'random',         hue: PHOSPHOR.gold},
  {id: 'range',  name: 'Velocity Range', icon: 'arrows-v', hue: 300},
]
const MODE_SEL = selTables(MODES)

// ...and the commands, less the one that works on pitch
const COMMANDS = TOOLS.filter(t => t.fn != 'invert')

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A sequence: a Beat Seq's pattern on show, or a seq clip's -- and a piano
// roll with no keys and one row (see docs/Clip_Kinds.md).  Events go anywhere,
// as long as they like, with the roll's tools, snap, time ranges, loop, banks,
// clipboard and commands; an event is as tall as the value its mode sets --
// how hard it is struck, unless one is picked (see MODES).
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


  // Every open is Move, as every open is Pointer: an editor that reopened
  // setting values is a trap
  data() {return {valueMode: ''}},


  computed: {
    pitched()  {return false},
    tools()    {return COMMANDS},
    bankHelp() {return 'ui/SeqEditor:part.banks'},

    // The mode is the roll's expression, drawn on the events themselves and
    // with no row of its own
    expr()      {return this.valueMode},
    exprOn()    {return false},
    exprSel()   {return MODE_SEL},
    valueOf()   {return MODES.find(m => m.id == this.expr) ?? MODES[0]},
    exprTip() {
      return this.expr ? `${this.valueOf.name} — drag an event to set it, ` +
        'across several, or the selection' : 'Move — drag events in time'
    },
  },


  methods: {
    // --- one row ---------------------------------------------------------------
    // Nothing above or below it to fit (see editorBase.noCross)
    fitRows() {},


    // --- the modes -------------------------------------------------------
    setExpr(id) {
      this.valueMode = id
      this.draw()
    },


    // A value is where the pointer is up the row, and set by a press ON an
    // event: the space between them is the tools' still
    exprVal(y) {return this.mapOf().cOf(y)},
    inExpr(x, y) {
      return !!this.expr && KEYW <= x && this.rulerH <= y &&
        0 <= this.itemEdit.exprHit(0, x)
    },


    // ...drawn as tall as that value, in its color
    noteRect(i) {
      const r = NoteEditor.methods.noteRect.call(this, i)
      const m = this.valueOf
      return m.hue ? {...r, hue: m.hue,
        level: this.itemEdit.field(this.itemEdit.shown(0)[i])} : r
    },


    // ...and read off the row where the pointer is
    readoutValue(y) {
      const m = this.valueOf
      return m.id && this.rulerH <= y
        ? `${m.name.toLowerCase()} ${this.exprVal(y).toFixed(2)}` : ''
    },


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
      this.putPatterns(pats, 'open sequence', stemName(parse(uri).path))
    },
  },
}
