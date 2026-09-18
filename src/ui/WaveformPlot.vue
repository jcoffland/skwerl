<script>
import {markRaw}     from 'vue'
import WaveView      from './WaveView.vue'
import WaveEditor    from '../components/WaveEditor.vue'
import liveInputs   from './liveInputs.js'
import stateSub     from './stateSub.js'
import docEditor, {docKeyOf} from './docEditor.js'
import MediaGallery from '../components/MediaGallery.vue'
import elBox        from './elBox.js'
import MsgType      from '../engine/MsgType.js'
import WaveFile     from '../algo/WaveFile.js'
import registry, {parse} from '../engine/MediaRegistry.js'
import {relinkFields, bagPatch} from '../engine/relink.js'
import resolveMedia, {audition}    from '../engine/MediaResolve.js'
import {partName, putPart, putPartStream} from '../engine/projectParts.js'
import {takeStore, HOLD_SECONDS} from '../engine/samplePages.js'
import {saveStream}  from '../engine/mediaSave.js'
import {streamStore} from '../engine/waveStream.js'
import {clipSeconds} from '../engine/WaveCache.js'
import {openPagedClip} from './clipSource.js'
import {samples}    from '../engine/mediaAudio.js'
import WaveDoc      from '../algo/WaveDoc.js'
import {replay}     from '../algo/waveEdit.js'
import {clamp}      from '../engine/portScale.js'
import {marksOf}    from './voiceValues.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {voiceColor} from './voiceColor.js'
import {EnvelopeSource, ChannelSource} from './waveSource.js'
import {applyParams, paramsOf} from '../algo/waveParams.js'
import {ctrlKey} from './pointer.js'
import {pubState} from '../engine/CompoundMap.js'


// Waveform display for whatever holds one: a Sampler's buffer, an oscilloscope
// trace.  What it can do beyond drawing is declared on the element, since the
// same plot is a control surface on one component and a readout on another:
//
//  - `range` names the two inputs the selected region is: marking one out with
//    the pointer IS moving them, and either edge drags on its own
//  - `markers` are read-only lines over the wave, one per voice for a state
//  - `browse` opens the library gallery for that kind, auditioning as it goes
//  - `save` writes what the component holds back to the library
//  - `record` names the input whose falling edge keeps a take
//  - `edit` makes it the sample editor wherever there is room for one (see
//    elBox.js).  The component's buffer is its base plus its own list of
//    edits, so what comes back from the editor is a description to add to that
//    list and never the samples themselves -- which is what lets a project
//    carry it and undo walk it back
//
// A marker's value is not read out of the config: it is the value the DSP used,
// so a modulated one tracks (see liveInputs).
//
// The wave itself is WaveView, which the library's editor draws with too.  What
// it is handed here is the worker's decimated envelope, so a bucket is the only
// unit there is and every value on this plot is a fraction of the buffer.

// Start green, end red, as the range has always been drawn
const EDGES = ['#0f0', '#f00']


