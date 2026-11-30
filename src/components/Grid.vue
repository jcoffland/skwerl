<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import GridPortMap       from './GridPortMap.js'
import GridPanZoom       from './GridPanZoom.vue'
import GridSelection     from './GridSelection.vue'
import GridComponent     from './GridComponent.vue'
import GridConnection    from './GridConnection.vue'
import GridPort          from './GridPort.vue'
import GridMinimap       from './GridMinimap.vue'
import PopupMenu         from './PopupMenu.vue'
import ConnectGridAction from './ConnectGridAction.js'
import MoveGridAction    from './MoveGridAction.js'
import ResizeGridAction  from './ResizeGridAction.js'
import PanGridAction     from './PanGridAction.js'
import SelectGridAction  from './SelectGridAction.js'
import DragGridAction    from './DragGridAction.js'
import Connection        from '../engine/Connection.js'
import ComponentRegistry from '../engine/ComponentRegistry.js'
import panel             from './panelState.js'
import {openPanel}       from '../ui/panels/index.js'
import {modalOpen}       from './Dialog.vue'
import {dragKind, dragKinds, mediaURIs, draggedURIs, previewing}
  from './mediaDrag.js'
import {entryTakes}       from './mediaTarget.js'
import {buildCompound, ungroupCompound, renameCommands, GRID_CELLS}
  from '../engine/Compound.js'
import {replaceCommands} from '../engine/Libraries.js'
import {growSize, growCount} from '../engine/grow.js'
import {layoutOf, layoutFor, moveTo, previewMoves}
  from '../engine/layout.js'
import {stripEdit, stripsTo, stripWire, settleStrips, pendingGraph, heldPorts,
  OWNED} from '../engine/strips.js'
import {usedPorts, replacementsFor} from '../engine/replace.js'
import {makeRoom, clearFor} from './makeRoom.js'
import {extract, parseClip, reID, origin, holdClip, heldClip}
  from '../engine/Clipboard.js'
import {mouseAct, isPrimary, ctrlKey, extend} from '../ui/pointer.js'
import {typing, ownsKeys, unclaimed} from '../ui/keys.js'
import {computed, toRaw} from 'vue'
import * as carried    from '../engine/Carried.js'
import {writeTables}    from '../engine/blobTable.js'


const rectanglesOverlap = (a, b) => {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x ||
    a.y + a.height <= b.y || b.y + b.height <= a.y)
}


const portsEqual = (a, b) => {
  return a?.id == b?.id && a?.port == b?.port && a?.out == b?.out
}


const CLIP_EVENTS = ['copy', 'cut', 'paste']

// ...and the presses a clipboard event has to be told apart from (see onMouseBtn)
const MOUSE_EVENTS = ['mousedown', 'mouseup']

// Arrow keys move the selection, a cell at a time
const NUDGE = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

// How long the arrows have to stop before a run of them lands as one move
const NUDGE_SETTLE = 300

// Cells a paste steps by, looking for room, before giving up
const PASTE_TRIES = 64

// How near the dot over a wired input a press has to land to take the wire off
// it (see onPortDown).  The dot's own radius -- 8px border-box -- in canvas
// coordinates, which is where it is drawn, so this tracks it at every zoom.
const PORT_GRAB = 5

// Something else owns the clipboard: a text field, or anything open in a dialog.
// A clipboard event carries no useful target, so this asks the document -- what
// counts as typing is the same test everything else uses (see ui/keys.js).
const clipTaken = () =>
  typing(document.activeElement) || !!document.querySelector('dialog[open]')


