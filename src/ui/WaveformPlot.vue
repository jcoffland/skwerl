<script>
import {markRaw}     from 'vue'
import WaveView      from './WaveView.vue'
import WaveEditor    from '../components/WaveEditor.vue'
import liveInputs   from './liveInputs.js'
import MediaGallery from '../components/MediaGallery.vue'
import panelView    from './panelView.js'
import MsgType      from '../engine/MsgType.js'
import WaveFile     from '../algo/WaveFile.js'
import registry, {parse, baseName} from '../engine/MediaRegistry.js'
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
import {elData}     from '../components/uiElement.js'
import {voiceColor} from './voiceColor.js'
import {EnvelopeSource, ChannelSource} from './waveSource.js'
import {applyParams, paramsOf} from '../algo/waveParams.js'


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
//  - `expand` opens the same plot large, with the component's controls
//  - `edit` makes that enlarged view the sample editor.  The component's buffer
//    is its base plus its own list of edits, so what comes back from the editor
//    is a description to add to that list and never the samples themselves --
//    which is what lets a project carry it and undo walk it back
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
  mixins:     [liveInputs, panelView],
  components: {WaveView, WaveEditor, MediaGallery},
  inheritAttrs: false,                       // teleport root; forwarded below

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

    expanded(open) {
      if (open) this.rebuild()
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
    // set.  On a compound face they do not: the element's own name is hoisted
    // and these are not (see CompoundMap.hoistFace).
    range() {
      const range = this.ui.range ?? []
      return range.every(p => this.comp.inputs?.[p]) ? range : []
    },


    // Everything the buffer is derived from, as one comparable value
    editKey() {
      return `${this.own?.src ?? ''}#${JSON.stringify(this.own?.edits ?? [])}` +
        `#${JSON.stringify(this.own?.params ?? {})}`
    },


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
    // rather than carried as far as the deref.  A compound face is where this
    // happens -- see `range` above.
    markers() {
      const l = []

      for (let marker of this.ui.markers || []) {
        const m = Object.assign({}, marker)
        m.port  = m.input ? this.comp.inputs?.[m.input]
          : this.comp.state?.[m.state]
        if (m.port) l.push(m)
      }

      return l
    },


    // A plot with nothing to grab and nothing to open stays a display, and the
    // pointer goes on through to the grid so the component still drags by it
    interactive() {return !!this.range.length || !!this.ui.expand},


    // The element's config bag.  `data` is taken here: this view is sent the
    // samples it draws under that name (see onMessage).
    own() {return elData(this.comp, this.ui)},


    name() {return this.own?.name || this.comp.name || this.comp.type},
    viewLabel() {return this.name},
    viewIcon()  {return 'fa-file-audio-o'},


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


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.addMsgListener(marker.port._index, this.onMessage)
  },


  unmounted() {
    this.revert()
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.removeMsgListener(marker.port._index, this.onMessage)
  },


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
    onMediaDrop(uri) {this.load(uri, baseName(parse(uri).path))},


    load(uri, name) {
      this.browsing    = false
      this.auditioning = false
      this.busy        = false
      this.token++               // strand any audition still in flight

      // The edits and the values belonged to whatever was loaded before, and
      // this is not it.  Keeping the values is worse than keeping the edits: a
      // clip saved with its stretch already in it, loaded back in, would be
      // stretched by the same amount a second time.
      this.commit({src: uri, name: name.replace(/\.wav$/i, ''), edits: [],
        params: {}}, 'load sample')
    },


    // Fields of the element's own bag, as one undoable edit
    commit(next, desc) {
      const d     = this.own ?? {}
      const patch = [], inverse = []

      for (const [key, value] of Object.entries(next)) {
        patch.push(['set', ['data', key], value])
        inverse.push(['set', ['data', key], d[key] ?? null])
      }

      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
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
    // What the component holds lives in the worker (a recorded buffer never
    // touches the config), so it has to be asked for -- see AudioEngine.dump.
    // A take too long to hand over is on disk instead, and is written out from
    // there a page at a time (see engine/samplePages.js).
    async onSave() {
      this.busy = true

      try {
        const store = await takeStore(this.compID)
        const dump  = store ? null : await this.$root.engine.dump(this.compID)

        if (!store && !dump?.channels?.[0]?.length)
          return this.$root.message('Nothing recorded to save')

        const name = await this.$root.prompt({title: 'Save Sample to Library',
          label: 'Sample',
          value: this.own?.name || this.comp.name || 'sample'})
        if (!name) return

        const path = name.endsWith('.wav') ? name : name + '.wav'

        if (store)
          await saveStream(this.ui.save, path, streamStore(store),
            {rate: store.rate, channels: store.channels,
              frames: store.length})

        else await registry.put(this.ui.save, path,
          new Blob([WaveFile.write(dump.channels, dump.rate)]),
          {rate: dump.rate, channels: dump.channels.length})

        this.$root.message(`Saved ${path}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)

      } finally {this.busy = false}
    },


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


    async buildDoc() {
      const src = this.own?.src
      if (!src) return this.editing = this.shown = null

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
        if (this.expanded)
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


    // --- Enlarged view ----------------------------------------------------
    open() {if (this.ui.expand) this.openView()},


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
    onToolDown(e) {if (!e.ctrlKey && !e.metaKey) e.stopPropagation()},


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
      this.was ??= this.range.map(p => this.comp.inputs[p].value)

      for (let i = 0; i < this.range.length; i++) {
        const name = this.range[i]
        const port = this.comp.inputs[name]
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
          end: this.comp.inputs[port].value}))
        .filter(m => m.start != m.end)

      if (!moved.length) return

      this.$root.command('begin-block', 'sample range')

      for (const {port, start, end} of moved)
        this.$root.command('set-value',
          {id: this.compID, port, key: 'value', start, end})

      this.$root.command('end-block')
    },


  }
}
</script>


<template lang="pug">
.waveform-plot(v-bind="$attrs")
  WaveView(:source="source", :sel="sel", :marks="marks", :edges="edges",
    layout="overlap", grid, :interactive="interactive", @update:sel="onSel",
    @sel-done="onSelDone", @click="open")

  .wf-tools(v-if="ui.browse || ui.save", @pointerdown="onToolDown")
    i.fa.fa-folder-open(v-if="ui.browse", title="Browse the library",
      @click.stop="browsing = true")
    i.fa.fa-floppy-o(v-if="ui.save", title="Save to the library",
      @click.stop="onSave")

  //- Paging a long sample in takes minutes, so it says how far it has got
  .wf-busy(v-if="busy")
    .wf-caching(v-if="caching") {{Math.round(caching * 100)}}%

  MediaGallery(v-if="browsing", :kind="ui.browse", :src="own?.src",
    @pick="load($event[0].uri, $event[0].name)", @audition="onAudition",
    @close="onCloseBrowser")

//- The same plot, large.  The editor carries its own toolbar, so there is no
//- column of generic controls beside it.
teleport(v-if="expanded", :to="viewSlot")
  .wf-body
    .wf-big
      //- The component's own buffer, editable.  What comes back is a
      //- description of the edit, which the component keeps (see onEdit).
      //- Browsing and saving are on its toolbar rather than beside it.
      WaveEditor(v-if="ui.edit && editing", :audio="editing",
        :values="own?.params", report, @edit="onEdit", @params="onParams",
        @browse="browsing = true",
        @msg="$root.message($event)")
      WaveView(v-else, :source="source", :sel="sel", :marks="marks",
        :edges="edges", layout="overlap", grid,
        :interactive="!!range.length", @update:sel="onSel",
        @sel-done="onSelDone")
</template>


<style lang="stylus">
.waveform-plot
  position relative
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%

  > .wave-view
    flex 1
    min-height 0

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

// The enlarged plot, as a tab of the bottom panel
.wf-body
  display flex
  flex 1
  min-height 0
  min-width 0

  .wf-big
    flex 1
    min-width 0
    display flex
    background #000

    .wave-view
      flex 1
      min-height 0

</style>