export default {
  name:       'WaveformPlot',
  panel:      true,
  panelIcon:  'fa-file-audio-o',
  // Its own panel, asked for rather than opened: a region to drag makes this
  // take the press, so the grid never sees the click (see UIView.onOpenPanel)
  emits:      ['open'],
  // `docEditor` LAST: it owns the edit surface, and brings the plain `editHost`
  // one in under it for where this plot owns no scope (see docScope)
  mixins:     [liveInputs, elBox, stateSub, docEditor],
  components: {WaveView, WaveEditor, MediaGallery},

  // The editor inside this one writes and steps through here, Ctrl-Z included
  // (see components/WaveEditor.vue)
  provide() {return {editHost: this}},

  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    ui:     {type: Object},
    config: {type: Object},
    comp:   {type: Object},
 },


  watch: {
    // What the component's buffer IS: the base it loaded, with its own edits
    // replayed onto it.  Rebuilt whenever either changes, which is how an edit
    // made in the editor comes back -- it is committed to the component, and
    // the component hands back what that produced (see onEdit).
    editKey: {immediate: true, handler() {this.rebuild()}},

    // With room it becomes the editor, which needs the buffer BEFORE the
    // values are baked into it (see rebuild)
    roomy(on) {
      if (on) this.rebuild()
      else this.editing = null
    },


    // A take is kept when the record button lets go.  Until then it lives only
    // in the worker, which is the one thing in a project nothing else holds a
    // copy of -- so this is where it becomes something a save can carry.
    recording(now, was) {
      if (was && !now) this.keepTake()
    },
  },


  computed: {
    // Markers bound to an input follow the value the DSP used, so a modulated
    // one tracks (the mixin's own list is static; this replaces it)
    livePorts() {
      return [...(this.ui.markers || []).filter(m => m.input).map(m => m.input),
        ...this.range, ...(this.ui.record ? [this.ui.record] : [])]
    },


    // Whether the component is recording right now, where it says which input
    // means that (see Sampler's `record`)
    recording() {return this.ui.record ? 0 < this.live(this.ui.record) : false},


    // Both ends have to resolve for the region to mean anything -- marking one
    // out IS setting them, and where they do not resolve there is nothing to
    // set.  They are siblings of what this element draws, so they resolve off
    // the leaf and a compound's face marks a region the same way (see elemLeaf).
    range() {
      const range = this.ui.range ?? []
      return range.every(p => this.leaf.inputs?.[p]) ? range : []
    },


    // Everything the buffer is derived from, as one comparable value
    editKey() {
      return `${this.own?.src ?? ''}#${JSON.stringify(this.own?.edits ?? [])}` +
        `#${JSON.stringify(this.own?.params ?? {})}`
    },


    // --- the sample's own session (see ui/docEditor.js) -----------------------
    // Only where this plot IS the editor.  A hundred trims and fades in there
    // are a hundred entries on the sample and one on the project, which is the
    // rule every other sub-editor follows; on a face the same commits -- a
    // sample dropped on it, a take kept -- are the project's, and have to be
    // undoable from the grid the moment they land.
    docScope() {return this.roomy},

    docBag()   {return this.own},
    docStamp() {return docKeyOf(this.editKey)},
    docDesc()  {return 'edit sample'},


    edges() {return EDGES},


    // The worker sends the whole buffer decimated, and nothing here knows how
    // many samples that was -- so the plot counts in buckets and a marker,
    // which arrives as a fraction of the buffer, scales onto the same axis
    // Worked out here whenever it can be, and only fetched from the worker
    // when it cannot.
    //
    // The worker's is a decimated envelope: one signed extreme a bucket, and
    // always the element's declared channel count, so a mono clip comes back as
    // two identical channels drawn over each other.  What is worked out here is
    // the real thing -- true peaks, the channels the clip actually has, and
    // deep enough to zoom into.  Preferring it also stops the plot changing
    // appearance the moment the transport starts, which is the same component
    // drawn two ways for no reason the user can see.
    //
    // A take being recorded is the exception: that audio exists only in the
    // worker, so its envelope is the only account of it there is.
    source() {
      if (this.shown && !this.recording) return this.shown

      if (this.data)
        return new EnvelopeSource(this.data, this.config.channels || 2)

      return this.shown
    },


    sel() {
      const len = this.source?.length
      if (!this.range.length || !len) return null

      const [a, b] = this.range.map(port => this.live(port) * len)
      if (!isFinite(a) || !isFinite(b)) return null

      return {start: Math.min(a, b), end: Math.max(a, b)}
    },


    // Everything over the wave that is not the range.  A state marker is a
    // readout and the component sends one value per voice (see voiceValues),
    // so a poly Sampler shows where every note is playing.
    marks() {
      const len = this.source?.length ?? 0
      const out = []

      for (const marker of this.markers) {
        if (this.range.includes(marker.input)) continue

        for (const m of this.marksFor(marker)) {
          const at = this.fracOf(marker, m.value) * len
          if (!isFinite(at)) continue

          const color = marker.input ? marker.color || '#bbbb00'
            : voiceColor(m.vo, m.live ? 1 : 0.45)
          const width = marker.input ? marker.width || 1 : m.live ? 1.5 : 1

          out.push({at, color, width})
        }
      }

      return out
    },


    // A name the component does not publish is not drawable: there is no port
    // behind it to take a range or an index from, so the marker is dropped
    // rather than carried as far as the deref.  A state marker on a compound's
    // face is where this still happens: the face publishes the leaf's PORTS
    // under an element, not its other views (see CompoundMap.hoistFace).
    markers() {
      const l = []

      for (let marker of this.ui.markers || []) {
        const m = Object.assign({}, marker)
        m.port  = m.input ? this.leaf.inputs?.[m.input]
          : pubState(this.comp, m.state)
        if (m.port) l.push(m)
      }

      return l
    },


    // Its own samples, plus every marker that is a live push rather than a port
    // value -- a play position, a record head (see ui/stateSub.js)
    subIndexes() {
      return [this.config?._index,
        ...this.markers.filter(m => m.state).map(m => m.port._index)]
    },


    // A plot with nothing to grab stays a display, and the pointer goes on
    // through to the grid -- so the component still drags by it, and a click on
    // it opens the panel (see Grid.openPanel)
    interactive() {return !!this.range.length},


    // The element's config bag.  `data` is taken here: this view is sent the
    // samples it draws under that name (see onMessage).
    own() {return elValue(this.comp, this.ui)},


    name() {return this.own?.name || this.comp.name || this.comp.type},
  },


  data() {
    return {
      data:     null,
      shown:    null,      // what to draw before the worker has spoken
      editing:  null,      // the buffer handed to the editor, when open
      states:   {},        // a state marker's payload, by element name
      browsing: false,
      busy:     false,
      caching:  0,         // a long sample being paged in, 0..1
    }
  },


  // Not reactive: drag and audition bookkeeping only.  `was` is the range as it
  // stood when a drag began, which is what its undo entry puts back.
  created() {
    this.was         = null
    this.auditioning = false
    this.token       = 0
  },


  unmounted() {this.revert()},


  methods: {
    onMessage(msg) {
      if (msg.index == this.config._index) this.data = msg.data
      else for (let marker of this.markers)
        if (msg.index == marker.port._index)
          this.states[marker.state] = msg.data
    },


    // --- Loading ----------------------------------------------------------
    // A sample dropped from the library (see UIView) on a component that holds
    // one.  Only `src` is committed -- MediaResolve fetches the samples, which
    // are far too large to travel through the undo history.
    onMediaDrop(uri) {this.load(uri)},


    load(uri, name) {
      this.browsing    = false
      this.auditioning = false
      this.busy        = false
      this.token++               // strand any audition still in flight

      // Opening another sample ends the session: the edits and the values are
      // dropped with `src` (see relinkFields), so what the stack holds describes
      // a sample that is about to stop being loaded (see docEditor.docCommit)
      this.docCommit()

      // Which fields go with `src`, and why, is shared with the wavetable views
      // and with the error panel that replaces a missing file (see
      // engine/relink.js).  The kind comes off the uri: a Sampler handed a
      // recording drops the same fields it does for a sample.
      this.commit(relinkFields(parse(uri)?.kind, uri, name), 'load sample')
    },


    // Fields of the element's own bag, as one undoable edit.  Which stack it
    // lands on is `docScope`'s answer and not this one's.
    commit(next, desc) {
      const {patch, inverse} =
        bagPatch(this.own, elDataPath(this.comp, this.ui), next)

      this.hostEdit(patch, inverse, desc)
    },


    // What the sample IS, which is the whole of what a session moves: the file
    // it came from, what has been done to it, and what it is set to.  Nothing
    // else in the bag is the editor's -- `history` least of all.
    docFields() {
      const {src = null, name = null, edits = null, params = null} =
        this.own ?? {}

      return JSON.parse(JSON.stringify({src, name, edits, params}))
    },


    docOpen() {return this.docFields()},


    // The one entry that stands for the session, against what it opened on
    docExit(was) {
      return bagPatch(was, elDataPath(this.comp, this.ui), this.docFields())
    },


    // --- Browsing ---------------------------------------------------------
    // Hear a sample in the component while browsing.  Worker only, so it leaves
    // no undo entry; the token drops responses a newer selection has overtaken.
    async onAudition(file) {
      const token = ++this.token
      this.busy   = true

      if (await audition(this.compID, this.port, file.uri, this.$root.engine) &&
          token == this.token) this.auditioning = true

      if (token == this.token) this.busy = false
    },


    // Back to whatever is committed: the resolver notices the worker holds
    // something the config doesn't ask for and reloads the right one
    revert() {
      this.token++
      this.busy = false
      if (!this.auditioning) return
      this.auditioning = false
      resolveMedia(this.$root.graph, this.$root.engine)
    },


    onCloseBrowser() {
      this.browsing = false
      this.revert()
    },


    // --- Saving -----------------------------------------------------------
    // --- Recording ----------------------------------------------------------
    // What was just recorded, written where the project can reach it.  It goes
    // in as an ordinary hidden sample and is pointed at by `src`, so from here
    // on it resolves exactly as a library sample does and the worker needs no
    // route of its own (see projectParts.js).
    //
    // The edits and the values go with it: they described what to do to the
    // sample that was loaded before, and a take is not that sample.
    // A take is flushed to disk as it is recorded, so what is kept is written
    // from the store rather than handed over: twelve hours of it never exists
    // in one piece (see engine/samplePages.js, waveStream.streamStore).
    async keepTake() {
      this.busy = true

      try {
        const name  = partName(this.compID)
        const store = await takeStore(this.compID)
        let uri = null

        if (store)
          uri = await putPartStream(name, streamStore(store),
            {rate: store.rate, channels: store.channels,
              frames: store.length})

        else {
          // Nothing was flushed: a take short enough to still be in the
          // component, which hands it over as it always did
          const dump = await this.$root.engine.dump(this.compID)
          if (!dump?.channels?.[0]?.length) return

          uri = await putPart(name,
            new Blob([WaveFile.write(dump.channels, dump.rate)]),
            {rate: dump.rate, channels: dump.channels.length,
              sec: dump.channels[0].length / dump.rate})
        }

        // A take replaces the sample, so it ends the session for the same
        // reason opening one does (see load)
        this.docCommit()
        this.commit({src: uri, name: 'recording', edits: [], params: {}},
          'keep recording')

      } catch (e) {
        this.$root.message(`Could not keep the recording: ${e.message}`)

      } finally {this.busy = false}
    },


    // --- Editing ------------------------------------------------------------
    // The same derivation MediaResolve does for the worker, done here so the
    // editor draws exactly what is being heard
    rebuild() {this.buildDoc()},


    // An empty document, so an editable plot has an EDITOR even with nothing in
    // it: the editor's toolbar is what there is to load one from, and it is
    // where every other thing you would do to a sample lives.  One silent
    // sample rather than none -- a zero-length buffer has no peaks to build a
    // pyramid from (see algo/WaveDoc).
    blank() {
      return {name: this.name, chans: [new Float32Array(1)],
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}
    },


    async buildDoc() {
      const src = this.own?.src

      if (!src) {
        this.shown   = null
        this.editing = this.ui.edit ? this.blank() : null
        return
      }

      const key = this.editKey
      this.busy = true

      try {
        const rate = this.$root.engine?.ctx?.sampleRate ?? 48000

        // A sample too long to hold is not decoded here either: it is drawn
        // from the envelope beside its pages, which is the same source the
        // library's editor draws a long clip with (see ui/clipSource.js).
        // Nothing is editable -- the component plays the pages as they are, so
        // there is nowhere for an edit to go (see MediaResolve.decode).
        if (HOLD_SECONDS < await clipSeconds(src)) {
          const {source} = await openPagedClip(src,
            {onProgress: p => this.caching = p,
              onReady: () => this.$forceUpdate()})

          this.caching = 0
          if (key != this.editKey) return

          this.editing = null
          this.shown   = markRaw(source)

          return
        }

        const {channels} = await samples(src, rate)
        if (key != this.editKey) return          // an edit overtook this one

        const doc = new WaveDoc(channels.map(ch => ch.slice()), rate)
        replay(doc, this.own.edits)

        // Edits only.  The values go to the editor as values, not baked into
        // what it is shown -- it puts them on itself, so dragging one moves it
        // instead of adding another (see algo/waveParams.js).
        if (this.roomy)
          this.editing = {name: this.name, chans: doc.chans, rate}

        // ...whereas the plot wants the finished thing, values and all
        this.shown = markRaw(new ChannelSource(
          applyParams(doc.chans, rate, paramsOf(this.own.params)), rate))

      } catch (e) {
        this.$root.message(`Cannot show sample: ${e.message}`)
        this.editing = this.shown = null

      } finally {this.busy = false}
    },


    // An edit is appended to the list rather than applied to anything: that
    // list is what the project carries and what undo walks back, and both the
    // worker and the editor derive from it (see waveEdit.compile)
    onEdit(desc) {
      this.commit({edits: [...(this.own?.edits ?? []), desc]},
        `${desc.op} sample`)
    },


    // A value moved, not an edit made: what arrives is the whole set as it now
    // stands, so this replaces rather than appends
    onParams(params) {this.commit({params}, 'sample settings')},


    // Only where the plot is editable at all: a readout has nothing more to
    // show, and a component still drags by it
    onOpen() {if (this.ui.edit) this.$emit('open')},


    // The gallery, opened from the corner icon or from outside.  A panel with a
    // toolbar of its own drives this rather than carrying a second loader: the
    // corner icon is hidden at panel size, since with room this is usually the
    // editor and its toolbar takes over (see the template).
    browse() {this.browsing = true},


    // --- Markers ----------------------------------------------------------
    // 0..1 across the plot, from the marker's own range
    fracOf(marker, value) {
      const min = marker.port.min || 0
      const max = marker.port.max || 1
      return (value - min) / (max - min)
    },


    // Every voice's mark, the newest last so it draws on top.  A state marker
    // is a readout and the component sends one value per voice (see
    // voiceValues), so a poly Sampler shows where every note is playing.  An
    // input marker is one line wherever the voices are.
    marksFor(marker) {
      if (marker.input)
        return [{value: this.live(marker.input), vo: 0, live: true}]

      return marksOf(this.states[marker.state])
    },


    // Ctrl is the grid's copy drag: leave the press alone so it gets there.
    // Letting pointerdown through is enough -- the grid captures the pointer,
    // so the click never lands on the icon either.
    onToolDown(e) {if (!ctrlKey(e)) e.stopPropagation()},


    // --- Range drag ---------------------------------------------------------
    // Straight to the worker so the drag is heard, and into the mixin's own
    // values so the edges follow without waiting for the 30Hz echo.  One
    // voice's worth is the whole of it: the drag is one value per end, and the
    // echo replaces it with what every voice actually used.
    onSel(sel) {
      const len = this.source?.length
      if (!this.range.length || !len) return

      const at = [sel.start / len, sel.end / len]
      // The set values, not the live ones: they are what an undo puts back
      this.was ??= this.range.map(p => this.leaf.inputs[p].value)

      for (let i = 0; i < this.range.length; i++) {
        const name = this.range[i]
        const port = this.leaf.inputs[name]
        const val  = clamp(port, at[i])

        this.$root.engine.sendMsg(MsgType.VALUE, port._index, val)
        port.value          = val
        this.liveVals[name] = Float32Array.of(0, val)
      }
    },


    // One block for the whole gesture, so both ends undo in one step
    onSelDone() {
      const was = this.was
      this.was  = null
      if (!was) return

      const moved = this.range
        .map((port, i) => ({port, start: was[i],
          end: this.leaf.inputs[port].value}))
        .filter(m => m.start != m.end)

      if (!moved.length) return

      this.$root.command('begin-block', 'sample range')

      for (const {port, start, end} of moved) this.setSib(port, end, start)

      this.$root.command('end-block')
    },


  }
}
</script>