export default {
  name: 'Grid',
  mixins: [GridPanZoom, GridSelection],
  components: {GridComponent, GridConnection, GridPort, GridMinimap,
    PopupMenu},
  // Where in a compound this graph is, so what a click opens is addressed the
  // way everything else addresses a leaf (see GraphPane, uiElement.elCompID)
  inject: {compoundPath: {default: ''},
    uiEdit:  {default: false},   // laying out a face: the band picks elements
    faceSel: {default: null}},   // ...and this is what it picks into


  props: {
    graph: {type: Object, default: () => {}},
    // The compound these are the internals of, where they are some compound's.
    // Its face holds strips that nothing in here wires (see settle).
    compound: {type: Object, default: null},
    // Every component that can be added -- the classes and the shipped library
    // entries -- which is also everything a component can be swapped FOR.
    // Named for what it is, since `components` here is what is on the grid.
    palette: {type: Array, default: () => []},
  },


  data() {
    return {
      action:      null,
      snapPort:    null,
      portMap:     new GridPortMap,
      pendingComp: null,  // palette drag on its way here (see GraphPane)
      menuCell:    null,  // where the canvas menu was opened, in cells
      pasteOK:     false, // ...and whether there was anything to paste there
      dragPos:     null,  // the pointer, in window px, while it is still off us
    }
  },


  // The scale everything on the canvas is drawn at, so an element measured in
  // window px can be put back in the px the graph is laid out in (see UIView)
  provide() {return {portMap: this.portMap, gridZoom: computed(() => this.zoom)}},


  // Where the pointer last was, in cells; a paste lands there.  The arrow move
  // waiting to be recorded (see nudgeSelection).  The button pressed this turn
  // (see onMouseBtn).  And the settle's bookkeeping: how many command blocks
  // are open, the wiring changes waiting to be answered, those a hold is
  // keeping back (see hold), and whether we are inside the answer.
  //
  // None of it is reactive: nothing renders from any of it, and the positions a
  // nudge moves are the components' own.
  created() {
    this.lastCell    = null
    this.mouseBtn    = null
    this._nudge      = null
    this._nudgeTimer = 0
    this.blockDepth  = 0
    this.held        = null
    this.pending     = []
    this.settling    = false
    this.carried     = null   // a library drag's components (see carryMedia)
  },


  computed: {
    container()     {return this.$refs.container},
    actionType()    {return this.action?.type},
    contentBounds() {return this.portMap.bounds},


    // What is on the grid AS DRAWN: the graph, whatever a drag is carrying over
    // it, and wherever a drag has pushed the rest out of its way.  The push is a
    // preview and lives on the action, so it is gone the moment the drag is --
    // nothing in the graph moves until the drop is taken (see makeRoom.clearFor
    // and MoveGridAction).
    components() {
      let comps = this.graph.components || {}

      if (this.actionType == 'drag')
        comps = {...comps, ...this.action.components}

      return previewMoves(comps, this.action?.pushed)
    },


    connections() {
      let cons = this.graph?.connections ?? []
      if (this.actionType == 'drag')
        cons = cons.concat(this.action.connections ?? [])

      return cons
    },


    // Which of each component's ports have something on them, by side.  A
    // growing component greys the channels that do not (see engine/grow.js);
    // nothing else reads it, so it is one pass over the wires rather than a
    // lookup per element.  Both sides, because a component may grow on either.
    wired() {
      const map  = {}
      const side = (id, key) =>
        (map[id] ??= {in: new Set(), out: new Set()})[key]

      for (const con of this.connections) {
        side(con.dstID, 'in').add(con.dstPort)
        side(con.srcID, 'out').add(con.srcPort)
      }

      return map
    },


    // A grabbable dot at each connected input, drawn above the components so
    // controls (knobs) can't swallow the pointer — detach/reroute like a port
    inputPorts() {
      const dots = []
      for (const con of this.connections) {
        const pos = this.portMap.getPortPosition(con.dstID, con.dstPort, false)
        if (!pos) continue

        const comp = this.graph.components?.[con.dstID]
        dots.push({
          key:    this.getConnectionID(con),
          label:  `${con.dstID}.${con.dstPort}`,
          pos,
          config: comp?.inputs?.[con.dstPort] ?? {},
          active: portsEqual({id: con.dstID, port: con.dstPort, out: false},
            this.snapPort),
        })
      }
      return dots
    },


    // Wires touching the hovered port, so grabbing either end lights the whole
    // run -- the masked middle otherwise makes what is wired to what
    // unreadable.  An output can feed several inputs, hence a set.
    hotCons() {
      const p   = this.snapPort
      const ids = new Set

      if (p) for (const con of this.connections)
        if (p.out ? con.srcID == p.id && con.srcPort == p.port
                  : con.dstID == p.id && con.dstPort == p.port)
          ids.add(this.getConnectionID(con))

      return ids
    },


    // What a drag is carrying.  Both the dragged components and the ones that
    // parted for them move under the pointer at once, so which is which has to
    // be said (see GridComponent's `dragging`, makeRoom.clearFor).
    dragIds() {
      const a = this.action
      if (!a?.moved) return null    // not until it has travelled a whole cell

      if (a.type == 'drag') return new Set(Object.keys(a.components ?? {}))
      if (a.type == 'move') return new Set(Object.keys(a.comps ?? {}))

      return null
    },


    // Reliable dependency for watching selection changes (iterating the Set
    // tracks add/delete/clear); emitted up so the side panel can follow.
    selectedArray() {return [...this.selection]},


    canvasMenu() {
      return [
        {name: 'paste', label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !this.pasteOK},
        {type: 'separator'},
        {name: 'fit', label: 'Zoom to fit', icon: 'Maximize'}]
    },


    // The palette drag before it gets here: the component itself under the
    // pointer, at the size and zoom it will land at, so the drag action's
    // snapped preview takes over without anything changing (see onDocDrag).
    ghost() {
      const comp = this.pendingComp
      if (!comp || !this.dragPos) return null
      const cell = this.scaledGridSize

      return {comp, style: {
        left: `${this.dragPos.x - layoutOf(comp).width  * cell / 2}px`,
        top:  `${this.dragPos.y - layoutOf(comp).height * cell / 2}px`,
      }}
    },
  },


  watch: {
    // A pending nudge belongs to the selection it was made with, so it lands
    // before that changes -- including the delete that empties it
    selectedArray(v) {
      this.commitNudge()
      this.$emit('selection', v)
    },


    // The palette is a tab of the bottom panel, so a drag out of it spends most
    // of its life off the grid, where nothing is drawing it: follow the pointer
    // there too, wherever it goes.
    pendingComp(comp) {
      if (comp) document.addEventListener('dragover', this.onDocDrag)
      else {
        document.removeEventListener('dragover', this.onDocDrag)
        this.dragPos = null
      }
    },
  },


  mounted() {
    document.addEventListener('keydown', this.onKeyDown)
    for (const t of CLIP_EVENTS) document.addEventListener(t, this.onClipboard)
    for (const t of MOUSE_EVENTS)
      document.addEventListener(t, this.onMouseBtn, true)
    this.$emit('selection', this.selectedArray)
  },


  beforeUnmount() {
    this.commitNudge()   // don't lose a nudge that hasn't settled yet
    this.abortAction()   // ...nor leave a gesture's group open behind it
    document.removeEventListener('keydown', this.onKeyDown)
    for (const t of CLIP_EVENTS) document.removeEventListener(t, this.onClipboard)
    for (const t of MOUSE_EVENTS)
      document.removeEventListener(t, this.onMouseBtn, true)
    document.removeEventListener('dragover', this.onDocDrag)
  },


  methods: {
    cancelAction() {this.action = null},


    // Where a drag in progress has pushed `id` to, if it has.  The grid draws
    // it from its own config with this beside it: `components` has a moved
    // COPY, which is right for everything that asks where things are.
    pushedOf(id) {return this.action?.pushed?.[id]},


    // Whatever was live is BACKED OUT, not merely forgotten: a connect drag
    // cuts its wire the moment it starts, so dropping the action without
    // cancelling it lost the wire with nothing to put it back.
    startAction(action, e) {
      this.commitNudge()   // it moves what a drag is about to move
      this.abortAction()
      this.action = action
      this.action.onStart(e)  // Note, must call via this for reactivity
    },


    endAction(e) {
      if (this.action) this.action.onEnd(e)
      this.cancelAction()
    },


    // Esc backs out of a drag in progress: the action puts back whatever it
    // changed live and nothing reaches the history.  The pointer is still
    // captured, so the release that follows finds no action and does nothing.
    // True when there was a drag to back out of -- App asks before letting Esc
    // mean anything else.
    abortAction() {
      if (!this.action) return false
      this.action.onCancel()
      this.cancelAction()
      return true
    },


    // A gesture's changes, held to be one step or none (see History.hold): a
    // connect drag cuts its wire live, to be heard, and puts it back if it is
    // dropped where it was.  What its wiring does to the strips waits for the
    // release -- a strip freed by the cut goes only if the cut is kept.
    hold() {
      this.held = []
      return this.$root.holdIn(this.$root.gridScope())
    },


    // ...and let go: kept, what it held back is settled first, inside it, so
    // one undo puts back the wire and its strip together
    release(h, commit, desc) {
      const held = this.held ?? []
      this.held  = null

      if (commit) {
        this.pending.push(...held)
        this.settle()
      }

      this.$root.releaseHold(h, commit, desc)
    },


    capturePointer(e) {this.$refs.canvas.setPointerCapture(e.pointerId)},


    onKeyDown(e) {
      if (modalOpen()) return

      // Any other keystroke lands the pending nudge first: it is a move like
      // any other, and Ctrl-Z has to find it in the history to undo it
      const dir = NUDGE[e.key]
      if (!dir) this.commitNudge()

      if (e.key == 'Escape' && this.action) {
        e.preventDefault()
        return this.abortAction()
      }

      // Delete is about the grid's OWN selection, so it waits on the keyboard
      // the same way the arrows below it do: an editor in the panel has a
      // selection of its own, and Delete there was taking a component out of
      // the graph behind it whenever that selection happened to be empty.
      if (e.key == 'Delete' || e.key == 'Backspace') {
        if (typing(e.target) || !this.answersKeys()) return
        e.preventDefault()
        this.deleteSelection()
      }

      // The arrows move what is selected -- but only while the grid HOLDS the
      // keyboard: a panel editor has its own selection and its own arrows, and
      // so does a face being laid out on top of this one (see
      // NoteEditor.onKeys, FaceEditor.onKeyDown, ui/editorKeys.js).
      if (dir && !typing(e.target) && this.answersKeys()) {
        e.preventDefault()
        this.nudgeSelection(dir[0], dir[1])
      }
    },


    hasKeys() {return this.$el.contains(document.activeElement)},


    // Whether a grid-scoped shortcut should ACT: the grid holds the keyboard,
    // or nobody does (see ui/keys.js).  Deliberately not hasKeys() -- takeFocus
    // reads that to decide whether to TAKE the keyboard, and it has to stay
    // false while the keyboard is going begging or nothing would ever claim it.
    answersKeys() {return this.hasKeys() || unclaimed()},


    // A press anywhere in the grid gives it the keyboard, so the arrows are
    // about what is selected HERE -- unless the press landed on something that
    // answers keys itself, which focusing the grid would take them away from.
    // Capture phase: a press on a component stops propagating in some of its
    // branches (see onComponentPointerDown), and this must not depend on which.
    takeFocus(e) {
      if (ownsKeys(e.target)) return
      if (!this.hasKeys()) this.$el.focus({preventScroll: true})
    },


    onComponentPointerDown(id, e) {
      // A middle press belongs to the canvas underneath, which pans by it: a
      // component must not swallow the gesture just by being in the way
      if (!isPrimary(e)) return

      // Where on the component the press landed: its body -- the plot, or
      // anywhere its controls do not take the press -- or its header, which
      // counts as much, since a component whose body is all canvas has views
      // that take the press for themselves.  And which of its ELEMENTS, so
      // pressing one opens what THAT is a view of where the class has no panel
      // of its own (a Lanes opens on the lane you pressed).
      const el   = e.target.closest('[data-ui-index]')
      const onIt = !!e.target.closest('.component-body, .component-header')
      const at   = el ? +el.dataset.uiIndex : -1

      this.capturePointer(e)

      // Ctrl DRAGS a copy and CLICKS a selection toggle -- the action decides
      // which by whether the pointer travelled (see DragGridAction.onEnd), so
      // nothing is selected up front and a click that copies nothing leaves
      // the selection alone.  The controls let Ctrl through rather than
      // opening their editors.
      if (ctrlKey(e)) {
        this.startAction(new DragGridAction(this, false, id), e)
        e.stopPropagation()

      // A port answers for the press before the selection does, or Shift on an
      // output -- the fan-out grab -- only ever reached the canvas handler,
      // which tests the port FIRST, and a port over its own component moved the
      // component instead (see ConnectGridAction.onStart).
      } else if (this.snapPort)
        this.startAction(new ConnectGridAction(this, extend(e)), e)

      else if (extend(e)) {
        // Shift adds; Ctrl toggles (above).  Shift used to toggle too, so two
        // keys did one job and nothing extended a selection (see
        // docs/Mouse_Input.md).
        e.stopPropagation()
        this.addSelect(id)
        this.startAction(new MoveGridAction(this, id), e)

      } else {
        this.groupSelect(id)
        // A plain press replaces whatever was picked, here as anywhere else:
        // the elements on a component are not what this press is about
        if (this.faceSel) this.faceSel.keys = new Set()
        this.startAction(new MoveGridAction(this, id), e)
      }

      // The panel follows the selection, and it is claimed HERE -- in the same
      // tick the selection is made, so one render settles both.  Waiting for
      // the release to tell a click from a drag meant the selection reached the
      // panel first and the inspector came up for the length of the click.
      //
      // So a drag opens the panel too, which is right: the panel is about what
      // is selected, and a drag selects.
      if (onIt) this.showInPanel(id, at)
    },


    // Its own panel, or -- for a component that has none -- the inspector.  One
    // decision, in one place: nothing else may set the tab for a component (see
    // BottomPanel.applyTab).
    //
    // Not `openPanel`: that is the import this calls, and a method of the same
    // name resolves to the import from in here but to the method from anywhere
    // else -- which is a trap rather than a convenience.
    showInPanel(id, at) {
      const comp = this.components[id]
      if (!comp) return

      const path = [this.compoundPath, id].filter(Boolean).join('/')
      if (!openPanel({id: path, comp, ui: comp.ui?.[at]}))
        panel.setTab('inspector')
    },


    // A press ON a wire's end takes the wire, ahead of anything inside the
    // component it lands on.  The dot over a wired input is a marker with no
    // hit box of its own (see .grid-port), so the press it used to answer for
    // now reaches whatever is under it -- and a control swallows it before any
    // handler here runs (see BaseCtrl.onPointerDown), which left a wire into a
    // knob or a button unremovable by mouse.  The CAPTURE phase is the only
    // place ahead of the control.
    //
    // PORT_GRAB and not findNearByPort's snap: a wire lands in the MIDDLE of a
    // knob (see UIView.anchors), so a snap-wide grab would take the whole
    // control with it.  Only a WIRED input, so an unwired knob still turns
    // from its centre, and only an input, since an output under a control had
    // no dot to press either way.
    onPortDown(e) {
      if (this.action || !isPrimary(e) || ctrlKey(e)) return

      const port = this.portMap.findNearByPort(this.getRelativeCoords(e),
        PORT_GRAB)
      if (!port || port.out || !this.findConnection(port.id, port.port)) return

      e.stopPropagation()
      this.capturePointer(e)
      this.snapPort = port
      this.startAction(new ConnectGridAction(this, extend(e)), e)
    },


    onPointerDown(e) {
      const act = mouseAct(e)
      if (!act) return

      // Nothing on the canvas acts on the right button -- the menu is opened by
      // `contextmenu`, not by the press -- and CAPTURING one steals that menu: a
      // captured pointer retargets everything that follows to the element
      // holding the capture, so a right press on a component arrived at the
      // canvas and opened the GRAPH's menu instead of the component's.  Only
      // what this handler actually handles is taken, as a control does it (see
      // BaseCtrl.onPointerDown).
      if (act == 'remove') return

      this.capturePointer(e)
      this.onPinchStart(e)

      if (this.action) return

      // Middle drags the view, over components as much as over empty space --
      // which is the point, since at any useful zoom there is no empty space
      // left to grab.  It was Shift, and only on empty canvas, so panning a
      // crowded graph meant the minimap or nothing (see docs/Mouse_Input.md).
      if (act == 'pan') return this.startAction(new PanGridAction(this), e)
      if (act != 'primary') return

      // Laying out a face, the band picks UI ELEMENTS instead of components:
      // that is what a drag from the canvas is FOR in that mode, and picking
      // them one at a time was the whole of it (see UIView, faceSel).
      //
      // Only where there are elements to pick: an element is a drag source
      // only inside a compound (see UIView.isAddSrc), so at the project root
      // the mode has nothing to act on and the band means components, whatever
      // the flag says.  It is what the band DOES that is decided here, and a
      // band that selects nothing at all is not a mode, it is a dead gesture.
      const ui = !!this.uiEdit && !!this.faceSel && !!this.compoundPath

      // Shift keeps what is selected and adds to it; a plain drag replaces
      if (!extend(e) && !ctrlKey(e)) {
        this.clearSelection()
        if (ui) this.faceSel.keys = new Set()
      }

      if (this.snapPort)
        this.startAction(new ConnectGridAction(this, extend(e)), e)
      else this.startAction(new SelectGridAction(this, ui), e)
    },


    onPointerMove(e) {
      this.lastCell = this.cellAt(e)
      this.onPinchMove(e)
      this.updateSnapPort(e)
      if (this.action) this.action.onMove(e)
    },


    // Pointer position as a grid cell
    cellAt(e) {
      const {x, y} = this.getRelativeCoords(e)
      return {x: Math.round(x / this.gridSize), y: Math.round(y / this.gridSize)}
    },


    // The pinch has to be told too, or its pointer map only ever grows (see
    // GridPanZoom.onPinchEnd)
    onPointerUp(e)     {this.onPinchEnd(e); this.endAction(e)},
    onPointerCancel(e) {this.onPinchEnd(e); this.endAction(e)},


    // The drag is over, wherever it ended: a component dropped anywhere but
    // here never arrives, so drop the ghost with it.
    onDragEnd() {
      this.cancelAction()
      this.pendingComp = null
    },


    // Where to draw the ghost while the drag is still off the grid.  It stops
    // as soon as the pointer arrives: `dragover` on the canvas starts the drag
    // action, which takes the pending component (see DragGridAction) and
    // previews it snapped to cells.  Both happen on the one event -- the
    // canvas' handler first, this after it -- so the handover is one render
    // and the component does not blink.
    onDocDrag(e) {this.dragPos = {x: e.clientX, y: e.clientY}},


    // A media item builds its own component, which needs the item read first:
    // carried, it lands as a palette drop does, and one that beat the reads is
    // placed by App (see carryMedia).
    onDrop(e) {
      if (!dragKind(e)) return this.endAction(e)
      e.preventDefault()

      if (this.actionType == 'drag') {
        for (const m of this.carried?.errors ?? []) this.message(m)
        this.endAction(e)

      } else {
        const {x, y} = this.getRelativeCoords(e)
        this.$emit('media-drop', {uris: mediaURIs(e),
          x: Math.round(x / this.gridSize), y: Math.round(y / this.gridSize)})
      }

      this.endCarry()
    },


    // A drop target must cancel dragenter as well as dragover, and name the
    // effect: the drag preview sits under the cursor, so every move re-enters
    // the drag on a child element.  Leave one of those uncancelled and the
    // browser drops the accept state -- no `drop` fires, and the component is
    // silently lost.
    acceptDrag(e, effect = 'move') {
      e.preventDefault()
      e.dataTransfer.dropEffect = effect
    },


    // Always 'copy': every drop here CREATES something and leaves the source
    // where it was -- a palette entry is not moved out of the palette
    onDragEnter(e) {this.acceptDrag(e, 'copy')},


    onDragOver(e) {
      if (dragKind(e)) {
        this.acceptDrag(e, 'copy')
        return this.carryMedia(e)
      }

      this.acceptDrag(e, 'copy')
      if (!this.action) this.startAction(new DragGridAction(this, true), e)
      if (this.actionType == 'drag') this.action.onMove(e)
    },


    // A library drag, carried as the components it builds -- read once for each
    // set of files, on the first dragover that brings them -- and then as a
    // palette drag is, parting what is in the way (see DragGridAction).
    //
    // ...except over a component whose face takes what is carried: that face
    // gets the drop, as it did before anything was carried (Joseph).  Decided
    // by where the components ARE, not where they have been pushed: the one
    // being aimed at is pushed away from the pointer before it can get there.
    carryMedia(e) {
      if (this.faceTakes(e)) return this.abortAction()

      const uris = draggedURIs(), key = uris.join('\n')

      if (this.carried?.key != key) {
        const c = this.carried = {key}
        this.$root.mediaComps(uris).then(r => Object.assign(c, r))
        document.addEventListener('dragover', this.onCarryAway, true)
        document.addEventListener('dragend', this.endCarry, true)
      }

      const built = this.carried.built
      if (!built?.length) return

      if (this.actionType != 'drag')
        this.startAction(new DragGridAction(this, true, null,
          built.map(b => b.config)), e)

      this.action.onMove(e)
      previewing()
    },


    faceTakes(e) {
      const kinds = dragKinds(e), g = this.gridSize
      const {x, y} = this.getRelativeCoords(e)

      return Object.values(this.graph.components).some(c => {
        const b = layoutOf(c)
        return b.x * g <= x && x < (b.x + b.width) * g &&
          b.y * g <= y && y < (b.y + b.height) * g &&
          c.ui?.some(el => entryTakes(el)?.some(k => kinds.includes(k)))
      })
    },


    // ...backed out as soon as the pointer is off the grid, so what it would
    // build is not left standing there while the drag goes on elsewhere
    onCarryAway(e) {if (!this.$el.contains(e.target)) this.abortAction()},


    // Dropped, or cancelled with Esc
    endCarry() {
      document.removeEventListener('dragover', this.onCarryAway, true)
      document.removeEventListener('dragend', this.endCarry, true)
      this.carried = null
      this.abortAction()
    },


    startComponentResize(e, id) {
      this.capturePointer(e)
      this.startAction(new ResizeGridAction(this, id), e)
    },


    newCompID(type, exists = id => !!this.components[id]) {
      for (let i = 0; i < 10000; i++)
        if (!exists(`${type}-${i}`)) return `${type}-${i}`

      throw TypeError('Could not allocate component ID')
    },


    // An id allocator for one batch: what it has already handed out is taken
    // too, since none of it is on the grid yet
    allocID() {
      const taken = new Set

      return type => {
        const id = this.newCompID(type,
          id => !!this.components[id] || taken.has(id))
        taken.add(id)
        return id
      }
    },


    // Which button a press was, for as long as the turn it happened in.  On
    // Linux the browser pastes the primary selection on a middle click, and it
    // arrives as a real `paste` event with nothing on it to say it was not
    // Ctrl-V.  WHEN it comes is what tells them apart: the browser dispatches it
    // while it is still handling the mouse event, so a press seen this turn is
    // what the paste belongs to.  The turn is what clears it too, so a release
    // that never arrives -- the button let go outside the window -- cannot wedge
    // Ctrl-V off.  Captured, so nothing that stops propagation hides a press.
    onMouseBtn(e) {
      this.mouseBtn = e.button
      setTimeout(() => this.mouseBtn = null)
    },


    // Copy/cut/paste ride the clipboard's own events rather than the keys:
    // that is what reaches the system clipboard without a permission prompt,
    // and so what lets a copy outlive the project it came from.
    onClipboard(e) {
      if (this.mouseBtn == 1) return         // the browser's middle-click paste
      if (clipTaken()) return
      if (e.type == 'paste') return this.onPaste(e)
      if (!this.selection.size) return

      const text = this.clipText()
      e.preventDefault()
      e.clipboardData.setData('text/plain', text)
      this.copied(text, e.type == 'cut')
    },


    // Copy or cut from a menu, where there is no clipboard event to write into.
    // The write is what can fail -- a cut that dropped the components without
    // putting them anywhere is a delete that lied -- so nothing follows until
    // it lands.
    async copySelection(cut) {
      if (!this.selection.size) return
      const text = this.clipText()

      try {await navigator.clipboard.writeText(text)}
      catch (e) {return this.message('Could not reach the clipboard')}

      this.copied(text, cut)
    },


    // The selection as a clip.  Indented: it may well be read, or edited,
    // wherever it is pasted.  With what it carries, so it plays in another
    // tab's project as in this one (see engine/blobTable.js); a reference
    // to nothing goes as it is, and says so where it lands.
    clipText() {
      const clip = extract(this.graph, this.selection)
      try {
        writeTables(clip, {blob: hash => carried.blobs.info.get(hash)})
      } catch (e) {}

      return JSON.stringify(clip, null, 2)
    },


    // What a copy leaves behind, whichever way it was made: the text kept for a
    // menu that may not read the clipboard itself (see canPaste), and none of
    // the components where it was a cut.
    copied(text, cut) {
      const n = this.selection.size
      holdClip(text)

      if (cut) this.deleteSelection()
      else this.message(`Copied ${n} component${n == 1 ? '' : 's'}`)
    },


    onPaste(e) {
      const clip = parseClip(e.clipboardData.getData('text/plain'))
      if (!clip) return                      // not ours; leave it alone

      e.preventDefault()
      this.pasteClip(clip)
    },


    // The group's top-left lands at the pointer, stepped diagonally until it
    // finds room -- pasting back over the originals is the common case
    pasteClip(clip) {
      carried.learn(clip)
      const {components, connections} = reID(clip, this.allocID())
      const from = origin(components)
      const at   = this.lastCell ?? from
      const dx   = at.x - from.x
      const dy   = at.y - from.y
      const fits = i => Object.entries(components).every(([id, c]) =>
        this.canPlaceComponent({...layoutOf(c),
          x: layoutOf(c).x + dx + i, y: layoutOf(c).y + dy + i}, id))

      let off = 0
      while (!fits(off))
        if (PASTE_TRIES <= ++off) return this.message('No room to paste')

      this.command('begin-block', 'paste components')

      for (const [id, comp] of Object.entries(components)) {
        const box = layoutFor(comp)
        moveTo(comp, box.x + dx + off, box.y + dy + off)
        this.command('add-comp', {id, config: comp})
      }

      for (const con of connections) this.command('add-con', con)
      this.command('end-block')

      this.selection = new Set(Object.keys(components))
      const n = this.selection.size
      this.message(`Pasted ${n} component${n == 1 ? '' : 's'}`)
    },


    // --- Strips ---------------------------------------------------------------
    // The count, the ports, the face elements and the footprint move together:
    // a strip is created when it is counted and goes when it is not (see
    // engine/strips.js).  Everything here answers false when there is no room,
    // which is the caller's cue to drop the edit that asked.

    // A strip inserted.  It is the ports, the face and the footprint together,
    // and the footprint may move the neighbours: one block, so it is one step
    // to undo.  `fill` is what it holds, where it is not blank (see stripData).
    insStrip(id, at, {fill, desc} = {}) {
      const edit = stripEdit(this.components[id], at, 0, fill?.length ?? 1, fill)
      if (!edit) return false

      this.command('begin-block',
        desc ?? `add ${this.components[id].grow.noun ?? 'strip'}`)
      const ok = this.resize(id, edit.n, edit)
      this.command('end-block')

      return ok
    },


    // A strip out of the middle, its wires with it.  The ones above it come
    // down a place, so their wires move with them rather than being left
    // pointing at the strip that took their name (see strips.js).  All of it is
    // one undo step -- and so is a LIST of rows, on a component that names its
    // strips by key (see strips.stripEdit).
    delStrip(id, at) {
      const comp = this.components[id]
      const edit = stripEdit(comp, at, 1)
      if (!edit) return false

      // Where each end of a wire on this component ends up (see stripWire)
      const wire = stripWire(ComponentRegistry[comp.type], comp, at)
      const to   = (cid, port) => cid == id ? wire(port) : port

      // Read before anything is issued: this list is what the worker will echo
      // back, and none of these commands has landed in it yet
      const cons = this.connections.filter(c =>
        to(c.srcID, c.srcPort) != c.srcPort || to(c.dstID, c.dstPort) != c.dstPort)

      // ...and asked before any of them: a delete that cannot be made issues
      // nothing at all
      const size = this.sizeCmds(id, edit.n, edit)
      if (!size) return false

      const noun = comp.grow.noun ?? 'strip'
      const n    = [at].flat().length
      this.command('begin-block', `delete ${n == 1 ? noun : `${n} ${noun}s`}`)

      for (const con of cons) this.command('del-con', con)
      for (const [cmd, data] of size) this.command(cmd, data)

      for (const con of cons) {
        const src = to(con.srcID, con.srcPort)
        const dst = to(con.dstID, con.dstPort)
        if (!src || !dst) continue      // the deleted strip's own

        this.command('add-con', Connection.create(con.srcID, src, con.dstID, dst))
      }

      this.command('end-block')

      return true
    },


    // --- Settling the strips -------------------------------------------------
    // A strip exists while something REFERS to it -- a wire, a compound face
    // element, or data it holds (see engine/strips.js).  So a reference that
    // goes takes its strip with it, and one that arrives brings a strip back.
    //
    // Worked out HERE, because this is where the room is: the count, the ports,
    // the face and the footprint move together, and a component with nowhere to
    // grow is refused exactly as one reached by wiring used to be.
    //
    // ONE settle per edit, never one per command.  Two things break otherwise,
    // and both of them lose the wire being worked on:
    //
    //  - a reroute deletes before it adds, so settling in between drops the
    //    port the second half is about to wire, and the add is rejected for
    //    naming a port that no longer exists (ComponentGraph.addConnection).
    //  - a live drag cuts its wire inside a HOLD, to be auditioned before it
    //    is accepted.  Resizing on that moves the layout under a drag that may
    //    yet be put back.  The disconnect still reaches the audio thread, so
    //    the audition works; only the layout waits (see release).
    //
    // So the changes are collected and answered as the outermost block closes,
    // from the wires as they WILL be -- the graph holds the state before the
    // edit, since the worker echoes each command back a tick later.
    settle() {
      const pending = this.pending
      this.pending  = []

      if (this.held) return this.held.push(...pending)
      if (this.settling || !pending.length) return

      const graph = pendingGraph(
        {components: this.components, connections: this.graph.connections},
        pending)

      const moves = settleStrips(graph, this.compound?.ui)
      if (!moves.length) return

      // Inside whatever block the edit that caused it opened, so one undo puts
      // the reference and its strips back together.  A shrink can never fail --
      // it asks for less room than it has -- and a grow that cannot fit leaves
      // that one component as it was.
      const own = !this.blockDepth
      this.settling = true

      try {
        if (own) this.command('begin-block', 'strips')
        for (const {id, n} of moves) this.resize(id, n)
        if (own) this.command('end-block')

      } finally {this.settling = false}
    },


    // Take `id` to `n` strips, moving whatever is in the way.  `edit` is the
    // patch that gets it there; without one it is worked out here -- a settle
    // names a count and nothing else (see engine/strips.js).
    resize(id, n, edit) {
      const cmds = this.sizeCmds(id, n, edit)
      for (const [cmd, data] of cmds ?? []) this.command(cmd, data)
      return !!cmds
    },


    // ...the commands that do it, none where there is nothing to do, and null
    // where it cannot be done
    sizeCmds(id, n, edit) {
      const comp = this.components[id]
      if (!n) return []

      // Nothing this grid holds: a face element hoisted out of a compound
      // addresses the leaf inside it, whose footprint is the subgraph's
      if (!comp?.grow) return null
      if (n == growCount(comp)) return []

      // A class may refuse to LOSE a strip.  The grip is a size control, so a
      // Lanes will not let one carrying clips or wires be dragged away -- it
      // stops at the last lane that is neither (see audio/Lanes.canShrink).
      //
      // The GRIP's rule, so only where no `edit` says which strip goes.  A
      // delete names its strip, and was refused by this check of the strips
      // at the END -- after its wires had already been taken off, so a lane
      // survived its own delete with its outputs disconnected (Joseph,
      // 2026-09-23).
      const klass = ComponentRegistry[comp.type]

      if (!edit && n < growCount(comp) && klass?.canShrink &&
        !klass.canShrink(comp, n, heldPorts(this.graph)?.get(id))) {
        this.message('That lane is not empty')
        return null
      }

      // A component whose strips are built on demand needs its ports moved
      // with the count; one that declares them all needs only the count
      edit = edit ?? stripsTo(comp, n)
      if (edit && edit.n != n) return null   // clamped: not the count asked for

      const size  = growSize(comp, n)
      const box   = layoutOf(comp)
      const dx    = size.width  - box.width
      const dy    = size.height - box.height
      const moves = makeRoom(this.components, id, dx, dy, GRID_CELLS)

      if (!moves) {
        this.message('No room to grow')
        return null
      }

      const path = ['data', comp.grow.count]
      const cmds = [['edit', {id, desc: 'strips',
        patch:   edit?.patch   ?? [['set', path, n]],
        inverse: edit?.inverse ?? [['set', path, comp.data[comp.grow.count]]]}]]

      if (dx || dy)
        cmds.push(['rsz-comp', {id, ...size,
          oldWidth: box.width, oldHeight: box.height}])

      if (Object.keys(moves).length) {
        const at = {}
        for (const [cid, pos] of Object.entries(moves)) {
          const was = layoutOf(this.components[cid])
          at[cid] = {startX: was.x, startY: was.y, endX: pos.x, endY: pos.y}
        }

        cmds.push(['mov-comps', at])
      }

      return cmds
    },


    // `skip` is what is being placed and so cannot be in its own way: one id,
    // or the whole group moving with it -- a group translates rigidly, so its
    // members never collide with each other, but they DO sit where each other
    // is going (see nudgeSelection).
    // What has to move for `boxes` to land where they are, or null where the
    // drop cannot be made at all.  `ids` is what is being dragged -- left out of
    // the push, since it is what is doing the pushing -- and `anchor` the middle
    // of the box under the pointer.
    //
    // Read off the GRAPH, not off `components`: the layout as it was before the
    // drag, so a preview never builds on the last one (see makeRoom.clearFor).
    pushFor(ids, boxes, anchor) {
      const comps = {}

      for (const [id, c] of Object.entries(this.graph.components || {}))
        if (!ids.has(id)) comps[id] = c

      return clearFor(comps, boxes, anchor, GRID_CELLS)
    },


    // Everything that could stand in for `id`, by the name each shows.  Worked
    // out on demand rather than per render: it is a scan over every component
    // there is (see engine/replace.js, GridComponent.onContextMenu).
    replacementsFor(id) {
      const comp = this.components[id]
      if (!comp) return []

      return replacementsFor(comp,
        usedPorts(id, comp, this.graph.connections), this.palette)
    },


    // Swap `id` for one of them.  What the INSTANCE owns comes across -- where
    // it sits, whether it is active, and the value, modulation and MIDI mapping
    // of every input the two share.  What it is CALLED does not: a name
    // defaults to the class's or the entry's, so the replacement wears its own
    // (see Libraries.replaceCommands, which links a compound by the same rule).
    //
    // The replacement brings its own footprint, so whatever is in the way parts
    // for it exactly as it would for a drop (see makeRoom.clearFor).
    replaceComponent(id, tmpl) {
      const comp = this.components[id]
      if (!comp || !tmpl) return

      const next = structuredClone(toRaw(tmpl))
      moveTo(next, layoutOf(comp).x, layoutOf(comp).y)

      if (comp.disabled) next.disabled = comp.disabled

      for (const [port, was] of Object.entries(comp.inputs ?? {})) {
        const cfg = next.inputs?.[port]
        if (!cfg) continue

        for (const key of OWNED)
          if (was[key] !== undefined) cfg[key] = was[key]
      }

      const to    = layoutOf(next)
      const moves = this.pushFor(new Set([id]),
        [{x: to.x, y: to.y, w: to.width, h: to.height}],
        {x: to.x + to.width / 2, y: to.y + to.height / 2})

      if (!moves) return this.message('No room to replace')

      const at = {}

      for (const [cid, to] of Object.entries(moves)) {
        const from = layoutOf(this.components[cid])
        at[cid] = {startX: from.x, startY: from.y, endX: to.x, endY: to.y}
      }

      const pre = Object.keys(at).length ? [['mov-comps', at]] : []
      const cmds = replaceCommands(this.graph, id, next,
        `replace ${comp.name ?? comp.type}`, pre)

      for (const [cmd, data] of cmds) this.command(cmd, data)

      this.message(`Replaced with ${next.name ?? next.type}`)
    },


    canPlaceComponent(bb, skip) {
      const held = skip instanceof Set ? id => skip.has(id) : id => id == skip

      for (const [cID, comp] of Object.entries(this.components))
        if (!held(cID) && rectanglesOverlap(bb, layoutOf(comp))) return false

      return true
    },


    // Move the selection by whole cells.  All of it or none of it: the
    // selection keeps its shape, so a step that would take any one of them off
    // the field or onto something that is staying put is refused whole -- the
    // way a drag refuses to land (see MoveGridAction.onEnd).
    //
    // Applied live and committed once the keys stop, so holding an arrow down
    // is one undo step rather than thirty (as FaceEditor.nudge does it).
    nudgeSelection(dx, dy) {
      if (this.action || !this.selection.size) return
      const comps = this.graph.components

      for (const id of this.selection) {
        const comp = comps[id]
        if (!comp) return

        const box = layoutOf(comp)
        const bb  = {x: box.x + dx, y: box.y + dy,
          width: box.width, height: box.height}

        if (bb.x < 0 || bb.y < 0) return
        if (GRID_CELLS.x < bb.x + bb.width) return
        if (GRID_CELLS.y < bb.y + bb.height) return
        if (!this.canPlaceComponent(bb, this.selection)) return
      }

      const at = this._nudge ??= {}

      for (const id of this.selection) {
        const comp = comps[id]
        const box  = layoutOf(comp)
        at[id] ??= {startX: box.x, startY: box.y}
        moveTo(comp, at[id].endX = box.x + dx, at[id].endY = box.y + dy)
      }

      clearTimeout(this._nudgeTimer)
      this._nudgeTimer = setTimeout(this.commitNudge, NUDGE_SETTLE)
    },


    // The whole run of arrow presses, as one entry in the history.  Called by
    // anything that is about to touch the same positions -- a drag, a delete,
    // closing the graph -- so a nudge is never left unrecorded.
    commitNudge() {
      clearTimeout(this._nudgeTimer)
      const at = this._nudge
      this._nudge = null
      if (!at) return

      // Whatever was deleted meanwhile is not moved: mov-comps throws on an id
      // that is not there (see ComponentGraph.movComponents)
      for (const id in at) if (!this.graph.components[id]) delete at[id]
      if (Object.keys(at).length) this.command('mov-comps', at)
    },


    isPortActive(port) {return portsEqual(port, this.snapPort)},


    // The connection feeding an input port, or null
    findConnection(dstID, dstPort) {
      return this.connections.find(c => c.dstID == dstID && c.dstPort == dstPort)
    },


    updateSnapPort(e) {
      this.snapPort = null

      if (!this.action || this.actionType == 'connect') {
        const port = this.portMap.findNearByPort(this.getRelativeCoords(e))
        if (!port) return

        // While wiring, only the kind of port the free end can land on: an
        // input for a wire going forwards, an OUTPUT for a fan-out whose
        // source end is the one being moved (see ConnectGridAction)
        const want = this.actionType == 'connect'
          ? !!this.action.wires : port.out

        if (!!port.out == want) this.snapPort = port
      }
    },


    // The canvas' own menu.  Right-click on empty graph used to prevent the
    // native menu and offer nothing in its place, so there was no way to paste
    // WHERE you were looking (see docs/Mouse_Input.md).
    async onCanvasMenu(e) {
      if (e.target.closest('.grid-component, .popup')) return

      this.menuCell = this.cellAt(e)
      this.pasteOK  = await this.canPaste()
      this.$refs.canvasMenu.open(e)
    },


    // Whether there is anything to paste, answered without making the browser
    // ask: reading the clipboard needs a permission it prompts for, and a
    // prompt on every right-click is worse than the question is worth.  So the
    // real clipboard only where reading it is already allowed, and otherwise
    // what we last copied ourselves (see Clipboard.holdClip).
    async canPaste() {
      try {
        const perm = await navigator.permissions.query({name: 'clipboard-read'})
        if (perm.state == 'granted')
          return !!parseClip(await navigator.clipboard.readText())

      } catch (e) {}    // no permissions API, or it does not know the name

      return !!heldClip()
    },


    onCanvasPick(item) {
      switch (item.name) {
      case 'paste': return this.pasteAt(this.menuCell)
      case 'fit':   return this.snap()
      }
    },


    // A paste that lands where the menu was opened rather than wherever the
    // pointer last crossed the canvas (see pasteClip).  Reading the clipboard
    // may be refused outright; what we last copied stands in for it, so a paste
    // within the app works either way (see Clipboard.holdClip).
    async pasteAt(cell) {
      let clip

      try {clip = parseClip(await navigator.clipboard.readText())}
      catch (e) {clip = parseClip(heldClip())}

      if (!clip) return this.message('Nothing to paste')

      this.lastCell = cell ?? this.lastCell
      this.pasteClip(clip)
    },


    getConnectionID(con) {return Connection.toString(con)},


    getConnection(con) {
      return {
        id:    this.getConnectionID(con),
        start: this.portMap.getPortPosition(con.srcID, con.srcPort, true),
        end:   this.portMap.getPortPosition(con.dstID, con.dstPort, false),
      }
    },


    // Pack the current selection into a new compound (see buildCompound).
    //
    // The selection goes out of the graph and into the compound, so a panel on
    // one of them holding unsaved work is asked about first (see panelState.spare)
    async groupSelection() {
      if (!this.selection.size || !await panel.spare(this.selection)) return
      const {cid, compound, boundary, delIds} =
        buildCompound(this.graph, [...this.selection])

      this.command('begin-block', 'group into compound')
      for (const id of delIds) this.command('del-comp', id)
      this.command('add-comp', {id: cid, config: compound})
      for (const con of boundary) this.command('add-con', con)
      this.command('end-block')
      this.clearSelection()
      this.message('Grouped into compound')
    },


    // Dissolve a compound back into this graph (see ungroupCompound).
    //
    // ...and the compound goes, as does anything under it, so the same question
    async ungroup(id) {
      if (!await panel.spare([id])) return

      for (const [cmd, data] of ungroupCompound(this.graph, id))
        this.command(cmd, data)
      this.clearSelection()
      this.message('Ungrouped compound')
    },


    // Rename a component's identifier (see renameCommands).
    //
    // Renaming is a delete and an add under the new name, so a panel on it holding
    // unsaved work is asked about first (see panelState.spare)
    async rename(oldId, newId) {
      const comps = this.graph.components
      if (!comps[oldId] || newId == oldId) return
      if (!newId || comps[newId])
        return this.message(`Name "${newId}" already in use`)
      if (!await panel.spare([oldId])) return

      for (const [cmd, data] of renameCommands(this.graph, oldId, newId))
        this.command(cmd, data)
      this.clearSelection()
      this.message(`Renamed to ${newId}`)
    },


    // Everything this grid issues goes out here, which is what makes it the one
    // place a settle can be hung: a strip is held by references, and these are
    // the commands that move one (see settle).
    //
    // A wiring change is COLLECTED here and answered when the edit is complete
    // -- as the outermost block closes, which is before that block is emitted,
    // so the layout lands inside it and one undo puts back both.  A command
    // with no block around it is an edit on its own and settles at once.
    command(cmd, data) {
      // A settle's own commands are the answer, not another question
      if (this.settling) return this.$emit('cmd', cmd, data)

      if (cmd == 'begin-block') this.blockDepth++

      const change = cmd == 'add-con' ? {add: data}
        : cmd == 'del-con'  ? {del:  data}
        : cmd == 'del-comp' ? {gone: data} : null

      if (change) this.pending.push(change)
      if (cmd == 'end-block' && this.blockDepth == 1) this.settle()

      this.$emit('cmd', cmd, data)

      if (cmd == 'end-block') this.blockDepth--
      else if (change && !this.blockDepth) this.settle()
    },


    message(msg) {this.$emit('msg', msg)},
  }
}
</script>


