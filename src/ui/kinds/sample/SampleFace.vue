<script>
import {markRaw, defineAsyncComponent} from 'vue'
import SampleView    from './SampleView.vue'
import SampleEditor  from './SampleEditor.vue'
import liveInputs   from '../../liveInputs.js'
import stateSub     from '../../stateSub.js'
import docEditor    from '../../docEditor.js'
import MediaGallery from '../../../components/MediaGallery.vue'
import FaceFrame    from '../../FaceFrame.vue'
import BankTools    from '../../BankTools.vue'
import sampleBanks  from './sampleBanks.js'
import elBox        from '../../elBox.js'
import WaveFile     from '../../../algo/WaveFile.js'
import registry, {parse, format, stemName}
  from '../../../engine/MediaRegistry.js'
import sampleBag    from './sampleBag.js'
import {carry}      from '../../../engine/carry.js'
import resolveMedia, {audition, staleComp}
  from '../../../engine/MediaResolve.js'
import {WAV}          from '../../../engine/mediaFormats.js'
import {stamp}        from '../../../engine/mediaPath.js'
import {takeStore, HOLD_SECONDS} from '../../../engine/samplePages.js'
import {saveStream}  from '../../../engine/mediaSave.js'
import {streamStore} from '../../../engine/sampleStream.js'
import {clipSeconds} from '../../../engine/SampleCache.js'
import {openPagedClip} from './clipSource.js'
import {clamp}      from '../../../engine/portScale.js'
import {marksOf}    from '../../voiceValues.js'
import {elValue, elDataPath} from '../../../components/uiElement.js'
import {voiceColor} from '../../voiceColor.js'
import T            from '../../theme.js'
import {EnvelopeSource, ChannelSource} from './samplePeaks.js'
import {applyParams, paramsOf} from '../../../algo/sampleParams.js'
import {sampOf, playOf, spbOf} from '../../../engine/sampleDoc.js'
import {renderLoop}  from '../../../engine/freeze.js'
import {barBeats}    from '../../../engine/MusicalTime.js'
import {pubState} from '../../../engine/CompoundMap.js'

// Late: the dialog's previews draw clips, and the clip kinds come back round
// to this face (see components/MediaPreview.vue, ui/kinds/index.js)
const BanksDialog = defineAsyncComponent(() =>
  import('../../../components/BanksDialog.vue'))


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
// The wave itself is SampleView, which the library's editor draws with too.  What
// it is handed here is the worker's decimated envelope, so a bucket is the only
// unit there is and every value on this plot is a fraction of the buffer.
//
// A component with BANKS holds a sample in each (see audio/Sampler.js).  What
// is drawn, loaded into and edited is one of them: in a panel the bank on show,
// on a face the one PLAYING where `bank` is wired -- and the bank on show while
// a take is recorded into it and kept.  On a face it sits in the frame every
// file-playing face has (see ui/FaceFrame.vue).

// Start green, end red, as the range has always been drawn
const EDGES = [T.startEdge, T.endEdge]