<template lang="pug">
//- One plot, at whatever size it is given: a display in a grid cell, and -- for
//- a component that says its sample is editable -- the wave editor wherever
//- there is room for one (see elBox.js).  The editor carries its own toolbar,
//- so there is no column of generic controls beside it.
.waveform-plot.el-stack(:class="{'wf-big': roomy}")
  //- The component's own buffer, editable.  What comes back is a description of
  //- the edit, which the component keeps (see onEdit).
  WaveEditor(v-if="roomy && ui.edit && editing", :audio="editing",
    :values="own?.params", report, @edit="onEdit", @params="onParams",
    @browse="browsing = true", @msg="$root.message($event)")

  //- A region to drag makes this take the press, so the grid never sees the
  //- click that would have opened the panel -- this one opens it (see elBox)
  WaveView(v-else, :source="source", :sel="sel", :marks="marks", :edges="edges",
    layout="overlap", grid, :interactive="interactive",
    @update:sel="onSel", @sel-done="onSelDone", @click="onOpen")

  //- A shortcut for loading one, on the FACE only: with room this is the editor,
  //- whose own toolbar carries both loading and saving, and a second pair
  //- floating over the corner just covers the readout (see WaveEditor).
  .wf-tools(v-if="!roomy && ui.browse", @pointerdown="onToolDown")
    i.fa.fa-folder-open(title="Browse the library", @click.stop="browse")

  //- Paging a long sample in takes minutes, so it says how far it has got
  .wf-busy(v-if="busy")
    .wf-caching(v-if="caching") {{Math.round(caching * 100)}}%

  MediaGallery(v-if="browsing", :place="ui.browse", :src="own?.src",
    @pick="load($event[0].uri, $event[0].name)", @audition="onAudition",
    @close="onCloseBrowser")

</template>


<style lang="stylus">
.waveform-plot
  position relative
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%

  > .wave-view, > .wave-editor
    flex 1
    min-height 0
    min-width 0

  // With room it is the editor, on its own black field
  &.wf-big
    background #000

  .wf-tools
    position absolute
    right 3px
    top 2px
    display flex
    gap 6px
    opacity 0.45

    &:hover
      opacity 1

    i
      color #9cf
      font-size 12px
      cursor pointer

      &:hover
        color #fff

  .wf-busy
    position absolute
    inset 0
    background rgba(0, 0, 0, 0.4)
    display flex
    align-items center
    justify-content center

    .wf-caching
      font-size 0.8em
      color #ccc

</style>