<template lang="pug">
.modular-grid(v-help, tabindex="-1", @contextmenu.prevent="onCanvasMenu",
  @pointerdown.capture="takeFocus")
  GridMinimap(v-help="'part.minimap'", v-if="$root.settings.minimap !== false",
    :width="width", :height="height", :gridSize="gridSize",
    :components="components", :panX="panX", :panY="panY", :zoom="zoom",
    :containerRef="$refs.container", @navigate="panTo",
    @wheel.prevent="onWheel")

  .grid-container(ref="container", @wheel.prevent="onWheel")
    .grid-canvas(ref="canvas", :style="canvasStyle",
      @pointerdown.capture="onPortDown",
      @pointerdown="onPointerDown", @pointermove="onPointerMove",
      @pointerup="onPointerUp", @pointercancel="onPointerCancel",
      @dragenter="onDragEnter", @dragover="onDragOver", @drop="onDrop")
      svg.grid-lines(:viewBox="`0 0 ${width} ${height}`",
        :style="{width: `${width}px`, height: `${height}px`}")
        defs
          pattern(id="grid", :width="gridSize", :height="gridSize",
            patternUnits="userSpaceOnUse")
            path(:d="`M ${gridSize} 0 L 0 0 0 ${gridSize}`",
              fill="none", stroke="#333", stroke-width="0.5")
        rect(width="100%", height="100%", fill="url(#grid)")
        line(stroke="#343434", stroke-width="1" x1="50%", x2="50%",
          :y1="(height / 2 - gridSize)",
          :y2="(height / 2 + gridSize)")
        line(stroke="#343434", stroke-width="1" y1="50%", y2="50%",
          :x1="(width / 2 - gridSize)",
          :x2="(width / 2 + gridSize)")

      svg.connections-layer(:viewBox="`0 0 ${width} ${height}`",
        :style="{width: `${width}px`, height: `${height}px`}",
        :class="{connecting: actionType == 'connect'}")
        defs
          marker#con-start(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#4a9Eff")

          marker#con-end(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#4a9Eff")
            //- polygon(points="0 0, 4 2, 0 4", fill="#4a9Eff")

          //- Gold ends for a hovered wire, matching .grid-port.active
          marker#con-start-hot(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#ffd700")

          marker#con-end-hot(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#ffd700")

          //- Shared gradient definition for the fade circles
          radialGradient#con-grad(cx="50%" cy="50%" r="50%")
            stop(offset="0%" stop-color="#eee" stop-opacity="1")
            stop(offset="100%" stop-color="#eee" stop-opacity="0")

        GridConnection(v-for="con in connections",
          :key="getConnectionID(con)", :con="getConnection(con)",
          :hot="hotCons.has(getConnectionID(con))")

        GridConnection(v-for="(w, i) in (actionType == 'connect' ? action.live : [])",
          :key="`live-${i}`", :con="w")

      .selection-box(v-if="actionType == 'select'", :style="action.style")

      GridComponent(v-for="(comp, id) in components", :key="id", :id="id",
        :comp="pushedOf(id) ? graph.components[id] : comp",
        :moved="pushedOf(id)", :gridSize="gridSize", :isSelected="isSelected(id)",
        :wired="wired[id]", :dragging="!!dragIds?.has(id)",
        :inert="!graph.components?.[id]",
        @pointerdown="onComponentPointerDown(id, $event)",
        @startResize="startComponentResize", @ungroup="ungroup",
        @del-strip="delStrip($event.id, $event.at)",
        @upgrade="$emit('upgrade', $event)", @edit-face="$emit('edit-face', $event)",
        @save-lib="$emit('save-lib', $event)",
        @save-media="$emit('save-media', $event)")

      .ports-layer
        GridPort(v-for="d in inputPorts", :key="d.key", :id="d.label",
          :config="d.config", :active="d.active",
          :style="{left: `${d.pos.x}px`, top: `${d.pos.y}px`}")

  //- Drag preview: the native drag image is hidden (see dragImage.js).  On the
  //- What can be done to the canvas itself, where nothing was under the press
  PopupMenu(ref="canvasMenu", :menu="canvasMenu", @select="onCanvasPick")

  //- body, so it shows over the panel the palette is in; no id, so nothing of
  //- it reaches the port map.
  teleport(to="body")
    .grid-ghost.drag-ghost(v-if="ghost", :style="ghost.style")
      GridComponent(:comp="ghost.comp", inert, :gridSize="gridSize",
        :style="{scale: zoom}")