export default {
  name:       'SampleFace',
  panel:      true,
  panelIcon:  'fa-file-audio-o',
  // Its own panel, asked for rather than opened: a region to drag makes this
  // take the press, so the grid never sees the click (see UIView.onOpenPanel)
  emits:      ['open'],
  // `docEditor` LAST: it owns the edit surface, and brings the plain `editHost`
  // one in under it for where this plot owns no scope (see docScope)
  mixins:     [liveInputs, elBox, stateSub, sampleBag, sampleBanks, docEditor],
  components: {SampleView, SampleEditor, MediaGallery, FaceFrame, BankTools,
    BanksDialog},

  // The editor inside this one writes and steps through here, Ctrl-Z included
  // (see ui/kinds/sample/SampleEditor.vue)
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
    // the component hands back what that produced (see sampleBag.onEdit).
    editKey: {immediate: true, handler() {this.rebuild()}},

    // ...and what it plays out of that: redrawn from the audio already here
    playKey() {this.showDoc()},

    // With room it becomes the editor, which needs the buffer BEFORE the
    // values are baked into it (see rebuild)
    roomy(on) {
      if (on) this.rebuild()
      else this.editing = null
    },


    // A take is kept or dropped when the record button lets go.  Until then it
    // lives only in the worker, which is the one thing in a project nothing
    // else holds a copy of.
    recording(now, was) {
      if (was && !now) this.keepTake()
    },
  },


  computed: {
    // The browser's second accept, where there is something to keep: a sample
    // that is already a document has regions and effects that a REPLACE holds
    // on to and an OPEN drops (see components/MediaGallery.alt)
    replaceAlt() {
      return this.own?.regions?.length ? 'Replace audio' : ''
    },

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


    // --- the sample's own visit (see ui/docEditor.js) ------------------------
    // Only where this plot IS the editor.  A hundred trims and fades in there
    // are a hundred steps in it and one from the grid, which is the rule every
    // other sub-editor follows; on a face the same commits -- a sample dropped
    // on it, a take kept -- are the grid's, one at a time.
    //
    // The whole component and not the bag: the play region the editor marks
    // out is the component's start and end (see onLoopRange).
    docScope() {return this.roomy},
    docDesc()  {return 'edit sample'},


    edges() {return EDGES},


    // --- the play region ------------------------------------------------------
    // The two inputs this component marks its start and end with, as the range
    // the EDITOR shows: `range` names them, the source says how long the buffer
    // is, and the editor counts in frames as everything else does (see
    // SampleEditor.loopRange).
    //
    // It used to be the face plot's SELECTION, dragged out there.  Two things
    // wanted to be markers and there was one pair of them, so marking out a
    // stretch to normalize moved what the Sampler plays -- the same conflation
    // a sample clip had, and the same answer (Joseph, 2026-09-21).
    loopRange() {
      const len = this.source?.length
      if (this.range.length < 2 || !len) return null

      return {from: this.live(this.range[0]) * len,
        to: this.live(this.range[1]) * len}
    },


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


    // The face plot marks NOTHING out.  `range` names the region's two inputs
    // and the EDITOR is where they are moved; out here they are drawn as
    // markers, which is what they are on a face -- a readout (see the Sampler's
    // own face, and `loopRange`).  So the press on this plot has one meaning
    // again: open the panel.
    sel() {return null},


    // Everything over the wave.  A state marker is a readout and the component
    // sends one value per voice (see voiceValues), so a poly Sampler shows
    // where every note is playing.
    //
    // The range's two are markers here too, green and red as the range has
    // always been.  They were skipped as the selection's to draw, and when the
    // face stopped having one they were drawn nowhere (Joseph, 2026-09-24).
    marks() {
      const len = this.source?.length ?? 0
      const out = []

      for (const marker of this.markers) {
        const edge = this.range.indexOf(marker.input)

        for (const m of this.marksFor(marker)) {
          const at = this.fracOf(marker, m.value) * len
          if (!isFinite(at)) continue

          const color = 0 <= edge ? EDGES[edge]
            : marker.input ? marker.color || T.marker
              : voiceColor(m.vo, m.live ? 1 : 0.45)
          const width = marker.input ? marker.width || 1 : m.live ? 1.5 : 1

          out.push({at, color, width,
            ...(0 <= edge ? {edge: edge ? 'end' : 'start'} : {})})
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
      return [this.config?._index, this.bankPort?._index,
        ...this.markers.filter(m => m.state).map(m => m.port._index)]
    },


    // Which bank is playing, where the component says (see Sampler.update)
    bankPort() {return pubState(this.comp, 'bank')},


    // A plot with nothing to grab stays a display, and the pointer goes on
    // through to the grid -- so the component still drags by it, and a click on
    // it opens the panel (see Grid.openPanel)
    interactive() {return !!this.range.length},


    // The element's config bag, and the bank of it drawn.  `data` is taken
    // here: this view is sent the samples it draws under that name (see
    // onMessage).
    bag() {return elValue(this.comp, this.ui)},
    at()  {return elDataPath(this.comp, this.ui)},

    // Where its files are, for the banks dialog: the element's `browse`
    mediaPlace() {return this.ui.browse},

    drawn() {
      const p = this.playing
      const show = this.roomy || this.recording || this.keeping
      return show || !this.bag?.banks?.[p] ? this.onShow : p
    },

    own() {return this.bag?.banks ? this.bag.banks[this.drawn] : this.bag},


    name() {return this.own?.name || this.comp.name || this.comp.type},

    // ...and the FILE's, for the corner of the readout
    fileName() {
      return this.own?.name || stemName(parse(this.own?.src)?.path ?? '')
    },


    // Everything that changes what the component plays out of its audio, as
    // against the audio itself (see sampleBag.editKey): the document, and the
    // tempo its loop is measured against
    playKey() {
      const o = this.own
      return JSON.stringify([o?.regions, o?.play, o?.slip, this.$root.bpm,
        this.$root.timeSig])
    },
  },


  data() {
    return {
      data:     null,
      shown:    null,      // what to draw before the worker has spoken
      editing:  null,      // the buffer handed to the editor, when open
      states:   {},        // a state marker's payload, by element name
      browsing: false,
      caching:  0,         // a long sample being paged in, 0..1
      playing:  -1,        // the newest note's bank, -1 where nothing picks it
      keeping:  false,     // a take is being written, into the bank on show
    }
  },


  // Not reactive: audition bookkeeping only
  created() {
    this.auditioning = false
    this.token       = 0
    this.file        = null      // the decoded audio the plot is drawn from
  },


  unmounted() {this.revert()},


  methods: {
    onMessage(msg) {
      if (msg.index == this.config._index) this.data = msg.data
      else if (msg.index == this.bankPort?._index) this.playing = msg.data[0]
      else for (let marker of this.markers)
        if (msg.index == marker.port._index)
          this.states[marker.state] = msg.data
    },


    // --- Loading ----------------------------------------------------------
    // A sample dropped from the library (see UIView) on a component that holds
    // one.  Only `src` is committed -- MediaResolve fetches the samples, which
    // are far too large to travel through the undo history.  On a holder of
    // banks, a set or several dropped together go after the last (see
    // banks.openBanks).
    onMediaDrop(uri, uris = [uri]) {
      if (!this.bag?.banks) return this.load(uri)
      return this.openBanks(uris, () => this.load(uri))
    },


    // Which accept the browser was closed with: Load drops what was done to the
    // last file, Replace audio keeps every region and puts another take under
    // them (see components/MediaGallery.alt, ui/kinds/sample/sampleBag.replaceSrc)
    onPicked(files, how) {
      const f = files?.[0]
      if (!f) return

      if (how != 'alt') {
        if (!this.bag?.banks) return this.load(f.uri, f.name)
        this.browsing = false
        return this.openBanks(files.map(f => f.uri),
          () => this.load(f.uri, f.name))
      }

      this.browsing = false
      this.replaceSrc(f.uri, f.name)
    },


    load(uri, name) {
      this.browsing    = false
      this.auditioning = false
      this.busy        = false
      this.token++               // strand any audition still in flight

      // Which fields go with `src`, and why, is shared with the wavetable views
      // and with the error panel that replaces a missing file (see
      // engine/relink.js).  The kind comes off the uri: a Sampler handed a
      // recording drops the same fields it does for a sample.
      if (this.browsing == 'replace') return this.replaceSrc(uri, name)

      this.openSrc(uri, name)
    },


    // Where the bank drawn lives, which is what the mixin commits into (see
    // ui/kinds/sample/sampleBag.js)
    dataPath() {
      return this.bag?.banks ? [...this.at, 'banks', this.drawn] : this.at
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
    // What was just recorded is kept by saving it, and only so: the save dialog
    // opens on `takes/`, and a take not saved is gone -- the component goes
    // back to what it had (Joseph, 2026-11-05).  Saved, it is a sample like any
    // other, which a project refers to by id and an export carries.
    //
    // The edits and the values go with it: they described what to do to the
    // sample that was loaded before, and a take is not that sample.
    // A take is flushed to disk as it is recorded, so what is kept is written
    // from the store rather than handed over: twelve hours of it never exists
    // in one piece (see engine/samplePages.js, sampleStream.streamStore).
    async keepTake() {
      const dest = await this.$root.openBrowser({mode: 'save', place: 'take',
        name: `${this.$root.project} take ${stamp()}`, formats: [WAV]})

      if (!dest) {
        staleComp(this.compID)
        return resolveMedia(this.$root.graph, this.$root.engine)
      }

      this.busy    = true
      this.keeping = true

      try {
        const store = await takeStore(this.compID)
        let uri = null

        if (store)
          uri = await saveStream(dest.kind, dest.path, streamStore(store),
            {rate: store.rate, channels: store.channels,
              frames: store.length})

        else {
          // Nothing was flushed: a take short enough to still be in the
          // component, which hands it over as it always did
          const dump = await this.$root.engine.dump(this.compID)
          if (!dump?.channels?.[0]?.length) return

          await registry.write(dest.kind, dest.path,
            new Blob([WaveFile.write(dump.channels, dump.rate)]),
            {mime: 'audio/wav', rate: dump.rate,
              channels: dump.channels.length,
              sec: dump.channels[0].length / dump.rate}, dest.source)
          uri = format(dest.source, dest.kind, dest.path)
        }

        this.commit({src: await carry(uri), name: stemName(dest.path),
          edits: [], params: {}}, 'keep recording')

      } catch (e) {
        this.$root.message(`Could not keep the recording: ${e.message}`)

      } finally {this.busy = this.keeping = false}
    },


    // --- Editing ------------------------------------------------------------
    // The same derivation MediaResolve does for the worker, done here so the
    // editor draws exactly what is being heard
    rebuild() {this.buildDoc()},


    async buildDoc() {
      const src = this.own?.src

      this.file = null

      if (!src) {
        this.shown   = null
        this.editing = this.ui.edit ? this.blank() : null
        return
      }

      try {
        // A sample too long to hold is not decoded at all: it is drawn from the
        // envelope beside its pages, which is the same source the library's
        // editor draws a long clip with (see ui/kinds/sample/clipSource.js).  Nothing is
        // editable -- the component plays the pages as they are, so there is
        // nowhere for an edit to go (see MediaResolve.decode).  That is the one
        // thing this does that a bag alone cannot answer, which is why the
        // mixin declines it rather than deciding it (see ui/kinds/sample/sampleBag.js).
        if (HOLD_SECONDS < await clipSeconds(src)) return this.pagedDoc(src)

        // The file with this bag's own edits replayed onto it, derived the way
        // MediaResolve derives it for the worker
        const got = await this.sampleBuf()
        if (!got) return
        const {chans, rate, win} = got

        // Edits only.  The values go to the editor as values, not baked into
        // what it is shown -- it puts them on itself, so dragging one moves it
        // instead of adding another (see algo/sampleParams.js).
        if (this.roomy) this.editing = {name: this.name, chans, rate, win}

        this.file = {chans, rate}
        this.showDoc()

      } catch (e) {
        this.$root.message(`Cannot show sample: ${e.message}`)
        this.editing = this.shown = this.file = null
      }
    },


    // ...whereas the plot wants the finished thing: the audio as the component
    // PLAYS it.  A document with a loop is that loop once round, rendered as a
    // Bounce renders it -- its regions and what is done to them, and exactly
    // what `start` and `end` are fractions of (see audio/Sampler.loopLen).  It
    // drew the file, which is not what was heard (Joseph, 2026-09-24).
    showDoc() {
      const f = this.file
      if (!f) return

      const {chans, rate} = f
      let out = null

      if (0 < playOf(this.own).bars) {
        const spb = spbOf(this.$root.bpm, barBeats(this.$root.timeSig))

        out = renderLoop(sampOf(this.own, {secs: chans[0].length / rate, rate,
          spb}), chans, rate, spb)

      } else out = applyParams(chans, rate, paramsOf(this.own.params))

      this.shown = markRaw(new ChannelSource(out, rate))
    },


    // The long branch: pages on disk, an envelope to draw them from, and no
    // editor at all
    async pagedDoc(src) {
      const key = this.editKey
      this.busy = true

      try {
        const {source} = await openPagedClip(src,
          {onProgress: p => this.caching = p,
            onReady: () => this.$forceUpdate()})

        this.caching = 0
        if (key != this.editKey) return

        this.editing = null
        this.shown   = markRaw(source)

      } finally {this.busy = false}
    },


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


    // --- the play region ------------------------------------------------------
    // The editor moved a marker: onto the two inputs this component marks its
    // start and end with, as ONE undo step for the pair.  A step that put one
    // back and left the other is a region nobody ever set.
    //
    // Set values and not live ones -- what an undo puts back is what was
    // committed, not what the last modulated frame happened to use.
    onLoopRange({from, to}) {
      const len = this.source?.length
      if (this.range.length < 2 || !len) return

      const at = [from / len, to / len]

      this.$root.command('begin-block', 'sample range')

      for (let i = 0; i < 2; i++) {
        const port = this.leaf.inputs[this.range[i]]

        this.setSib(this.range[i], clamp(port, at[i]), port.value)
      }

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
  //- the edit, which the component keeps (see sampleBag.onEdit).
  //-
  //- ...and the play region, which is the two INPUTS this component marks its
  //- start and end with.  Dragged in here rather than on the face, where the
  //- selection doubled as both: the same two markers a sample clip has, in the
  //- same editor, by the same mechanism (see ui/kinds/sample/SampleEditor.vue).
  SampleEditor(v-if="roomy && ui.edit && editing", :audio="editing",
    :values="own?.params", :loopRange="loopRange", :bag="own", report,
    :setsRoot="!!leaf.inputs?.root",
    @edit="onEdit", @params="onParams", @doc="onDoc", @live="onDocLive",
    @loop-range="onLoopRange", @root="setSib('root', $event)",
    @browse="browsing = $event || true",
    @msg="$root.message($event)")
    //- The banks, on the editor's own bar: which is on show is what it edits
    template(v-if="bag?.banks", #banks)
      BankTools(:count="banks.length", :shown="onShow",
        :help="'ui/SampleEditor:part.banks'", @bank="setBank",
        @add="addBank", @del="delBank", @clear="clearBanks", @manage="managing = true")
      span.pb-rule

  //- A readout, and a click that opens the panel.  It marked a region out
  //- before, which is the editor's now -- so the press here has one meaning
  //- again (see elBox, `sel`).  On a face, in the frame: the banks and a
  //- shortcut for loading over it, what it is playing under it.  With room this
  //- is the editor, whose own toolbar carries both loading and saving.
  FaceFrame(v-else, :count="banks.length", :shown="onShow", :playing="playing",
    :name="own?.src ? fileName : ''", :bare="roomy",
    :browse="ui.browse ? 'Browse the library' : ''", @bank="setBank",
    @open="browse")
    SampleView(:source="source", :marks="marks", :edges="edges",
      layout="overlap", grid, :interactive="interactive", @click="onOpen")

  //- Paging a long sample in takes minutes, so it says how far it has got
  .wf-busy(v-if="busy")
    .wf-caching(v-if="caching") {{Math.round(caching * 100)}}%

  MediaGallery(v-if="browsing", :place="ui.browse", :src="own?.src",
    :alt="replaceAlt", @pick="onPicked", @audition="onAudition",
    @close="onCloseBrowser")
  BanksDialog(v-if="managing", :host="this", @close="managing = false")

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
    background var(--canvas-bg)

  .wf-busy
    position absolute
    inset 0
    background var(--busy)
    display flex
    align-items center
    justify-content center

    .wf-caching
      font-size 0.8em
      color var(--busy-ink)

</style>