</template>


<style lang="stylus">
// The pending component under the pointer, at the grid's zoom
.grid-ghost
  position fixed
  z-index 200
  opacity 0.8

  .grid-component
    transform-origin top left

    .component-wrapper
      overflow hidden


.modular-grid
  flex 1
  display flex
  flex-direction column
  overflow hidden
  user-select none
  -webkit-user-select none
  // The minimap's anchor.  It used to be `fixed`, which pinned it to the
  // window's bottom right -- so the face panel across the bottom covered it.
  position relative

  // It is focusable to take the arrow keys (see takeFocus), which is not
  // something to draw a ring around: the graph is not a control
  &:focus, &:focus-visible
    outline none

  .component-palette
    border-bottom 1px solid #3a3a3a

  .grid-container
    flex 1
    overflow hidden
    background #0d0d0d
    position relative

    .grid-canvas
      position relative
      cursor crosshair

      .grid-lines
        position absolute
        top 0
        left 0
        pointer-events none

      .grid-component .component-wrapper
        overflow hidden

      .connections-layer
        position absolute
        top 0
        left 0
        pointer-events none
        z-index 80

        &.connecting path
          pointer-events none

        .live-connection
          stroke-dasharray 5,5
          stroke-width 3

      .ports-layer
        position absolute
        top 0
        left 0
        pointer-events none
        z-index 90

        // A marker over the real port, not a thing in its own right: taking the
        // pointer put it between the port and everything the port answers for
        // -- its help walked past the UIView to the grid, and the cross-view
        // hover link never fired.  Wiring snaps geometrically, so it needs no
        // hit box (see updateSnapPort).
        .grid-port
          position absolute
          transform translate(-50%, -50%)

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100
</style>
