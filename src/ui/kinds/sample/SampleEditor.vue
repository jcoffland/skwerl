<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {markRaw, toRaw}       from 'vue'
import SampleView             from './SampleView.vue'
import ProgressDialog         from '../../../components/ProgressDialog.vue'
import ProgressBar            from '../../../components/ProgressBar.vue'
import {plain}                from '../../banks.js'
import MediaGallery           from '../../../components/MediaGallery.vue'
import previewURL              from '../../../engine/SamplePreview.js?worker&url'
import FFT                     from '../../../algo/FFT.js'
import {format}    from '../../../engine/MediaRegistry.js'
import {saveMediaTo} from '../../../engine/mediaSave.js'
import SampleBuffer, {copyOf, isShared, SHARED}
  from '../../../algo/SampleBuffer.js'
import * as edit              from '../../../algo/sampleEdit.js'
import * as pieceEdit         from '../../../algo/pieceEdit.js'
import {encodeStream}          from '../../../engine/encode.js'
import {ChannelSource, clampView, clock} from './samplePeaks.js'
import {PAD} from '../../editor/Axis.js'
import {openPagedClip}    from './clipSource.js'
import {cacheOf, blobOf, clipSeconds} from '../../../engine/SampleCache.js'
import {streamPieces, streamChans}   from '../../../engine/sampleStream.js'
import {mediaSink}                  from '../../../engine/sink.js'
import PagedDoc  from '../../../engine/PagedDoc.js'
import openSource from '../../../engine/audioSource.js'
import editorKeys from '../../editorKeys.js'
import Select     from '../../../components/Select.vue'
import {SAMPLE_MODES, SAMPLE_SEL, SAMPLE_VALUE} from './sampleTools.js'
import {selTables}  from '../../editor/tools.js'
import {typing}   from '../../keys.js'
import {ctrlKey}  from '../../pointer.js'
import {DIVISIONS, beatsFor, barBeats} from '../../../engine/MusicalTime.js'
import EditorBar  from '../../editor/EditorBar.vue'
import PopupMenu  from '../../../components/PopupMenu.vue'
import RegionEdit from './RegionEdit.vue'
import feederURL from '../../../engine/PagedFeeder.js?worker&url'
import RingBuffer from '../../../engine/RingBuffer.js'
import {RING}     from '../../../engine/sampleBlock.js'
import {DEFAULTS, paramsOf, applyParams, renderParams,
  levelAt, isDefault, curveFor} from '../../../algo/sampleParams.js'
import {sampOf, extentOf, fxOf, trimFx, isPlain, endOf, eraseIn, keepIn,
  splitAt, byId, copyIn, pasteIn, collapseIn, repeatIn, fxIn, docAt, readsAt,
  spbOf,
  dropIn, copyAt, trimTo, stretchTo, slipAt, sampFile, docKey,
  playOf}
  from '../../../engine/sampleDoc.js'
import {sampsFile, carrySamp} from '../../../engine/sampleFile.js'
import SampleSource, {regionsOf} from '../../../engine/SampleSource.js'
import SampleWindow from '../../../algo/SampleWindow.js'
import {EDIT_SECONDS, openPaged as pagedWindow, closeSample}
  from '../../../engine/samplePages.js'
import {freezeDoc}  from '../../../engine/freeze.js'
import {onsetsIn}   from '../../../algo/onsets.js'
import {SAMP} from '../../../engine/mediaFormats.js'

// The library's sample editor: a SampleBuffer with a transport, a toolbar and a way
// out to a file or back to the library.  The waveform itself is SampleView, which
// the Sampler's own plot draws with too.
//
// Nothing here writes over what was opened.  An edit lives in the document
// until it is saved, and saving asks for a name -- so the way to lose an
// original is to type its name back, which the registry asks about again.
//
// Decoding costs rate * channels * 4 bytes a second: a gigabyte and a half an
// hour, and sixteen for twelve hours, which is not a thing a tab holds.  So
// past EDIT_SECONDS the clip is not decoded into memory at all.  It is paged
// onto disk once (see SampleCache) and read back as the view and the transport
// ask for it -- drawn from an envelope, played out of a ring a worker fills.
//
// It is still edited: the document becomes a list of extents over those pages
// rather than a buffer, so a cut is bookkeeping and undo carries pieces (see
// PagedDoc, pieceEdit.js).  What is given up is the tools that resynthesise --
// a stretch, a pitch shift -- because those have to produce samples, and there
// is nowhere for twelve hours of new samples to go.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// How far the pointer travels for one unit of each tool, and on which axis.
// Negative because up is louder, higher and steeper, and up is -y.
// How far the pointer travels for one unit of each tool, and on which axis.
// Negative because up is louder, higher and steeper, and up is -y.
//
// Every one of these SETS a value rather than adding an edit.  Dragging a
// stretch to 2x and back to 1x leaves the sample as it started, because there
// was never a 2x baked into anything -- there is one stretch and it is now 1
// (see algo/sampleParams.js).
// The fade is not here: it is dragged by its own handles on the curve rather
// than by pushing the pointer around (see SampleView.fadeKnobs).
const TOOLS = {
  gain:    {axis: 'y', per:  -3},     // px per dB
  stretch: {axis: 'x', per: 250},     // px per doubling of the length
  pitch:   {axis: 'y', per: -14},     // px per semitone
}

const STRETCH = {min: 1 / 8, max: 8}

// Tools whose preview cannot be a multiplier, so they have to be rendered
const SLOW = new Set(['stretch', 'pitch'])

// ...and what a clip on disk cannot do at all, so it is not offered: a stretch
// or a pitch has to produce samples and there is nowhere for twelve hours of
// them to go, and a cut splits a REGION, which a paged clip has none of.  They
// were in the list and did nothing (Joseph, 2026-10-12).
const PAGED_OFF = new Set(['cut', 'pitch', 'stretch'])
const PAGED_SEL = selTables(SAMPLE_MODES.filter(m => !PAGED_OFF.has(m.id)),
  m => SAMPLE_MODES.indexOf(m) + 1)

// ...and with a DOCUMENT over the pages a cut splits a region like any other:
// only what renders stays off (see engine/sampleDoc.needsFreeze)
const DOC_PAGED_OFF = new Set(['pitch', 'stretch'])
const DOC_PAGED_SEL = selTables(
  SAMPLE_MODES.filter(m => !DOC_PAGED_OFF.has(m.id)),
  m => SAMPLE_MODES.indexOf(m) + 1)

let feeds = 0     // a name for each editor's window over the pages

// What was left set last time, or the default.  The one place this editor
// reaches localStorage (see components/panelState.js, which does the same for
// the bottom panel).
// What was left set last time, if it is still one of the things it may be: a
// tool that has since been renamed or a division that has gone would otherwise
// come back as a setting nothing answers to.
const kept = (key, dflt, ok) => {
  const v = localStorage.getItem(key)

  return v != null && (!ok || ok.includes(v)) ? v : dflt
}


// What Normalize brings a region's peak to.  The same target the destructive op
// used, so a sample normalized before and after this reads the same (see
// sampleEdit.normalizeOp).
const NORM = -0.3


export default {
  name: 'SampleEditor',
  mixins: [editorKeys],
  components: {SampleView, ProgressDialog, ProgressBar, MediaGallery, EditorBar,
    PopupMenu, RegionEdit, Select},

  // Whoever owns the scope owns the step, and reporting to a host is exactly
  // that: the samples here are the host's buffer and what is made here is a
  // description of what to do to it, so its scope is the one the buttons and
  // Ctrl-Z step (see ui/kinds/sample/SampleFace.vue and ui/editHost.js).
  inject: {editHost: {default: null}},

  props: {
    // Audio to open, by uri: {name, sec, uri}
    clip:   {type: Object, default: null},
    // ...or audio already in hand, which the host owns: {name, chans, rate}.
    // A Sampler's buffer is its base with its edit list replayed onto it, so
    // the host is the one that can change it -- this reports what was done and
    // waits to be handed the result (see SampleFace).  Or, from a host for a
    // file too long for it to hold, that file: {name, uri, sec}, read here as
    // a `clip` is (see sampleBag.sampleBuf).
    audio:  {type: Object, default: null},
    // What the host has those values set to, where it keeps them itself
    values: {type: Object, default: null},
    report: {type: Boolean, default: false},
    // Whether the host plays at a root key it can be told -- a Sampler -- so
    // what `measure` finds can be handed back through `root`
    setsRoot: {type: Boolean, default: false},

    // The stretch of the clip that PLAYS, in FRAMES: `{from, to}`, or null for
    // all of it.  A host that has a play region of its own -- a Lanes sample
    // clip, whose region is the window it loops -- hands it over here and takes
    // it back through `loop-range`, so the selection in this editor and the
    // repeat lines on the lane are one thing (see SampleClipEditor).
    //
    // Frames, because that is what a selection in here IS.
    //
    // Not `play` or `region`: this editor already has a `play()` and a
    // `region()`, and either would have quietly shadowed one of them.
    loopRange: {type: Object, default: null},

    // The media bag itself, where the host holds one: a sample is a DOCUMENT --
    // a file, the stretches of it that play and what is done to each -- and
    // with one of those in hand this editor edits regions rather than one set
    // of values over the whole file (see engine/sampleDoc.js).
    //
    // Absent, everything below falls back to what it always did: one buffer,
    // one set of values.  That is the library's own wave editor and the paged
    // path, neither of which has a document yet.
    bag: {type: Object, default: null},

    // Whether this editor is something you go BACK from -- a clip on a lane
    // is, the library's own sample editor is not.  The button lands on this
    // toolbar rather than on a bar of the host's above it, which is where the
    // curve editor's is and what makes the two read the same (Joseph,
    // 2026-09-22).
    back: {type: Boolean, default: false},
  },

  // `doc` carries the WHOLE document and not its regions: the play region and
  // the slip are the document's too, and an emit that named only the regions
  // dropped both -- which read as the play region refusing to be moved
  // (Joseph, 2026-09-22).
  emits: ['msg', 'browse', 'loop-range', 'doc', 'live',
    'back', 'root', 'saved', 'edit-part'],


  data() {
    return {
      doc:     null,
      source:  null,
      // The document is markRaw -- its megabytes of typed arrays must not be
      // proxied -- so nothing inside it is reactive and the toolbar would never
      // hear an edit.  refresh() copies out the few facts the UI reads.
      stat:    {length: 0, dirty: false, canUndo: false, canRedo: false,
        undoDesc: '', redoDesc: ''},
      // What the sample is SET to, as opposed to what was done to it.  Mirrored
      // out of the document, which is where they live so that undo reaches them
      // (see SampleBuffer.setParams); a drag moves them and nothing accumulates.
      params:  {...DEFAULTS},
      // What `out` was actually derived with.  Usually `params`, but during a
      // stretch or a shift the vocoder has been run on the drag's values and
      // the samples are ahead of what is committed.
      shown:   {...DEFAULTS},
      // What is on screen, in samples.  ALWAYS a window, and never null.
      //
      // Null used to mean "all of it", which made the axis follow the document:
      // any edit that changed the extent -- dragging the last region back from
      // past the end, shrinking the play region -- rescaled the whole picture
      // under the hand that did it.  A window is held against the room there
      // is, so it stays where it was put and Fit is how you go back (Joseph,
      // 2026-09-23; see refresh, zoomAll).
      view:    null,
      sel:     null,           // {start, end} in samples, ordered
      pos:     0,              // playhead, in samples
      playing: false,
      repeat:  false,          // the transport goes round
      loop:    null,           // the host's PLAY REGION, in samples
      layout:  'stack',
      // Where the markers land.  MUSICAL, at the project tempo: a range in a
      // sample is nearly always a range of beats -- a loop, a bar of a break,
      // one hit out of a row of them -- and a marker a few frames off a beat is
      // a marker in the wrong place (Joseph, 2026-09-21).
      // Remembered between sessions, like the panel's own size and the side
      // panel's width: what tool is in hand and what it snaps to is how you
      // work, not something about the sample.  NOT on the undo stack for the
      // same reason -- Ctrl-Z is for what you did to the audio (Joseph,
      // 2026-09-22).
      snapOn:  kept('waveSnap', '1') == '1',
      snapEdge: kept('waveSnapEdge', '1') == '1',
      // ...and to the attacks, once there are any to snap to.  Magnetic like
      // the edges and not forced: movement is free until something is near.
      snapCue: kept('waveSnapCue', '1') == '1',
      snapDiv: kept('waveSnapDiv', '1/16', DIVISIONS),
      note:    '',             // what the last tool said
      tool:    kept('waveTool', 'pointer', SAMPLE_MODES.map(m => m.id)),
      pending: null,           // where a drag has the values, mid-gesture
      dragFade: '',            // ...and which fade handle is being dragged
      // Which regions the values act on, and which of them they are SHOWN
      // from -- by ID, never by place in the list (see engine/sampleDoc.js).
      // Nothing selected is an empty list and `picked` 0: there is no region
      // zero, so there is no way for "none" to be read as "the first one".
      picked:   0,
      picks:    [],
      pend:     null,          // what was committed, until the prop says so
      moving:   null,          // ...and where a drag has one, mid-gesture
      copied:   null,          // regions cut or copied, waiting to be pasted
      band:     null,          // what was selected when a rubber band started
      // Where the attacks are, in the FILE's own seconds.  Against the file and
      // not the document, so a marker stays on the sound it was found on when
      // a region is moved, trimmed or slid (see engine/sampleDoc.docAt).  Not
      // saved and not on the undo stack: they are a measurement of the audio,
      // and the audio is what the file holds (Joseph, 2026-09-22).
      cues:     [],
      menuOn:   false,         // the region menu, once it has been wanted once
      editOn:   false,         // ...and the dialog, the same way
      menuAt:   0,             // ...and which region it is about
      menuPos:  0,             // ...and where it was opened, for Paste here
      // Where the pointer is over the wave, in frames, or null when it is not
      // over it at all.  A paste lands here and a cut splits here, so it is
      // read out on the toolbar and drawn as a faint playhead (Joseph,
      // 2026-09-22).
      hoverAt:  null,
      browsing: null,          // the save browser's mode while it is up
      bouncing: false,         // ...and it is writing audio, not the document
      saveName: null,          // ...under a name other than the clip's
      savePart: 'all',         // ...and what its footer control says to write
      carry:    false,         // ...or, for a document, whether its audio goes in
      busy:    '',
      // The clip is on disk rather than in memory: {store, key}.  Everything
      // that differs between the two modes keys off this being set.
      paged:   null,
      caching: 0,             // ...and how far an import has got, 0..1
      failed:  false,         // the load gave up, and `busy` says why
    }
  },


  computed: {
    // --- the document ------------------------------------------------------
    // What the host's bag says, in seconds, or null where there is no document
    // to edit.  Built from the FILE's own length, which is the one thing a
    // document does not carry (see sampleDoc.sampOf).
    sampleDoc() {
      return this.bag && this.fileLen
        ? sampOf(this.bag, {secs: this.fileLen / this.rate, rate: this.rate,
          spb: this.spb})
        : null
    },


    // The document's two units meet here.  It PLACES in bars and names the file
    // in seconds; this editor's axis is FRAMES, so `bar` is what turns one into
    // the other and `rate` the other (see engine/sampleDoc.js).
    beats() {return barBeats(this.$root.timeSig)},
    spb() {return spbOf(this.$root.bpm, this.beats)},
    bar() {return Math.max(1, this.spb * this.rate)},

    fileLen() {
      return this.paged ? this.paged.store.length
        : this.doc?.chans?.[0]?.length ?? 0
    },

    // The committed document as one value, which is what a rebuild keys off and
    // what a held commit retires on (see engine/sampleDoc.docKey, emitDoc)
    docStamp() {return this.sampleDoc ? docKey(this.sampleDoc) : ''},

    // The document with whatever is being DRAGGED in it: the values of the
    // picked region, or a region being moved or trimmed.  One place a gesture
    // is folded in, so the picture follows the pointer without a preview path
    // of its own -- and nothing is committed until the drop.
    liveDoc() {
      let doc = this.pendDoc() ?? this.sampleDoc
      if (!doc) return null

      const on = this.onRegions_()

      if (this.pending && on.length)
        doc = {...doc, regions: doc.regions.map(r =>
          on.includes(r.id) ? {...r, fx: trimFx(this.pending)} : r)}

      const m = this.moving

      if (m) doc = m.phase != undefined ? this.slid(doc, m)
        : !m.edge ? this.dragged(doc)
          : m.stretch ? stretchTo(doc, m.id, m)
            : trimTo(doc, m.id, m)

      return doc
    },

    // ...and in frames, which is what a view and a reader both work in
    regions() {
      return this.liveDoc
        ? regionsOf(this.liveDoc, this.rate, this.levelWin())
        : null
    },

    // The region the values are shown from, or null where the pick has gone
    // stale -- a deleted region leaves an id nothing answers to
    region_() {return byId(this.sampleDoc, this.picked)},


    // The transients on the DOCUMENT's axis, in frames: every region that reads
    // a marked stretch of the file gets a marker where it reads it.  So a hit
    // copied to four places is marked in all four, which is what the marker is
    // about -- the sound, not the place.
    cueAt() {
      const doc = this.liveDoc
      if (!doc || !this.cues.length) return null

      const out = []

      for (const r of doc.regions)
        for (const f of this.cues)
          if (readsAt(doc, r, f))
            out.push(Math.round(docAt(doc, r, f) * this.rate))

      return out.sort((a, b) => a - b)
    },

    // What the document covers, in FRAMES: every region, and the loop.
    //
    // The loop's END is worked out here and not in `extentOf`, because the
    // loop's length is BARS and this is where the tempo is known.  Leaving it to
    // `extentOf` -- which cannot convert and so leaves it out -- fitted the view
    // to the audio alone, and a loop reaching past it was off the right of the
    // window (Joseph, 2026-09-23).
    docSpan() {
      const doc = this.sampleDoc
      if (!doc) return null

      const e = extentOf(doc), p = playOf(doc)
      const end = p.from * this.rate + p.bars * this.bar

      return {from: Math.round(Math.min(e.from, p.from) * this.rate),
        to: Math.round(Math.max(e.to * this.rate, end))}
    },

    // ...and how long it is, which is what the axis runs over: past the last
    // region if the loop reaches further, and past the file wherever a region
    // was placed beyond it
    docLen() {return Math.max(0, this.docSpan?.to ?? 0)},

    length()  {return this.sampleDoc ? this.docLen : this.stat.length},

    // How far a MARKER may be put, which is further than the document runs: the
    // play region may reach past the last region, and that is how a clip comes
    // to hold silence at its end (see SampleView.max, which gives the axis the
    // same room)
    room() {return this.sampleDoc ? this.docLen * 2 : this.length},
    // The host's, where it owns the document (see SampleDocEditor)
    dirty()   {return this.editHost?.hostDirty ?? this.stat.dirty},

    // The host's scope where there is one, the document's own stack otherwise.
    // With a host the document is never edited at all -- every op is reported
    // rather than applied -- so its stack stands empty and these read dead.
    canUndo()  {return this.editHost?.hostUndoable ?? this.stat.canUndo},
    canRedo()  {return this.editHost?.hostRedoable ?? this.stat.canRedo},
    undoDesc() {return this.editHost?.hostUndoDesc ?? this.stat.undoDesc},
    redoDesc() {return this.editHost?.hostRedoDesc ?? this.stat.redoDesc},

    // ...as the bar shows them, held while the editor is busy (see EditorBar)
    steps() {
      return {undoable: this.canUndo && !this.busy,
        redoable: this.canRedo && !this.busy,
        undoDesc: this.undoDesc, redoDesc: this.redoDesc}
    },

    // Fixed for the life of the document, so this one can be read off it
    rate()    {return this.doc?.rate ?? 48000},
    name()    {return this.audio?.name ?? this.clip?.name ?? 'sample'},
    // The file this reads itself, where it is not handed the samples
    file()    {return this.audio?.chans ? null : this.audio ?? this.clip},

    // A paged clip is edited by describing it, so cuts, trims and levels are
    // all there.  What is not is anything that has to RENDER samples -- a
    // stretch, a pitch shift -- for a clip whose samples are on disk.
    canRender() {return !this.paged},
    // Played out of a feed rather than handed to the worklet whole: a clip on
    // disk, and a document read through its regions (see RingFeed)
    fed()       {return !!this.paged || !!this.sampleDoc},
    ready()     {return !!this.doc},
    // Nothing else is busy before there is a document: this is the load
    loading()   {return !this.ready && !!this.busy},

    // Paste is the one edit that cannot be described, only carried -- so it is
    // not something a host keeping a list of descriptions can be handed
    // Nothing set: no fade, no gain, no shift, no stretch
    plain() {return isDefault(this.params)},
    // ...and every region, which is what Reset acts on with none selected
    allPlain() {return this.allHave(isPlain)},


    // The project's own headroom trim, as a level.  Everything the engine plays
    // leaves through it (see outputStage), and a preview that skipped it would
    // come back some 9dB hotter than the same sample in a patch -- which is
    // exactly the level you are listening to it to judge.
    headroom() {return Math.pow(10, (this.$root.headroom ?? 0) / 20)},

    mono() {return (this.doc?.channels ?? 1) < 2},


    // The playhead is the only thing over the wave that is not the selection.
    // Its colour is the view's -- phosphor green, and the same line it draws
    // faintly wherever the pointer is (see SampleView.drawMarks).
    marks() {return [{at: this.pos}]},


    // The armed tool's own scale down the left.  Only gain and pitch have one:
    // a stretch shows itself in the wave and a fade in its curve.
    gutter() {
      const p = this.pending ?? this.params

      if (this.tool == 'gain') return {value: p.gain, min: -60, max: 24,
        unit: 'dB', label: 'gain', places: 1,
        ticks: [24, 12, 0, -12, -24, -36, -48, -60]}

      if (this.tool == 'pitch') return {value: p.pitch, min: -24, max: 24,
        unit: '', label: 'semi', places: 2, ticks: [24, 12, 0, -12, -24]}

      return null
    },


    // Only while a stretch is being dragged: the rest of the time the wave on
    // screen already has the stretch in it.
    //
    // Never with a document: there the stretch belongs to ONE region and the
    // drag is already in the region list, so scaling the whole axis would move
    // every other region with it (see `regions`).
    timeScale() {
      if (this.sampleDoc) return 1
      if (this.tool != 'stretch' || !this.pending) return 1

      // Against what has been rendered, not what is committed: once the drag's
      // stretch is actually in the samples there is nothing left to fake
      return this.pending.stretch / (this.shown.stretch || 1)
    },


    // The two fades as the view wants them.  Always handed over, so the curve
    // is on screen whether or not the tool is armed -- what the sample is set
    // to should not be a thing you have to pick up a tool to see.
    fades() {
      const p = this.pending ?? this.params

      return {in: p.fadeIn, out: p.fadeOut}
    },


    // The region, in the clip's OWN samples: the editor counts in the stretched
    // timeline it draws, and the worklet reads the unstretched clip
    sourceRegion() {
      const {start, end} = this.region
      // A document IS the editor's own timeline, so there is nothing to scale:
      // what the markers say is where the samples are (see DocFeed)
      const to = this.sampleDoc ? 1 : 1 / (this.params.stretch || 1)

      return [Math.round(start * to), Math.round(end * to)]
    },


    // What plays: the selection when playback is held to it, the whole clip
    // otherwise.  A loop comes back to the START of this, not to wherever the
    // playhead happened to be when play was pressed -- going round from the
    // middle to the end for ever is not a loop of anything.
    // What plays, which is all of it: the transport runs over everything the
    // editor shows, and what sounds inside that is the PLAY REGION's business.
    // A second switch for playing the marked range alone was a third answer to
    // "what am I hearing" (Joseph, 2026-09-22).
    region() {return {start: 0, end: this.length}},


    // The selection as it is ON SHOW, which is only while the Select tool is in
    // hand.  Kept under the others, but a range you cannot see is not one an
    // edit may act on: Normalize with the pointer normalized a stretch nobody
    // could see (Joseph, 2026-10-12).
    shownSel() {return this.ranging ? this.sel : null},


    // Whether the markers are around the whole clip, which is what the labels
    // and the range-only buttons key off.  With a document there may be no
    // range at all, and none is not "all of it" -- it is nothing marked out.
    whole() {
      const s = this.shownSel
      return !s || (s.start <= 0 && this.length <= s.end)
    },


    // What an edit acts on: the selection, or all of it where there is none.
    // Every op reads this, so "Normalize" with nothing selected normalizing
    // the whole clip is one rule and not twelve.
    range() {return this.shownSel ?? {start: 0, end: this.length}},


    // --- the grid ---------------------------------------------------------
    // One step of it, in FRAMES.  The sample's own rate, not the engine's: the
    // document is drawn and marked out in its own samples (see take).
    snapStep() {
      const beats = beatsFor(this.snapDiv)
      const bpm   = this.$root.bpm || 120

      return 0 < beats ? beats * this.rate * 60 / bpm : 0
    },

    divs() {return DIVISIONS},

    // The tool dropdown, and what it says it is.  A tool that cannot run here
    // is not in it (see PAGED_OFF); the rest keep their digits.
    toolSel() {
      return !this.paged ? SAMPLE_SEL : this.sampleDoc ? DOC_PAGED_SEL
        : PAGED_SEL
    },
    // ...and what is not in it
    toolsOff() {
      return !this.paged ? null : this.sampleDoc ? DOC_PAGED_OFF : PAGED_OFF
    },

    toolTip() {
      const t = SAMPLE_MODES.find(m => m.id == this.tool)

      return `${t?.name ?? 'Pointer'} — ${t?.hint ?? ''}`
    },

    // ...and where its lines fall across what is on show.  The bar ruler above
    // numbers the same song grid itself (see SampleView.drawRuler).
    //
    // Capped: zoomed out, a sixteenth grid over a minute of audio is thousands
    // of lines a pixel apart, which is a grey wash and a wasted frame.  A
    // coarser grid is still drawn, so the wave is never without one.
    gridAt() {
      if (!this.length) return null

      const bar  = this.bar
      const fine = this.snapOn ? this.snapStep : 0
      const start = this.view?.start ?? 0

      // To the end of the AXIS and not the end of the audio: a marker may be
      // put past the last sample, and a ruler that stopped at the audio left
      // the ground you can drag into unnumbered (Joseph, 2026-09-22).
      const end = this.view?.end ?? this.room

      // The finest that will fit, and there is ALWAYS one: the fine grid, the
      // bar, or as many bars as it takes.  It used to give up and answer
      // nothing, which took the whole gutter away with it -- so scrolling far
      // enough right made the band vanish and the wave jump.
      let step = 0 < fine && (end - start) / fine <= 400 ? fine : bar

      while (0 < step && 400 < (end - start) / step) step *= 2
      if (!(0 < step)) return null

      const out = []
      for (let s = Math.ceil(start / step) * step; s <= end; s += step)
        out.push({at: s})

      return out
    },


    // What a tool is set to right now, in its own units
    toolNote() {
      const p = this.pending ?? this.params

      // A region's handle carries its id (`3:in-end`) and its length is in the
      // seconds a document counts in; the buffer's own is in frames (see
      // onFadeDrag).  Read as the buffer's, a region's fade in said "fade
      // out" and a length the rate too small.
      if (this.dragFade) {
        const k = this.dragFade.slice(this.dragFade.indexOf(':') + 1)
        const f = p[k.startsWith('in') ? 'fadeIn' : 'fadeOut']
        const secs = this.dragFade.includes(':') ? f.len : f.len / this.rate

        return `fade ${k.startsWith('in') ? 'in' : 'out'} ` +
          `${secs.toFixed(3)}s, curve ${f.curve.toFixed(2)}` +
          `${f.curve < 0.98 ? ' (fast)' : 1.02 < f.curve ? ' (slow)'
            : ' (linear)'}`
      }

      switch (this.tool) {
      case 'gain':
        return `${0 <= p.gain ? '+' : ''}${p.gain.toFixed(1)} dB`

      case 'pitch':
        return `${0 <= p.pitch ? '+' : ''}${p.pitch.toFixed(2)} semitones`

      case 'stretch': {
        // Against the base's own length: the number is what the sample IS set
        // to, not what this drag added to it
        const secs = this.doc ? this.doc.length / this.rate : 0

        return `x${p.stretch.toFixed(3)}  (${secs.toFixed(3)}s to ` +
          `${(secs * p.stretch).toFixed(3)}s)`
      }

      }

      return ''
    },


    // The drag drawn into the wave before any of it is committed: a multiplier
    // per sample, which for a fade IS the curve being dragged.  Null while
    // nothing is being dragged, so the draw loop pays nothing for it.
    // The level the samples do NOT carry: gain and fade are held out of what is
    // rendered and put on at playback (see sampleParams.levelAt), so this is the
    // whole of them rather than a change on top of something already applied.
    // Nothing is divided out, so nothing can blow up where a fade reaches zero.
    shape() {
      const p   = this.pending ?? this.params
      const len = this.length

      if (isDefault(p)) return null

      return s => levelAt(s, len, p)
    },


    // The one readout, top right, and it says two different things.
    //
    // With the RANGE tool in hand it is the range -- that is what the tool is
    // for and what every command beside it acts on.  In every other mode there
    // is no range to report, so it says where the POINTER is: the time and the
    // beat, at the place it would actually land once the snap has had it, which
    // is where a cut goes and where a paste lands (Joseph, 2026-09-22).
    selInfo() {
      if (this.note) return this.note

      if (!this.ranging) return this.hoverInfo

      if (!this.sel) return `${clock(this.length / this.rate)} total`

      const len = (this.sel.end - this.sel.start) / this.rate

      return `${clock(this.sel.start / this.rate)} – ` +
        `${clock(this.sel.end / this.rate)}  (${len.toFixed(3)}s)`
    },


    hoverInfo() {
      const at = this.pointAt
      if (at == null) return `${clock(this.length / this.rate)} total`

      const secs  = at / this.rate
      const beats = secs * (this.$root.bpm || 120) / 60

      return `${clock(secs)}   bar ${Math.floor(beats / this.beats) + 1}.` +
        `${(beats % this.beats).toFixed(2)}`
    },


    // Where a click would LAND, which is where the pointer is once the snap has
    // had it -- and the playhead when the pointer is not over the wave at all
    pointAt() {
      return this.hoverAt == null ? null
        : Math.round(this.snapOne(this.hoverAt, null))
    },


    // Whether there is anything to snap to the attacks with: the switch is on
    // AND something has been detected.  A switch that does nothing until a
    // measurement has been taken says so by being dead (see detect).
    //
    // A COMPUTED.  It was a method, so `this.cueSnap` was a function -- always
    // truthy -- and the snap could not be turned off (Joseph, 2026-09-22).
    cueSnap() {return this.snapCue && !!this.cues.length},


    // --- the tool in hand -----------------------------------------------------
    ranging()   {return this.tool == 'range'},
    valueTool() {return SAMPLE_VALUE.has(this.tool)},

    // What the range commands act on, or null where none is marked out.  A
    // range nobody dragged is not a range: there is no implicit whole-document
    // one, because that is how Delete came to take every region at once
    // (Joseph, 2026-09-22).
    marked() {
      const s = this.sel

      return s && s.start < s.end ? {from: s.start / this.rate,
        to: s.end / this.rate} : null
    },
  },


  watch: {
    // The host re-derived it -- an edit landed, or an undo took one back
    audio() {this.load()},


    // ...and kept, so the next session opens the way this one was left.  A
    // write per change and not a save button: these are three short strings.
    tool(v) {localStorage.setItem('waveTool', v)},
    snapOn(v) {localStorage.setItem('waveSnap', v ? '1' : '0')},
    snapEdge(v) {localStorage.setItem('waveSnapEdge', v ? '1' : '0')},
    snapCue(v) {localStorage.setItem('waveSnapCue', v ? '1' : '0')},
    snapDiv(v) {localStorage.setItem('waveSnapDiv', v)},


    // The committed document changed -- an edit landed, an undo took one back,
    // or the file under it was replaced.  The feed is what the transport plays,
    // so it is handed the new one, which it reads from the next block on (see
    // DocFeed).  A DRAG does not come through here: `sampleDoc` is the prop's
    // document and a gesture is folded in over it (see liveDoc).
    // ...and the markers with it: a document's play region is its own, so an
    // edit or an undo moves them.  ONE watcher, because a second entry under
    // the same key in this object would quietly replace this one.
    docStamp: {immediate: true, handler() {
      const was = this.held()

      // The prop MOVED, so whatever was being held until it did has had its
      // say.  Retiring by comparing keys was not enough: an undo takes the
      // document back to exactly the key the commit was made AGAINST, so the
      // hold read as still pending and went on showing the edit that had just
      // been undone -- which is undo drawing nothing (Joseph, 2026-09-22).
      this.pend = null
      this.sendDoc()
      this.showLoop()
      this.settlePick()
      if (was) this.resume(was)
    }},


    // ...and the same for the region, which is the host's and can move without
    // this editor touching it: an UNDO is the ordinary way, and it landed on the
    // clip while the markers stayed where they were put -- which reads as undo
    // not working at all (Joseph, 2026-09-21).
    //
    // Seeding it on load alone was the bug.  No round trip: what comes back is
    // what was just sent, and `showLoop` only assigns.
    loopRange: {deep: true, handler() {this.showLoop()}},


    // Where a loop goes round is the one thing that can change under a source
    // that is already playing: the points are moved and the next lap uses them,
    // so dragging a selection while looping neither stutters nor keeps looping
    // what it used to be.
    region: {deep: true, handler() {this.sendValues()}},


    // A gesture in flight, heard as it is made.  One watcher over both, since
    // what they have in common is the whole point: the document `liveDoc`
    // builds is what a drag sounds like (see audition).
    pending: {deep: true, handler() {this.audition()}},
    moving:  {deep: true, handler() {this.audition()}},
  },


  created() {
    this.winOf    = null    // the channels `fileWin` was built over
    this.winNow   = null    // ...and the window over them
    this.deriving = false   // a live render is running
    this.auditAt  = 0       // ...and the audition waiting to run (see audition)
    this.turn     = 0       // which run of the transport is the current one
    this.ringOn   = false   // the worklet is reading the feed's ring
  },


  async mounted() {
    await this.load()
  },


  beforeUnmount() {
    this.stopAudition()
    this.stop()
    if (this.pageFeed) closeSample(this.pageFeed)
    this.feed?.postMessage({close: true})
    this.feed?.terminate()
    this.ctx?.close()
  },


  methods: {
    // Which formats this clip can go out in is the browser's question now, and
    // it asks it of the kind on show (see engine/mediaFormats.js).  A save
    // starts on the whole clip: one that wrote whatever happened to be selected
    // would be a trap.
    //
    // A PROMISE, because leaving asks whether the work was kept and the browser
    // is a mounted component rather than something to await.  It resolves with
    // the uri saved to, or null if the dialog was dismissed.
    openSave(part = 'all', name = null) {
      this.savePart = part
      this.saveName = name
      this.browsing = 'save'

      return new Promise(resolve => {this.saveDone = resolve})
    },


    // A stretch of a clip too long to edit in regions, written out as a file of
    // its own for the full editor to open -- as much of it as that editor will
    // hold (Joseph, 2026-10-12).  The host opens it (see MediaPanel).
    async editPart() {
      const s = this.shownSel
      if (!s) return
      if (EDIT_SECONDS * this.rate < s.end - s.start)
        return this.$root.alert({title: 'Too long to edit',
          message: `The full editor holds ${EDIT_SECONDS / 60} minutes at ` +
            `most.  Select ${clock((s.end - s.start) / this.rate, false)} ` +
            `down to that or less.`})

      const uri = await this.openSave('sel', `${this.name} part`)
      if (uri) this.$emit('edit-part', uri)
    },


    // A document rendered to audio: what Save is for a plain clip, since Save
    // on a document writes the document (see engine/mediaFormats.saveFormats)
    openBounce() {
      this.bouncing = true
      return this.openSave()
    },


    settleSave(uri) {
      this.bouncing = false
      this.saveDone?.(uri)
      this.saveDone = null

      return uri
    },


    closeSave() {
      this.browsing = null
      this.settleSave(null)
    },


    async load() {
      // Handed over already decoded, by a host that owns it.  There is no clip
      // to read behind it -- a Sampler's buffer is not a file (see SampleFace)
      // -- so this is the whole of the load.
      if (this.audio?.chans) {
        // Raw: it is the host's reactive state, and a proxy over the window
        // is one the feed cannot be posted (see openFeed)
        const {chans, rate, win} = toRaw(this.audio)

        // A document's samples come over as they are, with the window they are
        // views of: the regions read from it and nothing here writes to it, so
        // it is the one copy there is (see sampleBag.sampleBuf).  Without one,
        // the buffer is edited in place and has to be ours.
        if (!win || !this.bag) return this.take(chans.map(copyOf), rate)

        this.winOf  = chans
        this.winNow = new SampleWindow(win)

        return this.take(chans, rate)
      }

      this.busy = 'Reading'

      try {
        const blob = await blobOf(this.file.uri)

        // Asked of the file rather than of the library: a recording knows how
        // long it is and a sample file does not say, and the difference
        // between those two matters here more than anywhere else
        if (EDIT_SECONDS < await this.seconds(this.file.uri))
          return this.openPaged()

        this.busy = 'Decoding'

        const ctx = this.ctx ??= new AudioContext()
        const raw = await blob.arrayBuffer()
        const buf = await ctx.decodeAudioData(raw)
        const chs = []

        // Copied out: the document edits these in place, and the decoded
        // buffer's own arrays are what playback is built from.  Onto shared
        // memory, so this is the last copy the clip makes -- the worklet reads
        // these very arrays (see sendClip).
        for (let ch = 0; ch < buf.numberOfChannels; ch++)
          chs.push(copyOf(buf.getChannelData(ch)))

        this.take(chs, buf.sampleRate)
        this.busy = ''

      } catch (e) {
        this.busy   = `Could not decode this clip: ${e.message}`
        this.failed = true
      }
    },


    // How long the clip really is, read off the container rather than taken
    // from what the library recorded (see SampleCache.clipSeconds, which the
    // Sampler decides the same question with).  A container nothing here can
    // read answers zero, and falls back to what was recorded.
    async seconds(uri) {
      return await clipSeconds(uri) || this.file?.sec || 0
    },


    // The clip stays on disk.  Building the cache is the long part -- twelve
    // hours to decode and gigabytes to write -- so it is only done once and
    // the next open of the same clip finds it already there.
    async openPaged() {
      const uri = this.file.uri

      try {
        const {store} = await cacheOf(uri)

        this.busy = store ? 'Opening' : 'Preparing'

        // The same open a component's plot does, so the cache and the source
        // are built one way (see ui/kinds/sample/clipSource.js)
        const {key, store: held, doc, source} = await openPagedClip(uri,
          {params: this.values, onProgress: p => this.caching = p,
            onReady: () => this.$refs.view?.draw()})

        this.caching = 0
        this.paged   = markRaw({key, store: held})
        if (this.toolsOff.has(this.tool)) this.tool = 'pointer'
        this.doc     = markRaw(doc)
        this.source  = markRaw(source)

        this.sel  = {start: 0, end: this.doc.length}
        this.busy = ''
        this.refresh()

      } catch (e) {
        this.caching = 0
        this.busy    = `Could not open this clip: ${e.message}`
        this.failed  = true
      }
    },


    // The worker that keeps the ring full, and the ring itself.  Made once and
    // left running: it costs nothing when the transport is not consuming, and
    // that is what makes play from where it stopped start immediately.
    feeder() {
      if (this.feed) return this.feed

      this.ring = RingBuffer.allocate(RING, Float32Array)
      this.feed = new Worker(feederURL, {type: 'module'})
      this.feed.onmessage = e => {
        if (e.data.error) this.$emit('msg', `Cannot play: ${e.data.error}`)
      }

      this.openFeed()

      return this.feed
    },


    // What the feed reads: the cache a paged clip is in, or a document over the
    // file's window -- which is the same memory the editor holds, so opening one
    // copies nothing (see sampleBag.sampleBuf).  Again whenever that window is
    // replaced, which is a new file under the same document.
    //
    // A document over a paged clip is read through a window over its pages,
    // kept filled as the reads miss -- the one a Sampler plays a long sample
    // through (see samplePages.openPaged) -- so its regions are heard exactly
    // as a short one's are.
    async openFeed() {
      if (!this.feed) return

      const doc = this.sampleDoc
      if (this.paged && !doc)
        return this.feed.postMessage({open: {key: this.paged.key,
          ring: this.ring, pieces: this.doc.plain}})

      if (this.paged) {
        this.pageFeed ??= `editor-${++feeds}`
        this.pageWin  ??= markRaw(await pagedWindow(this.file.uri,
          this.pageFeed))
      }

      const win = this.paged ? this.pageWin : this.fileWin()?.desc
      if (!doc || !win) return

      this.feed.postMessage({open: {win, rate: this.rate, ring: this.ring,
        doc: plain(doc), frozen: this.frozenOf(doc)}})
    },


    // ...and a document to read from the next block on: no seek, so what is
    // sounding goes on and the edit is heard as soon as what is queued is
    // through (see DocFeed)
    sendDoc(doc = this.sampleDoc) {
      if (!this.feed || !doc || this.paged && !this.pageWin) return

      // Plain: the document is read off the host's reactive bag, and a Proxy
      // cannot be cloned (see engine/guardProxy.js).  A page of numbers.
      this.feed.postMessage({doc: plain(doc), frozen: this.frozenOf(doc)})
    },


    // The regions a document wants rendered for a vocoder, which the feed and
    // a measurement both read (see engine/freeze.js)
    frozenOf(doc) {
      return this.paged ? null : freezeDoc(doc, this.doc.chans, this.rate)
    },


    // A document over these samples, keeping where the view and the markers
    // were, and keeping the transport running over what has replaced them.
    //
    // This is the way a host-owned buffer comes back in: an edit made on a
    // Sampler is committed to the component, derived again, and handed back
    // here.  Reloading must not throw away the zoom it was made at, drop the
    // selection that was being worked on, or leave a loop going round on audio
    // that no longer exists.
    take(chans, rate) {
      const view = this.view
      const sel  = this.sel
      const was  = this.held()

      this.doc = markRaw(new SampleBuffer(chans, rate, paramsOf(this.values)))
      this.sel = sel
      this.refresh()

      // The transport plays the document over THESE samples -- so new audio is
      // a new feed.  It followed the document's own stamp alone, which says
      // nothing about the file: replace the audio with another take of the same
      // length and the editor went on playing the one it had (Joseph,
      // 2026-09-23).
      //
      // A new feed starts from nothing, so one opened under a running transport
      // is put where the playhead is.  Here and not in openFeed: the first play
      // opens one too, and a seek there took a second turn under the play's own
      // -- every position it reported was then from a stale run, and dropped.
      if (this.sampleDoc && this.feed) {
        this.openFeed()
        if (this.playing) this.sendFeed()
      }
      this.view = view
        ? clampView(view.start, view.end, this.source,
          Math.max(this.room, view.end))
        : this.wholeView()
      this.showLoop()
      this.resume(was)
    },


    // The host's play region as this editor's selection, once there is a length
    // to measure it against.  Only where there is one to show: a host without a
    // region of its own leaves the selection alone, and so does one whose region
    // is the whole clip -- marking that out would read as a selection somebody
    // made (see the `loopRange` prop).
    //
    // `only` goes on with it, so this editor's own transport plays what the clip
    // plays.  That is the whole of what `only` does.
    showLoop() {
      // With a document the play region is the DOCUMENT's, and it is not
      // clamped to anything: it may reach past the last region, which is how a
      // clip comes to hold silence at its end, and past the file, which is how
      // a region gets somewhere to be dragged to.  Clamping it to the clip's
      // content was what kept snapping it back short (Joseph, 2026-09-22).
      if (this.sampleDoc) {
        const p = playOf(this.sampleDoc)

        return this.loop = {start: Math.round(p.from * this.rate),
          end: Math.round(p.from * this.rate + p.bars * this.bar)}
      }

      const p = this.loopRange
      if (!p || !this.length) return this.loop = null

      const from = Math.max(0, Math.min(this.length, p.from ?? 0))
      const to   = Math.max(from, Math.min(this.length, p.to ?? this.length))

      this.loop = {start: Math.round(from), end: Math.round(to)}
    },


    // ...and back, whenever a marker SETTLES -- a drag's every frame would be
    // an undo entry apiece.
    //
    // The play region is its OWN pair of markers.  It was the selection, so
    // every stretch you marked out to normalize moved what the clip plays, and
    // the two things a wave editor is for were one control (Joseph,
    // 2026-09-21).  The selection is what an edit acts on and is thrown away
    // after; this is what the host holds.
    tellLoop() {
      if (!this.loop) return

      // A document keeps its own, so this is an edit on the document like any
      // other -- one entry, one undo (see engine/sampleDoc.playOf)
      if (this.sampleDoc)
        return this.emitDoc(sampOf({...this.sampleDoc,
          play: {from: this.loop.start / this.rate,
            bars: (this.loop.end - this.loop.start) / this.bar}},
        {spb: this.spb}), 'play region')

      if (!this.report) return

      this.$emit('loop-range', {from: this.loop.start, to: this.loop.end})
    },


    // A marker moved, live.  Snapped here for the same reason the selection is:
    // what a step is worth is the tempo's business (see onSel).
    onLoop(r, meta) {this.loop = this.snapRange(r, meta)},

    onLoopDone() {this.tellLoop()},


    onSel(s, meta) {this.sel = this.snapRange(s, meta)},


    // A range as the view hands it over, on the grid.  Snapped HERE and not in
    // the view: what a step is worth is the tempo's business and the view counts
    // in samples (see gridAt).
    //
    // `meta.free` is Alt held: not this time.  Every editor in the app reads it
    // the same way, and a grid you cannot step off is a grid in the way.
    //
    // `meta.hold` NAMES the edge the gesture pivots on, and that edge is left
    // exactly where it stands: only what is being dragged snaps.  Snapping both
    // pulled a marker deliberately placed off the grid onto it the moment the
    // other one was touched (Joseph, 2026-09-22).  It is a name and not a value
    // because the two are equal the instant a drag collapses the range.
    //
    // It may collapse to nothing, and the two ends may cross.  Both were
    // forbidden -- the moving marker was held a whole grid step clear of the
    // pinned one -- so bringing the two together made the range JUMP a step
    // wide instead of closing (Joseph, 2026-09-22).  Nothing needs the floor
    // any more: a range of nothing is simply no range, and the range tool
    // draws a new one from anywhere.
    snapRange(s, meta) {
      if (!s) return s

      const a = meta?.hold == 'start' ? s.start : this.snapPoint(s.start, meta)
      const b = meta?.hold == 'end'   ? s.end   : this.snapPoint(s.end, meta)

      return {start: Math.min(a, b), end: Math.max(a, b)}
    },


    // ...one end of it, which is also what a loop edge dragged in the ruler
    // lands on (see SampleView.snapTo)
    snapPoint(n, meta) {
      if (meta?.free || !(this.snapOn || this.snapEdge || this.cueSnap))
        return n

      return Math.max(0, Math.min(this.room, this.snapOne(n, meta)))
    },


    // A DELTA, snapped.  Zero is the edge here: it is where a region reads from
    // when nothing has been shifted, and it is the one place a phase drag has
    // to be able to land exactly (Joseph, 2026-09-22).
    snapBy(n, meta) {
      if (meta?.free) return n

      if (this.snapEdge && Math.abs(n) < this.magnet()) return 0

      const step = this.snapStep

      return this.snapOn && 0 < step ? Math.round(n / step) * step : n
    },


    // The peak pyramid is rebuilt from the document as it now stands.  Raw:
    // proxying megabytes of typed arrays behind plain ones would put a reactive
    // get in the middle of every column the view draws.
    refresh() {
      const doc = this.doc

      // `doc` is the base with its destructive edits in it; the values are put
      // on top here, every time, from that same base.  That is what makes them
      // moveable rather than cumulative.
      //
      // With a document they are the PICKED REGION's, and the base is the file
      // as it is: what a region is set to is applied where it is read and where
      // it is drawn, not baked into a buffer (see engine/SampleSource.js).
      this.params = this.sampleDoc ? fxOf(this.region_?.fx) : paramsOf(doc.params)

      // A paged document holds no samples, so there is nothing to render and
      // nothing to rebuild: what changed is the list, and the view reads that
      // through the source it already has (see PagedSource)
      //
      // With a DOCUMENT what is held is the file as it is: every value belongs
      // to one region and is applied where that region is read and drawn, so
      // rendering the picked region's stretch over the whole file would be the
      // wrong sound and the wrong picture (see engine/SampleSource.js).
      if (!this.paged)
        this.hold(this.sampleDoc ? doc.chans
          : renderParams(doc.chans, doc.rate, this.params), this.params)

      this.stat = {length: this.paged ? doc.length : this.out[0].length,
        dirty: doc.dirty, canUndo: doc.canUndo, canRedo: doc.canRedo,
        undoDesc: doc.undoDesc ?? '', redoDesc: doc.redoDesc ?? ''}

      // An edit that shortened the clip can leave the view off the end.  Held
      // against the ROOM there is and not against the document's own length:
      // shrinking the play region from the right used to drag the window back
      // with it, so letting go of a marker re-zoomed the picture you were
      // working in (Joseph, 2026-09-22).
      //
      // ...and a view that has never been set takes the whole document ONCE,
      // here, rather than being left to mean "whatever it is now" for ever
      // (Joseph, 2026-09-23).
      this.view = this.view
        ? clampView(this.view.start, this.view.end, this.source,
          Math.max(this.room, this.view.end))
        : this.wholeView()

      // A range is what the RANGE TOOL marks out, and until one is marked out
      // there is none.  This used to put one around the whole clip whenever it
      // found none, which is why "delete the range" with nothing dragged
      // deleted everything (Joseph, 2026-09-22).  Without a document there is
      // no range tool and the old rule stands: the two markers are the only way
      // in, so they have to be somewhere.
      const start = Math.min(this.sel?.start ?? 0, this.length)
      const end   = Math.min(this.sel?.end ?? this.length, this.length)

      this.sel = end <= start
        ? (this.sampleDoc ? null : {start: 0, end: this.length})
        : {start, end}
      this.pos = Math.min(this.pos, this.length)

      if (this.paged) this.$refs.view?.draw()
    },


    // The file as a window: what a region is READ from and measured against,
    // and what the feed plays a document out of.  Held against the channels it
    // was built over, since building one copies them -- which a host that hands
    // its own over saves (see load).  Shared, so the feed reads it as it is.
    // What a region's level is measured against: the file's window, or a
    // paged clip's envelope, which is what its normalize reads anyway (see
    // PagedDoc.level, SampleSource.level)
    levelWin() {
      if (!this.paged) return this.fileWin()

      const level = this.doc.level(this.source?.levels)
      return {chans: 1,
        peak: (ch, from, n) => pieceEdit.peakOf(this.doc, from, n, level)}
    },


    fileWin() {
      const chans = this.doc?.chans
      if (!chans?.length || this.paged) return null

      if (this.winOf !== chans) {
        this.winOf  = chans
        this.winNow = new SampleWindow(SampleWindow.of(chans, SHARED))
      }

      return this.winNow
    },


    // The DOCUMENT as the DSP plays it, from its own zero and over the file's
    // window.  It used to be rendered whole into a mix on every change, for the
    // worklet; now the feed reads it as it plays (see DocFeed), and a
    // measurement or a save reads what it covers and no more.
    docSource(doc = this.sampleDoc) {
      const win = this.fileWin()
      if (!doc || !win) return null

      return new SampleSource({...doc, play: {from: 0, bars: 1}}, win,
        this.rate, this.frozenOf(doc))
    },


    // ...and `len` frames of it from `from`, in the file's own channels
    rendered(from, len, src = this.docSource()) {
      const out = Array.from({length: _CHS_}, () => new Float32Array(len))
      src?.read(out, len, from)

      return out.slice(0, this.doc.channels)
    },


    // ...and all of a stretch out a slice at a time, so a save never holds it
    async *docStream(from, to, size = 1 << 15) {
      const src = this.docSource()

      for (let at = from; at < to; at += size) {
        const len = Math.min(size, to - at)
        yield {chans: this.rendered(at, len, src), from: 0, len}
      }
    },


    // Samples to draw and to play, and the values they already carry
    hold(out, was) {
      this.out    = out
      this.shown  = paramsOf(was)
      this.source = markRaw(new ChannelSource(out, this.doc.rate))
    },


    // --- Editing -------------------------------------------------------------
    // One entry on the stack, whatever it took.  A null op is one that had
    // nothing to do -- normalizing silence, say -- and is not an edit.
    apply(ops, desc) {
      const list = (Array.isArray(ops) ? ops : [ops]).filter(Boolean)
      if (!list.length) return this.$emit('msg', `Nothing to ${desc}`)

      const was = this.held()

      this.doc.do(list, desc)
      this.note = ''
      this.refresh()
      this.resume(was)
    },


    // The transport as it stands, so an edit can put it back.  A source node is
    // playing a buffer that no longer exists the moment the edit lands -- and a
    // looping one would go round on the old audio for as long as you left it,
    // which is an editor that does not answer.
    // The clip changed under a transport that may still be running.  There is
    // no buffer to swap and no join to hide: the worklet is handed the new
    // samples and told where to pick up, and it primes its overlap-add on the
    // audio it is about to play (see SamplePlayer.seek).
    held() {
      return this.playing ? {pos: this.pos, len: this.length} : null
    },


    // The edited list, and where the transport should pick up in it.  The run
    // goes with it: what is already in the ring is audio from a clip that no
    // longer reads that way, and the worklet drops it as it comes past.
    //
    // A document's feed is told where to be and nothing else: its document is
    // the one `sendDoc` gave it.
    sendFeed(at = this.pos) {
      if (!this.feed) return

      const turn = ++this.turn
      const {start, end} = this.region

      this.feed.postMessage({...this.paged ? {pieces: this.doc.plain} : {},
        seek: Math.round(at), run: turn, region: [start, end],
        loop: this.repeat})
      this.wave?.port.postMessage({run: turn, turn})
    },


    // A stretch moves where every position is, so the playhead is carried by
    // the same ratio the clip's length moved -- landing on the same part of the
    // sound rather than the same sample number.
    resume(was) {
      if (this.paged) {
        this.pos = clamp(was?.pos ?? this.pos, 0, this.length)
        this.sendFeed()

        return
      }

      // A document's edit is already on its way to the feed, and the position
      // goes on under it (see sendDoc, openFeed)
      if (this.sampleDoc) return

      if (!was || !this.wave) return

      const scale = was.len ? this.length / was.len : 1
      const at    = clamp(was.pos * scale, 0, this.length)
      const to    = this.sampleDoc ? 1 : 1 / (this.params.stretch || 1)

      this.pos = at
      this.sendClip(this.wave, Math.round(at * to))
      this.wave.port.postMessage({values: this.liveValues(), playing: true})
    },


    // What Ctrl-Z means here, which is what the buttons mean too (see
    // ui/editorKeys.js)
    hostUndo() {this.editHost ? this.editHost.hostUndo() : this.undo()},
    hostRedo() {this.editHost ? this.editHost.hostRedo() : this.redo()},


    undo() {
      const was = this.held()

      if (!this.doc?.undo()) return this.resume(was)

      this.note = ''
      this.refresh()
      this.resume(was)
    },


    redo() {
      const was = this.held()

      if (!this.doc?.redo()) return this.resume(was)

      this.note = ''
      this.refresh()
      this.resume(was)
    },


    // Every action names what it DID -- `fade, 4800 long, at 100` -- and not
    // the samples it produced, which is what the undo entry says.  Only a file
    // edited here on its own comes this way: with a document every action is
    // a change to its regions (see reverse, del).
    run(desc) {
      // Only the stretch changes the length, so undoing it is all it takes to
      // get from what is on screen back to where the base keeps its samples
      const to  = 1 / (this.params.stretch || 1)
      const {start, end} = this.range
      const full = {at: Math.round(start * to),
        len: Math.round((end - start) * to), ...desc}

      // Same descriptions, two documents: one rewrites samples, the other
      // rewrites the list of extents over them (see pieceEdit.js)
      this.apply(this.paged
        ? pieceEdit.compile(this.doc, full, {level: this.doc.level(
          this.source?.levels)})
        : edit.compile(this.doc, full), full.op)
    },


    silence()   {this.run({op: 'silence'})},

    // Three of the six are what a REGION is set to once a sample is a document:
    // they are a sign, an order and a level, so nothing is rewritten and each
    // is its own undo step (see engine/sampleDoc.FX).  Toggles, because a region
    // is either reversed or it is not.
    reverse() {
      if (!this.sampleDoc) return this.run({op: 'reverse'})
      if (!this.onRegions_().length)
        return this.eachRegion({reverse: !this.allHave(fx => fx.reverse)},
          'reverse')

      this.setParams({...this.params, reverse: !this.params.reverse}, 'reverse')
    },

    invert() {
      if (!this.sampleDoc) return this.run({op: 'invert'})
      if (!this.onRegions_().length)
        return this.eachRegion({invert: !this.allHave(fx => fx.invert)},
          'invert')

      this.setParams({...this.params, invert: !this.params.invert}, 'invert')
    },

    normalize() {
      if (!this.sampleDoc) return this.run({op: 'normalize'})
      if (!this.onRegions_().length)
        return this.eachRegion({norm: this.allHave(fx => fx.norm != null)
          ? null : NORM}, 'normalize')

      this.setParams({...this.params,
        norm: this.params.norm == null ? NORM : null}, 'normalize')
    },


    // With no region selected an effect goes on every one of them -- the whole
    // sample, which is what a button with nothing selected means (Joseph,
    // 2026-10-12).  The one value is changed on each and the rest of what each
    // is set to kept, where setRegion hands the selection one set of values.
    eachRegion(change, desc) {
      const doc = this.sampleDoc
      if (!doc?.regions?.length) return

      this.emitDoc({...doc, regions: doc.regions.map(r =>
        ({...r, fx: trimFx({...fxOf(r.fx), ...change})}))}, desc)
    },


    // ...and whether all of them have it, which is what a toggle over all of
    // them turns off
    allHave(test) {
      const rs = this.sampleDoc?.regions ?? []
      return !!rs.length && rs.every(r => test(fxOf(r.fx)))
    },


    // ...and these two are the REGION LIST: erasing a stretch of a document
    // takes it out of the list and leaves the hole, which plays as the silence
    // it is.  What was behind it in the file is untouched, so dragging the
    // edge back out brings it back (see sampleDoc.eraseIn).
    // Delete acts on what is SELECTED, and a range nobody marked out is not a
    // selection: there is always one and it covers everything until it is
    // dragged (see refresh), so erasing "the range" with none of it marked out
    // took the whole sample -- one press, every region gone (Joseph,
    // 2026-09-22).
    //
    // So: a range that was actually marked out is erased, and otherwise the
    // picked REGIONS are, which is what the Del key means everywhere else.
    // Del means one of two things, and which it means is the TOOL in hand: with
    // the range tool it takes what the range covers, and in every other mode it
    // takes the selected regions.  There is no third reading and no fallback --
    // a delete that acts on something nobody chose is how one press came to
    // empty the whole document (Joseph, 2026-09-22).
    del() {
      if (!this.sampleDoc) {
        // ...and only what is on show: all of it is not something to delete
        if (!this.shownSel)
          return this.$emit('msg', 'Select what to delete first')
        this.run({op: 'delete'})

        return this.sel = null
      }

      if (this.ranging) return this.rangeDel()

      this.dropRegion()
    },


    trim() {
      if (this.sampleDoc) return this.rangeTrim()
      if (!this.shownSel) return this.$emit('msg', 'Select what to keep first')

      this.run({op: 'trim'})
      this.sel  = null
      this.view = null
    },


    // The CUT tool: split wherever it is clicked.  Its own tool and not a
    // button, because where the cut goes is the whole of what you are saying --
    // and it follows the snap like every other gesture, with Alt to say not
    // this time (Joseph, 2026-09-22).
    onCut(at, meta) {
      if (!this.sampleDoc) return

      const x   = this.snapOne(at, meta) / this.rate
      const out = splitAt(this.sampleDoc, x)

      if (out.regions.length == this.sampleDoc.regions.length)
        return this.$emit('msg', 'Nothing to cut there')

      this.emitDoc(out, 'cut')
    },


    // Where the pointer is, which the readout says and the view draws a line
    // at.  Raw: the snap is put on where it is READ (see pointAt), so the line
    // and the number cannot disagree with where a click would land.
    onHover(at) {this.hoverAt = at},


    // The picked regions, gone -- and the selection with them.  Nothing is
    // selected afterwards: what a delete leaves behind is a gap, and putting
    // the selection on whatever was next to it is how a second press came to
    // delete something nobody had chosen (Joseph, 2026-09-22).
    dropRegion() {
      const doc = this.sampleDoc
      const on  = this.onRegions_()
      if (!doc?.regions?.length || !on.length) return

      this.emitDoc(dropIn(doc, on), 'delete region')
      this.clearPick()
    },


    clearPick() {
      this.picked = 0
      this.picks  = []
    },


    // The selection against the document as it now stands: ids that no longer
    // answer to anything are dropped.
    //
    // A document of ONE region selects it, which is what every sample is until
    // it is chopped: there is nothing else a tool could be aimed at, and a gain
    // drag that silently did nothing because nothing was picked would be worse
    // than the rule.  Two or more and nothing is selected until one is clicked
    // -- a default pick is how Delete came to take a region nobody chose.
    settlePick() {
      const rs = this.sampleDoc?.regions ?? []
      const on = this.onRegions_()

      if (!on.length && rs.length == 1) return this.select_([rs[0].id])
      if (on.length != this.picks.length) this.select_(on)
    },


    // --- the range ------------------------------------------------------------
    // Everything the Select Range tool's own toolbar does.  Each one is a
    // function over a stretch of the document and nothing more: what they have
    // in common -- cutting at the range's edges so that what is acted on is
    // what was marked out -- is said once, in engine/sampleDoc.js.
    //
    // Every one of them needs a range that was actually dragged.  `marked` is
    // null until one is, and the buttons are dead until then.
    rangeDel() {
      const m = this.marked
      if (m) this.emitDoc(eraseIn(this.sampleDoc, m.from, m.to),
        'delete range')
    },


    rangeCollapse() {
      const m = this.marked
      if (!m) return

      this.emitDoc(collapseIn(this.sampleDoc, m.from, m.to),
        'collapse range')
      this.sel = {start: this.sel.start, end: this.sel.start}
    },


    rangeTrim() {
      const m = this.marked
      if (m) this.emitDoc(keepIn(this.sampleDoc, m.from, m.to),
        'trim to range')
    },


    // Copy and Cut take what Delete would have taken.  The clipboard is a list
    // of regions with `at` measured from the range's start, which is the same
    // shape a copy of whole regions leaves -- so there is one clipboard and one
    // paste (see copyRegions).
    rangeCopy(cut = false) {
      const m = this.marked
      if (!m) return

      this.copied = copyIn(this.sampleDoc, m.from, m.to)
      if (cut) this.emitDoc(eraseIn(this.sampleDoc, m.from, m.to),
        'cut range')
    },


    rangeRepeat() {
      const m = this.marked
      if (m) this.emitDoc(repeatIn(this.sampleDoc, m.from, m.to),
        'repeat range')
    },


    // Reverse, Flip phase and Normalize over a range: the regions it covers are
    // cut at its edges first, so what is treated is what was marked out
    rangeFx(key) {
      const m = this.marked
      if (!m) return

      const out = fxIn(this.sampleDoc, m.from, m.to, p => key == 'norm'
        ? {...p, norm: p.norm == null ? NORM : null} : {...p, [key]: !p[key]},
      )

      this.emitDoc(out, key == 'norm' ? 'normalize' : key)
    },


    // ...and repeated, each straight after itself, which is what a chopped-up
    // loop is built out of
    repeatRegion() {
      let doc  = this.sampleDoc
      const on = this.onRegions_()
      if (!doc || !on.length) return

      for (const id of on) {
        const r = byId(doc, id)

        if (r) doc = copyAt(doc, id, endOf(r))
      }

      const out = this.emitDoc(doc, 'repeat region')

      this.select_(this.newIds(out, this.sampleDoc))
    },


    // A whole document out to the host, as the list it keeps -- and HELD here
    // until it comes back.
    //
    // A commit is a round trip: the host writes the list, the command goes
    // through the graph and the prop returns some frames later.  Between the
    // two the only document this editor can see is the one it just replaced,
    // so a region dropped in its new place jumped back to the old one and then
    // forward again when the echo landed.  Anything that snaps back after a
    // gesture is the ECHO and not the gesture (Joseph, 2026-09-22; the same
    // thing four other views have needed -- see ui/lanes/LaneStack.pendNow).
    //
    // Retired by the prop MOVING, not by a timer and not by comparing it to
    // what was sent: whatever comes back, it is no longer the document this was
    // committed against, and the held copy has had its say.
    //
    // Hands the normalized document BACK, because that is where the ids of
    // anything it created are: a copy, a paste and a repeat all have to put the
    // selection on what they made (see newIds).
    //
    // A commit that CHANGES NOTHING is not a commit.  A gesture ends in one of
    // these whenever the pointer travelled, and a drag that snaps back to the
    // edge it started on -- or one that is let go where it was picked up --
    // travelled without moving anything.  Those went on the stack as entries
    // that undid nothing, so Ctrl-Z took three or four presses to reach the
    // last thing you actually did (Joseph, 2026-09-22).
    emitDoc(doc, desc) {
      const out = sampOf(doc, {spb: this.spb})
      const was = this.sampleDoc

      if (docKey(out) == docKey(was)) return was

      this.pend = {doc: out}
      this.$emit('doc', out, desc)

      return out
    },


    // ...which is what `liveDoc` reads until it retires, which the `docStamp`
    // watcher does the moment the prop moves at all
    pendDoc() {return this.pend?.doc ?? null},


    // --- auditioning a drag ----------------------------------------------------
    // What a drag SOUNDS like before it is committed.
    //
    // Two transports can be running and they hear it by different routes.  This
    // editor's own is a worklet holding one RENDERED buffer -- a document is not
    // something a worklet can be handed -- so the buffer is built again and
    // given to it.  The project's transport reads the document itself, so the
    // document is sent as a preview edit: no undo entry, and the real one
    // replaces it on the drop (see ui/editHost.hostPreview).
    //
    // Rate limited, though what it costs now is a message: the feed reads the
    // document as it plays rather than rendering it (see DocFeed).
    audition() {
      if (!this.sampleDoc || this.paged || this.auditAt) return
      if (!this.playing && !this.$root.playing) return

      this.auditAt = setTimeout(() => {
        this.auditAt = 0

        const doc = this.liveDoc
        if (!doc) return

        this.$emit('live', doc)
        if (this.playing) this.sendDoc(doc)
      }, 60)
    },


    // ...and dropped, so a commit is not followed by a stale preview
    stopAudition() {
      clearTimeout(this.auditAt)
      this.auditAt = 0
    },


    // The vocoder is not fast and it does not yield, so the message goes up and
    // the frame is given away before the thread is taken
    async heavy(what, run) {
      this.busy = what
      await new Promise(resolve => requestAnimationFrame(resolve))

      try {run()}
      catch (e) {this.$emit('msg', `${what} failed: ${e.message}`)}
      finally {this.busy = ''}
    },


    // --- Tools ---------------------------------------------------------------
    // A tool is a drag over the wave rather than a number typed into a dialog:
    // arming one takes the pointer off marking ranges out and puts it on that
    // tool's own parameter, shown as it moves and kept when the drag ends.
    //
    // Picking the armed one again drops back to marking ranges out, which is
    // where the pointer belongs when nothing else has claimed it.
    armTool(name) {
      this.tool     = this.tool == name ? 'pointer' : name
      this.pending  = null
      this.dragFrom = null
      this.note     = ''
    },


    // 1-5 pick a tool wherever this editor has the keyboard, exactly as they do
    // on the roll and in the stack -- then everything else it answers (see
    // ui/editorKeys.onKeys, which this wraps rather than replaces).
    onWaveKeys(e) {
      const i = +e.key - 1

      if (0 <= i && i < SAMPLE_MODES.length && !ctrlKey(e) && !typing(e.target)) {
        e.preventDefault()
        if (this.toolsOff?.has(SAMPLE_MODES[i].id)) return
        this.tool = SAMPLE_MODES[i].id
        this.pending = this.dragFrom = null
        this.note = ''
        return
      }

      // Delete, on what is selected -- the regions, or a range marked out (see
      // del).  Backspace too: they are the same key to everyone who has just
      // selected something.
      if (this.sampleDoc && !typing(e.target) &&
          (e.key == 'Delete' || e.key == 'Backspace')) {
        e.preventDefault()
        e.stopPropagation()

        return this.del()
      }

      // Cut, copy and paste act on REGIONS while a document is open, which is
      // the only thing in here they could mean: the samples are not this
      // editor's to move any more (see copyRegions).
      if (this.sampleDoc && ctrlKey(e) && !typing(e.target)) {
        const k = e.key.toLowerCase()

        // ...and Ctrl-A takes the lot, which is what the tool in hand says it
        // means: the whole clip as a RANGE where one is being marked out, every
        // region otherwise
        if (k == 'a') {
          e.preventDefault()
          e.stopPropagation()

          return this.selectAll()
        }

        if (k == 'x' || k == 'c' || k == 'v') {
          e.preventDefault()
          e.stopPropagation()

          if (k == 'v') return this.pasteRegions()

          // ...and what a copy TAKES is the tool in hand, as Del is: the range
          // where one is being marked out, the selected regions otherwise
          return this.ranging ? this.rangeCopy(k == 'x')
            : this.copyRegions(k == 'x')
        }
      }

      this.onKeys(e)
    },


    // From where the drag STARTED, never from where the value is now: that is
    // the difference between moving a value and stacking one on top of it.
    onToolMove({dx, dy}) {
      const spec = TOOLS[this.tool]
      if (!spec) return

      const was = this.dragFrom ??= paramsOf(this.params)
      const by  = (spec.axis == 'x' ? dx : dy) / spec.per
      const p   = paramsOf(was)

      switch (this.tool) {
      case 'gain':  p.gain  = clamp(was.gain + by, -60, 24); break
      case 'pitch': p.pitch = clamp(was.pitch + by, -24, 24); break

      // Log scaled, so an octave of length is the same push either way
      case 'stretch':
        p.stretch = clamp(was.stretch * Math.pow(2, by),
          STRETCH.min, STRETCH.max)
        break
      }

      this.pending = p
      this.note    = this.toolNote
      this.liveGain()        // gain and fade are heard here...
      this.sendValues()      // ...a stretch or a shift on the next frame
    },


    // Gain and a fade are heard through the gain node and need nothing here.
    // A stretch or a shift is the vocoder's work -- 25ms on half a second,
    // 400ms on ten -- so it runs when the drag settles rather than per pixel,
    // one at a time, and stops offering itself if the last one turned out too
    // dear to do while a hand is moving.
    // Dragged by its own handles: an end takes the fade's length to the
    // pointer, a middle bends the curve so it passes through where the pointer
    // is.  Both read from where the drag STARTED, so a fade is moved and never
    // stacked (see algo/sampleParams.js).
    // A fade handle moved.  With a document the handle carries the REGION it
    // belongs to (`3:in-end`), and the length is measured against that region's
    // own edges in the seconds a document counts in -- not against the view,
    // which is the whole arrangement (see SampleView.fadeSpans).
    onFadeDrag({knob, at, gain}) {
      const cut = knob.indexOf(':')
      const id  = 0 <= cut ? +knob.slice(0, cut) : 0
      const k   = 0 <= cut ? knob.slice(cut + 1) : knob

      // Picked FIRST: the values this drag builds on are that region's
      if (id) this.onPick(id)

      const was = this.dragFrom ??= paramsOf(this.params)
      const key = k.startsWith('in') ? 'fadeIn' : 'fadeOut'
      const p   = paramsOf(was)
      const r   = id ? this.regions?.find(x => x.id == id) : null
      const len = r ? (r.d1 - r.d0) : this.length
      const off = r ? (key == 'fadeIn' ? at - r.d0 : r.d1 - at)
        : (key == 'fadeIn' ? at : this.length - at)

      p[key] = k.endsWith('end')
        ? {...was[key], len: r
          ? clamp(off, 0, len) / this.rate
          : clamp(Math.round(off), 0, len)}
        : {...was[key], curve: curveFor(0.5, gain)}

      this.dragFade = knob
      this.pending  = p
      this.note     = this.toolNote
      this.liveGain()
    },


    onFadeDone() {
      const p = this.pending
      this.stopAudition()
      this.pending  = this.dragFrom = null
      this.dragFade = ''
      if (p) this.setParams(p, 'fade')
    },


    // Escape during a tool or fade drag: drop what was being built and put the
    // sound back to what is committed.  The worklet has been hearing `pending`
    // all along (see onToolMove), so clearing it is not enough on its own --
    // the committed values have to be sent again.
    onCancel() {
      if (!this.pending && !this.dragFrom) return
      this.stopAudition()
      this.pending  = this.dragFrom = null
      this.dragFade = ''
      this.note     = ''
      clearTimeout(this.liveAt)
      this.liveGain()
      this.sendValues()
    },


    // Kept, not applied.  Re-deriving is what makes the change audible, and it
    // starts from the base every time -- so this same call at 1x undoes a 2x
    // rather than stretching a stretched clip back down.
    onToolDone() {
      const p = this.pending
      this.stopAudition()
      this.pending = this.dragFrom = null
      clearTimeout(this.liveAt)
      if (!p) return

      // The worklet has been at these values all along; rendering now is for
      // the wave that is DRAWN, and for whatever gets saved
      if (SLOW.has(this.tool)) this.heavy('Working', () => this.setParams(p))
      else this.setParams(p)
    },


    // One entry on the stack, the same as any other edit: moving a fade is
    // something Ctrl-Z is expected to take back
    setParams(p, desc = 'settings') {
      const next = paramsOf(p)
      this.note  = ''

      // With a document the values belong to ONE region, and what goes back to
      // the host is the whole list -- it is one field of the bag, so one commit
      // takes it and one undo brings it back (see ui/kinds/sample/sampleBag.onRegions)
      if (this.sampleDoc) return this.setRegion(next, desc)

      // The gain node is NOT reset.  It carries the committed gain and fade as
      // well as the drag's -- they are held out of the rendered samples on
      // purpose (see sampleParams.levelAt) -- and at this moment those are the
      // same values, so leaving it alone is what makes the commit silent.
      // Snapping it to unity was a step in the signal, on every release.
      this.doc.do({op: 'params', params: next}, desc)
      this.refresh()

      // The worklet is NOT re-sent.  It holds the base clip and applies these
      // itself, and the drag has been posting them all along -- handing it the
      // same audio again would only make it re-seek and prime, which is a
      // discontinuity, which is the click on letting go of a stretch.
      this.sendValues()
    },


    // The picked region's own values, as the list the host holds.  Trimmed, so
    // a region that is set to nothing carries nothing (see sampleDoc.trimFx).
    setRegion(fx, desc = 'settings') {
      const doc = this.sampleDoc
      const on  = this.onRegions_()
      if (!doc?.regions?.length || !on.length) return

      const out = doc.regions.map(r =>
        on.includes(r.id) ? {...r, fx: trimFx(fx)} : r)

      this.params = fxOf(out.find(r => r.id == this.picked)?.fx)
      this.emitDoc({...doc, regions: out}, desc)
    },


    // Which regions an edit acts on: those selected, and nothing that a delete
    // has since taken out from under the selection.  A list of IDS.
    onRegions_() {
      const rs = this.sampleDoc?.regions ?? []

      return this.picks.filter(id => rs.some(r => r.id == id))
    },


    // What a commit left that was not there before, by id: the copies a Ctrl
    // drag laid down, a paste, a repeat.  Found this way and not by working out
    // what `normalize` was going to name them -- the ids are in the document it
    // hands back, so there is nothing to predict (see sampleDoc.normalize).
    newIds(out, was) {
      const had = new Set((was?.regions ?? []).map(r => r.id))

      return (out?.regions ?? []).map(r => r.id).filter(id => !had.has(id))
    },


    // --- dragging a region ---------------------------------------------------
    // Held here until the drop, in the document's own seconds.  The picture is
    // drawn from `liveDoc`, so the gesture and the picture are one thing.
    onRegionMove(m, meta) {
      // With the STRETCH tool in hand the BODY of a region is not a handle to
      // move it by: it slides the audio UNDER it, which is what phase means
      // here -- same place, same length, another part of the file.  In the
      // file's own seconds, so a stretched region slides by what it reads and
      // not by what it covers (see sampleDoc.slipAt).
      //
      // Its HEADER still moves it, as every other tool's does: the header is
      // what a region is picked up by and that does not change with the tool
      // (Joseph, 2026-09-22).
      if (meta?.tool == 'stretch' && !meta.head) {
        const r = this.regions?.find(x => x.id == m.id)

        return this.moving = {id: m.id,
          phase: this.snapBy(m.by * (r?.step ?? 1), meta) / this.rate}
      }

      this.moving = {id: m.id, at: this.snapRegion(m, meta) / this.rate,
        copy: !!meta?.copy}
    },


    // Where a MOVED region lands: whichever of its two edges is nearer to
    // something worth landing on.
    //
    // Only its left edge was snapped, so butting a region up against the one on
    // its RIGHT meant lining up an edge nothing was measuring (Joseph,
    // 2026-09-22).  Both are offered and the closer wins, which is the same
    // rule that picks between an edge and a grid line.
    snapRegion(m, meta) {
      const len = this.movedLen(m.id)
      const a   = this.snapOne(m.at, meta, m.id)
      const b   = this.snapOne(m.at + len, meta, m.id) - len
      const da  = Math.abs(a - m.at), db = Math.abs(b - m.at)

      // Whichever edge actually LANDED on something, and the nearer of the two
      // where both did.  Comparing how far each moved and taking the smaller
      // looks right and is not: an edge that found nothing comes back unmoved,
      // a distance of zero, which beats every real snap there is.  So with the
      // grid off -- where an edge finding nothing is the ordinary case -- a
      // region never snapped at all, and with the grid on it always did, since
      // then both edges move (Joseph, 2026-09-23).
      if (!da) return b
      if (!db) return a

      return da <= db ? a : b
    },


    // How long the region being dragged is, in frames
    movedLen(id) {
      const r = this.regions?.find(x => x.id == id)

      return r ? r.d1 - r.d0 : 0
    },


    onRegionTrim(m, meta) {
      const edge = m.at == undefined ? 'end' : 'at'

      this.moving = {id: m.id, edge, stretch: meta?.tool == 'stretch',
        [edge]: this.snapOne(m[edge], meta, m.id) / this.rate}
    },


    // A phase slide, applied to every SELECTED region and not only the one
    // under the hand: the stretch tool's middle drag is a gesture on the
    // selection, exactly as its edge drag and a move are (Joseph, 2026-09-22).
    //
    // The AUDIO follows the pointer, so the window into the file goes the
    // other way -- unless the region reads it backwards, where the window going
    // the pointer's way is what moves the audio with it.  The window went with
    // the pointer for both, which was right only reversed (Joseph, 2026-10-01).
    slid(doc, m) {
      const on = this.onRegions_()

      for (const id of on.includes(m.id) ? on : [m.id]) {
        const back = fxOf(byId(doc, id)?.fx).reverse
        doc = slipAt(doc, id, back ? m.phase : -m.phase)
      }

      return doc
    },


    // A move or a copy, applied to EVERY selected region by one delta -- the
    // grabbed one says how far, and the rest keep their shape around it.  A
    // copy leaves the originals where they are and lays a set down beside them,
    // which is what a Ctrl drag means everywhere else in the app.
    dragged(doc) {
      const m = this.moving
      const r = byId(doc, m.id)
      if (!r) return doc

      const by = m.at - r.at
      const on = this.moved_()
      const at = x => Math.max(0, x.at + by)

      // A COPY carries no id: each one is a new region and `normalize` names
      // it, which is what makes the copies findable afterwards (see newIds)
      return sampOf({...doc, regions: m.copy
        ? [...doc.regions, ...doc.regions.filter(x => on.includes(x.id))
          .map(x => ({...x, id: 0, at: at(x)}))]
        : doc.regions.map(x => on.includes(x.id) ? {...x, at: at(x)} : x)},
      {spb: this.spb})
    },


    // Which regions a drag on one of them moves: the whole selection where the
    // one grabbed is in it, that one alone where it is not
    moved_() {
      const on = this.onRegions_()

      return on.includes(this.moving?.id) ? on : [this.moving?.id]
    },


    // ...and committed on the drop, as the one edit it was
    onRegionDone(moved) {
      const m = this.moving
      this.stopAudition()

      if (!moved || !m) return this.moving = null

      const was = this.sampleDoc
      const doc = m.phase != undefined ? this.slid(was, m)
        : !m.edge ? this.dragged(was)
          : m.stretch ? stretchTo(was, m.id, m)
            : trimTo(was, m.id, m)

      this.moving = null
      const out = this.emitDoc(doc, m.phase != undefined ? 'slide region'
        : m.edge ? (m.stretch ? 'stretch region' : 'trim region')
          : m.copy ? 'copy region' : 'move region')

      // What a copy DROPPED is what is now selected, as a paste leaves it --
      // and those are exactly the ids the commit came back with that were not
      // there before (see newIds)
      if (m.copy) this.select_(this.newIds(out, was))
    },


    // ...and a rubber band's worth at once.  Shift ADDS, as it does everywhere:
    // a band is how a group is taken, and a second band should be able to
    // widen the group rather than replace it.
    // Shift ADDS and Ctrl TOGGLES, against what was selected when the band
    // started -- so widening and narrowing the band both read right, rather
    // than the selection growing monotonically as it is dragged.
    onPicks(ids, meta) {
      const join = meta?.add || meta?.flip

      this.band ??= join ? [...this.picks] : []

      const was = new Set(this.band)

      this.select_(!join ? ids
        : meta.flip
          ? [...new Set([...this.band.filter(id => !ids.includes(id)),
            ...ids.filter(id => !was.has(id))])]
          : [...new Set([...this.band, ...ids])])

      if (meta?.done) this.band = null
    },


    // The selection, put on a set of ids
    select_(ids) {
      this.picks  = ids
      this.picked = ids[0] ?? 0
      this.params = fxOf(this.region_?.fx)
    },


    // Where a gesture lands: on an EDGE if one is near, otherwise on the grid.
    //
    // Two snaps and not one, each with its own switch.  An edge is what you
    // mean when you are butting one region against another or against the play
    // region; the grid is what you mean the rest of the time (Joseph,
    // 2026-09-22).  The edge wins where both offer, because it is the more
    // particular of the two -- a grid line is everywhere and an edge is
    // somewhere.
    //
    // `meta.free` is Alt held: neither, this time (see snapRange).
    snapOne(n, meta, skip = 0) {
      // Never before zero, whichever way it lands: a view may show a margin
      // there (see ui/editor/Axis.PAD) but the document has nothing to put in it
      if (meta?.free) return Math.max(0, n)

      // An ATTACK first, then an edge, then the grid: each is more particular
      // than the one after it, and the most particular thing near the pointer
      // is what was meant (see snapEdge)
      const cue = this.cueSnap ? this.nearest(this.cueAt ?? [], n) : null
      if (cue != null) return Math.max(0, cue)

      const edge = this.snapEdge ? this.edgeNear(n, skip) : null
      if (edge != null) return Math.max(0, edge)

      const step = this.snapStep
      if (!this.snapOn || !(0 < step)) return Math.max(0, n)

      return Math.max(0, Math.round(Math.round(n / step) * step))
    },


    // The nearest of a sorted list, within the magnet, or null
    nearest(list, n) {
      let best = null
      let near = this.magnet()

      for (const e of list) {
        const d = Math.abs(e - n)

        if (d < near) {near = d; best = e}
      }

      return best
    },


    // How near counts as near, in frames: a hundredth of what is on screen, so
    // a snap feels the same however far in the view is zoomed
    magnet() {
      const span = (this.view?.end ?? this.length) - (this.view?.start ?? 0)

      return Math.max(1, span / 100)
    },


    // The nearest edge worth snapping to, or null.  In PIXELS rather than in
    // frames -- a hundredth of what is on screen -- so a snap feels the same
    // however far in the view is zoomed.
    //
    // Every region's two edges, the play region's, and the ends of the
    // document.  Not the one being dragged: a region cannot be butted against
    // itself.
    edgeNear(n, skip = 0) {
      let best = null
      let near = this.magnet()

      const ask = e => {
        const d = Math.abs(e - n)

        if (d < near) {near = d; best = e}
      }

      for (const r of this.regions ?? []) {
        if (r.id == skip) continue

        ask(r.d0)
        ask(r.d1)
      }

      for (const e of [0, this.docLen, this.loop?.start, this.loop?.end])
        if (e != null) ask(e)

      return best
    },


    // A region was aimed at.  It both picks and goes on to mark a range out:
    // what you clicked is what the values now act on, and the selection is
    // still the thing an edit reads (see `range`).
    // `add` is Ctrl or Shift: the grid's rule, which every other surface in
    // the app follows -- a plain press replaces the selection, a modified one
    // adds to it or takes one out (see components/GridSelection.vue).
    onPick(id, add) {
      // A press on empty space clears the selection, exactly as one on the
      // canvas behind a grid does -- unless it is a modified press, which is
      // how a selection is built up a region at a time
      if (!id) return add ? undefined : this.clearPick()

      // A plain press on one ALREADY SELECTED leaves the selection alone.  It
      // is how a group is dragged by one of its members, and it is what every
      // other surface in the app does -- without it the press that starts a
      // drag threw away everything else first, so a stretch or a phase shift
      // meant for five regions landed on one (Joseph, 2026-09-22).
      this.picks = !add ? (this.picks.includes(id) ? this.picks : [id])
        : this.picks.includes(id)
          ? this.picks.filter(j => j != id) : [...this.picks, id]

      this.picked = id
      this.params = fxOf(this.region_?.fx)
    },


    // --- the menu ------------------------------------------------------------
    // What can be done WHERE THE POINTER IS.  Two lists, because a right-click
    // on a region and one on empty space are asking different questions: the
    // first is about that region, the second about the document (Joseph,
    // 2026-09-22).  It used to open on a region alone, so half the surface
    // answered nothing at all.
    //
    // A range in hand beats both: with the range tool armed and a range marked
    // out, the menu is that range's, which is what the toolbar beside it holds.
    // ...and what it is called, which says what the list is about
    menuLabel() {
      return this.ranging && this.marked ? 'Range'
        : this.menuAt ? 'Region' : 'Sample'
    },


    regionMenu() {
      const on = this.picks.length

      if (this.ranging && this.marked) return [
        {name: 'cut',    label: 'Cut range', icon: 'Scissors'},
        {name: 'copy',   label: 'Copy range', icon: 'Copy'},
        {name: 'paste',  label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !this.copied?.length},
        {type: 'separator'},
        {name: 'collapse', label: 'Delete and close the gap', icon: 'FoldVertical'},
        {name: 'keep',   label: 'Trim to the range', icon: 'Crop'},
        {name: 'again',  label: 'Repeat it', icon: 'CopyPlus'},
        {type: 'separator'},
        {name: 'delete', label: 'Delete range', icon: 'Trash2'},
      ]

      if (!this.menuAt) return [
        {name: 'paste',  label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !this.copied?.length},
        {type: 'separator'},
        {name: 'all',    label: 'Select every region', icon: 'BoxSelect',
          disabled: !this.sampleDoc?.regions?.length},
        {name: 'none',   label: 'Select none', icon: 'SquareDashed',
          disabled: !on},
      ]

      return [
        {name: 'cut',    label: 'Cut', icon: 'Scissors'},
        {name: 'copy',   label: 'Copy', icon: 'Copy'},
        {name: 'paste',  label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !this.copied?.length},
        {type: 'separator'},
        {name: 'reverse',   label: 'Reverse', icon: 'FlipHorizontal'},
        {name: 'invert',    label: 'Flip phase', icon: 'Contrast'},
        {name: 'normalize', label: 'Normalize', icon: 'Sliders'},
        {name: 'reset',  label: 'Reset effects', icon: 'RotateCcw',
          disabled: isPlain(this.region_?.fx)},
        {type: 'separator'},
        {name: 'again',  label: on < 2 ? 'Repeat it' : 'Repeat them',
          icon: 'CopyPlus'},
        {name: 'edit',   label: on < 2 ? 'Edit region…' : 'Edit regions…',
          icon: 'PenLine'},
        {type: 'separator'},
        {name: 'delete', label: on < 2 ? 'Delete region' : 'Delete regions',
          icon: 'Trash2'},
      ]
    },


    // A press on a region opened it: pick that one first, unless it is already
    // in the selection -- a menu command acts on what is selected, and a
    // right-click must not throw a selection away to say so.
    //
    // `at` is where it was opened, which is where Paste here puts things.  The
    // pointer has usually left by the time the item is clicked, so it is kept
    // rather than asked for again.
    onMenu({id, event, at}) {
      this.menuAt = id
      this.menuPos = at ?? this.pos
      if (id && !this.picks.includes(id)) this.onPick(id)

      if (this.menuOn) return this.$refs.menu.open(event)

      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(event))
    },


    onMenuPick(item) {
      const name = item?.name
      const on   = this.ranging && this.marked

      switch (name) {
      case 'cut':
      case 'copy':
        return on ? this.rangeCopy(name == 'cut') : this.copyRegions(name == 'cut')

      case 'paste':  return this.pasteRegions(this.snapOne(this.menuPos, null))
      case 'delete': return on ? this.rangeDel() : this.dropRegion()
      case 'again':  return on ? this.rangeRepeat() : this.repeatRegion()
      case 'collapse': return this.rangeCollapse()
      case 'keep':   return this.rangeTrim()
      case 'reverse':   return this.reverse()
      case 'invert':    return this.invert()
      case 'normalize': return this.normalize()
      case 'reset':  return this.setParams(fxOf(null), 'reset effects')
      case 'edit':   return this.editRegion()
      case 'all':    return this.select_(this.sampleDoc.regions.map(r => r.id))
      case 'none':   return this.clearPick()
      }
    },


    // ...and the one that wants a dialog: every number a gesture moves, typed.
    // On the whole SELECTION, as every other command here is.
    editRegion() {
      if (!this.editing().length) return

      this.editOn = true
      this.$nextTick(() => this.$refs.edit?.open())
    },


    // Which regions the dialog is about
    editing() {
      return this.onRegions_().map(id => byId(this.sampleDoc, id)).filter(Boolean)
    },


    // What it came back as: a list of {id, at, from, to, fx}, as one edit
    onRegionEdit(list) {
      const doc = this.sampleDoc
      if (!doc) return

      const by = new Map(list.map(r => [r.id, r]))

      this.emitDoc(sampOf({...doc, regions: doc.regions.map(r =>
        by.has(r.id) ? {...r, ...by.get(r.id)} : r)}, {spb: this.spb}),
      'edit region')
    },


    // --- the clipboard -------------------------------------------------------
    // Regions cut, copied and pasted.  The editor's own and not the system's:
    // what is on it is a piece of THIS document -- a stretch of a file and what
    // is done to it -- and the same regions over another file are what Replace
    // audio is for (see ui/kinds/sample/sampleBag.replaceSrc).
    copyRegions(cut = false) {
      const doc = this.sampleDoc
      const on  = this.onRegions_()
      if (!doc || !on.length) return

      // Kept relative to the EARLIEST of them, so a paste puts the group down
      // at the playhead with its shape intact.  Without their ids: what is on
      // the clipboard is the SHAPE of a region and not the region, and pasting
      // one makes new ones (see sampleDoc.normalize)
      const rs = on.map(id => byId(doc, id)).filter(Boolean)
      const at = Math.min(...rs.map(r => r.at))

      this.copied = rs.map(r => ({...r, id: 0, at: r.at - at}))

      if (!cut) return

      this.emitDoc(dropIn(doc, on), 'cut region')
      this.clearPick()
    },


    // A paste lands where the POINTER is, not where the playhead is: it is the
    // thing you are aiming, and it follows the snap like every other gesture
    // (Joseph, 2026-09-22).  Off the wave entirely, the playhead is the
    // fallback -- Ctrl-V from the keyboard has to land somewhere.
    pasteRegions(at = this.pointAt ?? this.pos) {
      const doc = this.sampleDoc
      if (!doc || !this.copied?.length) return

      const out = this.emitDoc(
        pasteIn(doc, this.copied, at / this.rate), 'paste')

      // ...and what was pasted is what is now selected, which is what a paste
      // leaves behind everywhere else
      this.select_(this.newIds(out, doc))
    },


    // Back to untouched, which is one move and not an unwinding
    resetParams() {
      if (this.sampleDoc && !this.onRegions_().length)
        return this.eachRegion(fxOf(null), 'reset')

      this.setParams(DEFAULTS)
    },


    // --- Transients, and chopping on them --------------------------------------
    // Where the attacks are in the FILE, found once and kept until the file
    // changes.  Over the whole of it rather than the selection: a marker is a
    // fact about the audio, and the audio does not stop at a region's edge.
    detect() {
      const chans = this.doc?.chans
      if (!chans?.length || this.paged) return

      this.heavy('Listening', () => {
        this.cues = onsetsIn(chans, this.rate).map(f => f / this.rate)
        this.note = this.cues.length
          ? `${this.cues.length} transients` : 'no transients found'
      })
    },


    // What a chop acts on, in document seconds: the RANGE where one is marked
    // out, the selected regions where any are, and the whole document
    // otherwise.  The same three-step rule every command here follows, said
    // once (Joseph, 2026-09-22).
    chopIn() {
      if (this.ranging && this.marked) return [this.marked]

      const on = this.onRegions_().map(id => byId(this.sampleDoc, id))
        .filter(Boolean)

      if (on.length) return on.map(r => ({from: r.at, to: endOf(r)}))

      const e = extentOf(this.sampleDoc)

      return [{from: e.from, to: e.to}]
    },


    // ...and the chop itself, at whatever positions it is handed
    chopOn(at, desc) {
      const doc = this.sampleDoc
      if (!doc) return

      const on  = this.chopIn()
      const cut = [...new Set(at.filter(t =>
        on.some(w => w.from < t && t < w.to)))].sort((a, b) => a - b)

      if (!cut.length) return this.$emit('msg', `Nothing to ${desc} there`)

      let out = doc
      for (const t of cut) out = splitAt(out, t)

      if (out.regions.length == doc.regions.length)
        return this.$emit('msg', `Nothing to ${desc} there`)

      this.emitDoc(out, desc)
    },


    chopCues() {
      if (!this.cues.length) return this.$emit('msg', 'Find the transients first')

      this.chopOn((this.cueAt ?? []).map(f => f / this.rate),
        'chop at transients')
    },


    chopGrid() {
      const step = this.snapStep
      if (!(0 < step)) return this.$emit('msg', 'No grid to chop on')

      const e   = extentOf(this.sampleDoc)
      const out = []

      for (let f = Math.ceil(e.from * this.rate / step) * step;
        f <= e.to * this.rate; f += step) out.push(f / this.rate)

      this.chopOn(out, 'chop on the grid')
    },


    // --- Measuring -----------------------------------------------------------
    // What is UNDER the range, as something the measuring code can read, and
    // where in it the range starts.  With a document that is the document read
    // over the range and not `doc.chans`: the file is what the regions read
    // FROM, and a range is a stretch of the document's own axis -- measuring
    // the file over document positions measures the wrong audio.
    measured(start, end) {
      if (!this.sampleDoc) return {on: this.doc, at: start}

      const chans = this.rendered(start, end - start)

      return {at: 0, on: {chans, channels: chans.length, length: end - start,
        rate: this.rate}}
    },


    // What is found is said in the app's own dialog, and a host that plays at
    // a root key is offered it: the nearest note, since that is what the key
    // takes (Joseph, 2026-09-24).
    async measure() {
      const {start, end} = this.range
      let msg, root = null

      // A paged clip's samples are on disk, so its level comes off the
      // envelope and there is no pitch detection to run over twelve hours
      if (this.paged) {
        const peak = pieceEdit.peakOf(this.doc, start, end - start,
          this.doc.level(this.source?.levels))

        msg = `Peak ${pieceEdit.dbOf(peak).toFixed(1)}dB (from the envelope)`

      } else {
        const {on, at} = this.measured(start, end)
        const {peak, rms} = edit.peakRMS(on, at, end - start)
        root = edit.rootKey(on, at, end - start)

        msg = `Peak ${edit.dbOf(peak).toFixed(1)}dB · ` +
          `RMS ${edit.dbOf(rms).toFixed(1)}dB · ` +
          (root ? `root ${this.noteName(root.note)} ` +
            `${0 <= root.cents ? '+' : ''}${root.cents}c` : 'no pitch found')
      }

      const set  = this.setsRoot && root
      const pick = await this.$root.$refs.confirmDialog.open({
        title:   'Level and root key',
        message: msg,
        buttons: set ? [{name: 'cancel', label: 'Cancel'},
          {name: 'root', label: 'Set Root Key', accept: true}]
          : [{name: 'ok', label: 'Ok', accept: true}]})

      if (pick == 'root') this.$emit('root', root.note)
    },


    noteName(midi) {
      const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A',
        'A#', 'B']

      return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`
    },


    // --- The view ------------------------------------------------------------
    // A click, not a drag: put the playhead there.  The range is left alone --
    // it is the two markers, not a thing that comes and goes with a click.
    onClick(at) {
      this.pos = at
      if (this.playing) this.play(this.pos)
    },


    // Play from where it was clicked
    onDblClick(at) {
      this.pos = at
      this.play(at)
    },


    zoomSel() {
      if (this.sel) this.view = clampView(this.sel.start, this.sel.end,
        this.source, Math.max(this.room, this.sel.end))
    },


    // Fit: the window put back around the whole document.  A WINDOW and not
    // null -- null would go back to following the document, which is the thing
    // this editor's axis must not do (see the `view` field).
    zoomAll() {this.view = this.wholeView()},


    // Everything, with a margin either side: every region and the whole loop,
    // so the markers at each end are there to grab rather than half off the
    // canvas or up against the panel beside it (see ui/editor/Axis.PAD).
    wholeView() {
      const e    = this.docSpan ?? {from: 0, to: this.length}
      const span = Math.max(1, e.to - e.from) / (1 - 2 * PAD)
      const over = span * PAD

      return {start: e.from - over, end: e.from - over + span}
    },


    // Whether the view already IS the fit, which is the only case where Fit
    // would do nothing.  It used to ask the looser question -- does the window
    // contain the whole sample -- so the button was dead whenever you had
    // zoomed OUT past the audio, which is exactly when you want it (Joseph,
    // 2026-09-23).
    fitted() {
      const v = this.view, w = this.wholeView()

      return !!v && Math.abs(v.start - w.start) < 1 &&
        Math.abs(v.end - w.end) < 1
    },

    // Everything, which is two different things: the whole clip as a RANGE
    // while the range tool is in hand, and every region in any other mode.
    //
    // Without a document it is what it always was -- the markers back around
    // the whole clip, which is how a selection is cleared there.
    selectAll() {
      if (!this.sampleDoc) {
        this.sel = {start: 0, end: this.length}

        return this.tellLoop()
      }

      if (this.ranging) return this.sel = {start: 0, end: this.length}

      this.select_(this.sampleDoc.regions.map(r => r.id))
    },


    // --- Playing -------------------------------------------------------------
    // Playback is a worklet holding the clip, not a source node playing a
    // rendered copy of it (see engine/SamplePreview.js).  That is what makes a
    // stretch or a shift live: the value is posted and the next frame is
    // already at it, with nothing rendered and no join to hide.
    //
    // Gain and fades stay on this side, on a gain node after the worklet --
    // they are one multiplier per sample and cost nothing here (see
    // sampleParams.levelAt).
    async node() {
      if (this.wave) return this.wave

      const ctx = this.ctx ??= new AudioContext()
      if (!ctx.wavePreview) {
        await ctx.audioWorklet.addModule(previewURL)
        ctx.wavePreview = true
      }

      // The clip's own level -- its gain and its fades -- which moves whenever
      // a tool does.  The transport's own open and close is not here: it has
      // to be sample accurate against audio this side cannot see coming, so
      // the worklet does it (see SamplePreview).
      this.gain = ctx.createGain()
      this.gain.connect(ctx.destination)

      // The vocoder builds an FFT, and a worklet cannot fetch its own wasm --
      // it is compiled here and handed over, as the engine does (see
      // AudioEngine, AudioProcessor)
      this.wave = new AudioWorkletNode(ctx, 'sample-preview',
        {numberOfInputs: 0, outputChannelCount: [2],
          processorOptions: {fftWASM: await FFT.load()}})
      this.wave.connect(this.gain)
      this.wave.port.onmessage = e => this.onPos(e.data)

      return this.wave
    },


    // A fed clip is not handed over, it is pointed at: the worklet pops blocks
    // a worker has read ahead of it (see RingFeed).  Asked on every play, since
    // a host can move from one to the other under the same editor -- a Sampler
    // with nothing in it is a buffer, and one with a file a document.
    useRing(node) {
      if (this.ringOn == this.fed) return
      this.ringOn = this.fed

      if (!this.fed) return node.port.postMessage({ring: null})

      this.feeder()
      node.port.postMessage({ring: {buffer: this.ring, channels: this.paged
        ? this.paged.store.channels : this.fileWin().chans}})
    },


    // Where it has got to, ~47 times a second.  Drawing follows from `pos`
    // being reactive, so there is no frame loop of our own to run.
    onPos({pos, ended, turn}) {
      if (!this.playing || turn != this.turn) return

      this.pos = clamp(pos, 0, this.length)
      this.liveGain()
      if (!ended) return

      // Landed exactly, so the next play starts over.  Position arrives every
      // thousand samples or so, and a clip that has just finished would
      // otherwise leave the playhead short of the end -- near enough that play
      // resumes from there and only a fragment of the clip is heard.
      this.pos     = this.region.end
      this.playing = false
    },


    // The clip as the worklet needs it: what the base holds with the edits in
    // it, and none of the values -- those are its to apply, or the gain node's.
    //
    // Shared memory goes over as it stands, so the audio thread reads the
    // document rather than a copy of it -- there is no copy to make and none
    // to keep, which is what a clip measured in hundreds of megabytes needs.
    // An edit REPLACES a channel array (see SampleBuffer.splice), so the worklet is
    // sent the new ones and never sees a half-written one.  Where there is no
    // cross-origin isolation there is nothing to share: copies, transferred.
    sendClip(node, at) {
      // Never a document's: those are read through their regions by the feed
      // (see DocFeed), a buffer and one set of values being what this is
      const base  = this.doc.chans
      const chans = isShared(base[0]) ? base : base.map(ch => ch.slice())
      const bufs  = chans.map(ch => ch.buffer)

      node.port.postMessage(
        {buffer: {chans: bufs, rate: this.rate, region: this.sourceRegion, at}},
        isShared(chans[0]) ? [] : bufs)
    },


    // What the worklet is set to.  Not `values` -- that is the prop the host
    // hands its own settings in on, and a method of the same name shadows it.
    liveValues() {
      const p = this.pending ?? this.params

      // Nothing, with a document: every value is a region's and is already in
      // what the feed reads, so applying one over the whole buffer would be
      // applying the picked region's stretch to every other region as well
      if (this.sampleDoc)
        return {stretch: 1, pitch: 0, algo: p.algo, loop: this.repeat}

      return {stretch: p.stretch, pitch: p.pitch, algo: p.algo,
        loop: this.repeat}
    },


    // Posted rather than rendered: this is the whole of what makes a drag
    // audible as it happens
    sendValues() {
      if (this.fed) {
        const {start, end} = this.region

        return this.feed?.postMessage({region: [start, end], loop: this.repeat})
      }

      if (!this.wave) return

      this.wave.port.postMessage({values: this.liveValues()})
      this.wave.port.postMessage({region: this.sourceRegion})
    },


    // Follows the drag, smoothed so it does not zip.  Nothing but the headroom
    // with a document: every gain and fade is a region's and already read in,
    // a drag's included (see liveDoc, audition) -- applied here as well, the
    // picked region's went over every region a second time.
    liveGain(now = false) {
      if (!this.gain) return

      const p  = this.pending ?? this.params
      const at = (this.sampleDoc ? 1 : levelAt(this.pos, this.length, p)) *
        this.headroom

      // Smoothed while it runs, so a drag does not zip; set outright when
      // nothing is sounding, so a run does not open on a ramp from the level
      // the last one left behind
      if (now) this.gain.gain.setValueAtTime(at, this.ctx.currentTime)
      else this.gain.gain.setTargetAtTime(at, this.ctx.currentTime, 0.01)
    },


    // One token owns the transport, and every run takes it.  This is async --
    // the worklet module and the context may both have to be waited on -- so a
    // second click lands while the first is still waiting, and without this the
    // two runs both go on to post, and a stop still fading out from a run that
    // has been superseded silences the one that took over.  The editor and the
    // worklet then disagree about whether anything is playing: no position
    // arrives, and the playhead sits where it was.
    async play(at = null) {
      if (!this.length) return

      const turn = ++this.turn
      const node = await this.node()
      if (turn != this.turn) return

      if (this.ctx.state == 'suspended') await this.ctx.resume()
      if (turn != this.turn) return

      const {start, end} = this.region
      const was  = at ?? this.pos
      const from = clamp(was + 1 < end ? was : start, start, end)
      const to   = 1 / (this.params.stretch || 1)

      this.playing = true
      this.pos     = from

      this.liveGain(true)

      // The same number is the transport's run and the block's: the worker
      // stamps what it reads with it and the worklet plays only what matches,
      // so what is already in the ring from the last run is dropped rather
      // than heard (see sampleBlock.js)
      this.useRing(node)

      if (this.fed) {
        this.feed.postMessage({region: [start, end], loop: this.repeat,
          seek: Math.round(from), run: turn})
        node.port.postMessage({run: turn, playing: true, turn})

        return
      }

      this.sendClip(node, Math.round(from * to))
      node.port.postMessage({values: this.liveValues(), playing: true, turn})
    },


    // Faded out, then told to stop -- the other way round cuts the fade off at
    // its first sample, which is the click it was there to prevent
    // Taking the token is what aborts a play that is still waiting on the
    // context.  The fade out is the worklet's -- it is the only side that knows
    // when the audio it is gating actually stops (see SamplePreview).
    stop() {
      this.playing = false
      this.turn++
      this.wave?.port.postMessage({playing: false})
    },


    // Both take effect on the next frame the worklet asks for, so neither
    // interrupts what is sounding
    toggleLoop() {
      this.repeat = !this.repeat
      this.sendValues()
    },


    // --- Leaving -------------------------------------------------------------
    // False means stay: the panel puts the selection back where it was
    async confirmLeave() {
      if (!this.dirty) return true

      const choice = await this.$root.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Save the changes to “${this.name}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') return !!await this.openSave()

      return choice == 'discard'
    },


    // --- Saving --------------------------------------------------------------
    // What leaves the editor is what you hear: the base, its edits, and the
    // values on top.  A .wav cannot carry a fade or a stretch as a value, so
    // saving and exporting are the two places they get baked in.
    //
    // Nothing is assembled.  A paged clip is decoded again from the original
    // file, one piece at a time and at full resolution -- the pages are int16
    // and this is what a Sampler will end up playing (see sampleStream).  A clip
    // held in memory is handed out in slices of what is already there.
    //
    // The gain and the fades go on HERE, over the clip's own timeline: they
    // are held out of the rendered samples on purpose (see levelAt), and this
    // is one of the two places they have to be made real.
    async *outFor(from, to) {
      const p    = paramsOf(this.params)
      const len  = this.length
      // A document read through its regions already carries every one of
      // them, each on its own: putting the picked region's on top would be the
      // second time
      const flat = !!this.sampleDoc || isDefault(p)

      // Off the pages where they are the audio itself, which a float32 cache
      // is; an older int16 one is a picture of it, so the file is decoded again
      // (see sampleStream.streamBase)
      const store = this.doc.store
      const src   = this.paged
        ? streamPieces(store.bits < 32 ? await openSource(await blobOf(
          this.file.uri)) : null, store, this.doc, from, to)
        : this.sampleDoc ? this.docStream(from, to)
        : streamChans(this.out, from, to)

      let at = from

      for await (const b of src) {
        if (flat) yield b
        else {
          const out = b.chans.map(ch => {
            const part = ch.slice(b.from, b.from + b.len)

            for (let i = 0; i < part.length; i++)
              part[i] *= levelAt(at + i, len, p)

            return part
          })

          yield {chans: out, from: 0, len: b.len}
        }

        at += b.len
      }
    },


    // Into the library, at the destination and in the format the browser chose.
    //
    // Written in chunks as it is encoded, the way a recording is: a twelve hour
    // wav is eight gigabytes and there is no Blob to be made of one.  That is
    // the whole reason the save dialog hands back a DESTINATION rather than
    // taking bytes (see docs/Media_Library.md).
    //
    // Getting a file onto the disk is Export in that same browser now.  This
    // used to carry a file picker of its own, which made the wave editor the one
    // place in the app that could write an AAC.
    async saveTo(dest, from, to) {
      this.browsing = null
      if (to <= from) return this.$emit('msg', 'Nothing to save')

      // Its regions would have to be read over pages that arrive as they are
      // asked for, which only an offline render waits on (see RenderWorker):
      // written from here it would be the plain file, regions and all ignored
      if (this.paged && this.sampleDoc)
        return this.$root.alert({title: 'Save audio',
          message: 'A sample this long is written with its edits by a song ' +
            'render, not from here yet.'})

      const prog = this.$refs.progress
      const fmt  = dest.format
      let open   = false

      try {
        this.busy = 'Encoding'
        prog.open(`Writing ${clock((to - from) / this.rate, false)} ` +
          `as ${fmt.label}`)
        open = true

        const sink = mediaSink(dest.kind, dest.path,
          {mime: fmt.mime || 'audio/wav', sec: (to - from) / this.rate},
          dest.source)

        await encodeStream(fmt.id, this.outFor(from, to), this.rate,
          this.doc.channels, sink, {frames: to - from,
            onProgress: p => prog.set(p), stopped: () => prog.stopped()})

        open = false
        prog.close()

        this.busy = ''
        this.doc.markSaved()
        this.refresh()                   // ...which is what clears `dirty`
        this.$emit('msg', `Saved ${dest.path}`)

        return format(dest.source, dest.kind, dest.path)

      } catch (e) {
        this.busy = ''
        if (open) prog.close()
        this.$emit('msg', e.name == 'AbortError'
          ? 'Save cancelled' : `Could not save: ${e.message}`)

        return null
      }
    },


    // What the footer's own control says: the whole clip, or the marked range.
    // Handed to the browser through its `tools` slot -- the footer DISPLAYS it
    // and this owns what it means (Joseph, 2026-09-13).
    async onSaveAudio(dest) {
      // A DOCUMENT rather than audio, where that is the form chosen: the file
      // it reads and the regions it plays of it, which is the only form that
      // keeps them.  No encode and no stream -- it is a page of JSON (see
      // engine/sampleDoc.sampFile).
      if (dest.format?.id == SAMP.id) return this.saveDoc(dest)

      // A document's bounce is what it PLAYS, one time round of its loop, as
      // a lane's Bounce is (see LanesEditor.bounceClip)
      const all = {start: 0, end: this.length}
      const {start, end} = this.sampleDoc ? this.loop ?? all
        : this.savePart == 'sel' && this.shownSel ? this.shownSel : all

      return this.settleSave(await this.saveTo(dest, start, end))
    },


    // Through the library's own writer for one, so this and a clip saved off
    // the Lanes toolbar write the same file (see engine/mediaSave.SAVABLE)
    async saveDoc(dest) {
      this.browsing = null

      try {
        const doc = sampFile(this.sampleDoc)
        const uri = await saveMediaTo({type: 'SampleDoc',
          data: sampsFile([this.carry ? await carrySamp(doc) : doc])}, dest)
        this.$emit('saved', uri)

        return this.settleSave(uri)

      } catch (e) {
        this.$emit('msg', `Could not save: ${e.message}`)

        return null
      }
    },
  }
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the CLIP's stack while the editor is being worked
//- in.  Without it Ctrl-Z here undid the patch behind the panel, which is not
//- what the editor in front of you should do (see ui/editorKeys.js).
.wave-editor(tabindex="-1", @keydown="onWaveKeys", @pointerdown="takeFocus")
  //- In the order the work happens: Open and Save, then Undo and Redo -- the
  //- run every panel toolbar opens with (see ui/PanelFile.vue) -- then what is
  //- playing, the tool in hand and where it lands, the name and the readout on
  //- the right; then, below, what that tool acts on and what is done to it.
  .wave-tools.panel-bar(v-help)
    //- The steps are whichever stack this editor's edits are going on, which
    //- Ctrl-Z reaches from the keyboard too.  There were no buttons for it at
    //- all: `canUndo` and `undoDesc` were computed and nothing drew them.
    EditorBar(:back="back", :open="report",
      openTitle="Load a sample from the library",
      saveTitle="Save to the library", :openOff="!!busy",
      :saveOff="!ready || !!busy", :steps="steps", @back="$emit('back')",
      @open="$emit('browse')", @save="openSave", @undo="hostUndo",
      @redo="hostRedo")

    button(v-if="sampleDoc", v-help="'tool.bounce'", @click="openBounce",
      :disabled="!ready || !!busy", title="Bounce: render it to an audio file")
      .fa.fa-download

    //- Whatever the host keeps beside the file: a Sampler's banks
    slot(name="banks")

    //- The five tools, in a dropdown the digits reach -- the same control the
    //- curve editor has, drawn from the same table (see ui/kinds/note/noteTools.js)
    Select.wave-tool(v-help="'part.tool'", :modelValue="tool",
      :title="toolTip", :choices="toolSel.choices",
      :labels="toolSel.labels", :icons="toolSel.icons",
      :hints="toolSel.hints", iconOnly,
      @update:modelValue="armTool")

    span.pb-rule

    button(v-help="'tool.play'", @click="playing ? stop() : play()",
      :disabled="!ready", :title="playing ? 'Stop' : 'Play from the playhead'")
      .fa(:class="playing ? 'fa-stop' : 'fa-play'")
    //- Not `fa-repeat`, which is Redo's a few buttons back (Joseph, 2026-10-01)
    button(v-help="'tool.loop'", @click="toggleLoop", :class="{on: repeat}",
      :disabled="!ready", title="Loop what is playing")
      RepeatIcon(:size="14")
    span.pb-rule

    //- Where the markers land, and how far apart the lines are.  Musical, at
    //- the project tempo: a range in a sample is nearly always a range of beats.
    button(v-help="'tool.snapedge'", @click="snapEdge = !snapEdge",
      :class="{on: snapEdge}",
      title="Snap to the edges of other regions and the play region")
      .fa.fa-magnet
    button(v-if="sampleDoc", v-help="'tool.snapcue'", @click="snapCue = !snapCue",
      :class="{on: cueSnap}", :disabled="!cues.length",
      title="Snap to the transients")
      ActivityIcon(:size="14")
    button(v-help="'tool.snap'", @click="snapOn = !snapOn",
      :class="{on: snapOn}", title="Snap the markers to the grid")
      .fa.fa-lock
    //- Settable with the snap OFF: it is what the grid is drawn at and what
    //- Chop on the grid cuts at, and a control you have to turn something else
    //- on to reach reads as a control that does not work (Joseph, 2026-09-22)
    select.algo(v-help="'part.snap'", :value="snapDiv",
      title="How far apart the grid is",
      @change="snapDiv = $event.target.value")
      option(v-for="d in divs", :value="d") {{d}}

    label.info(:class="{dirty}") {{busy || selInfo}}

  //- ...and a second row for what is DONE: the tool's own commands, chopping,
  //- and how the view is laid out -- one row ran off the side of a panel
  //- (Joseph, 2026-10-01)
  .wave-tools.panel-bar(v-help)
    //- How a stretch is worked out is a REGION's, and it is set where the rest
    //- of that region's numbers are: it defaults to resampling, which is what a
    //- clip that has not been asked for anything clever should do, and a bar
    //- control for it was a whole-sample setting over a per-region value
    //- (Joseph, 2026-09-22; see ui/kinds/sample/RegionEdit.vue).

    //- THE TOOL'S OWN COMMANDS.  One stretch of the bar belongs to whatever is
    //- in hand: with the range tool it holds what can be done to a range, and
    //- otherwise what can be done to the selected regions (Joseph, 2026-09-22).
    //- The three effects are in both -- they are the same three effects, aimed
    //- at a range in one and at what is selected in the other.
    template(v-if="sampleDoc && ranging")
      button(v-help="'tool.del'", @click="rangeDel",
        :disabled="!marked || !!busy", title="Delete what the range covers")
        .fa.fa-eraser
      button(v-help="'tool.collapse'", @click="rangeCollapse",
        :disabled="!marked || !!busy",
        title="Delete it and close the gap up")
        .fa.fa-compress
      button(v-help="'tool.trim'", @click="rangeTrim",
        :disabled="!marked || !!busy", title="Keep only what it covers")
        .fa.fa-crop
      button(v-help="'tool.copy'", @click="rangeCopy(false)",
        :disabled="!marked || !!busy", title="Copy it  (Ctrl-C)")
        .fa.fa-copy
      button(v-help="'tool.cut'", @click="rangeCopy(true)",
        :disabled="!marked || !!busy", title="Cut it  (Ctrl-X)")
        .fa.fa-cut
      button(v-help="'tool.paste'", @click="pasteRegions()",
        :disabled="!copied || !!busy",
        title="Paste where the pointer is  (Ctrl-V)")
        .fa.fa-paste
      button(v-help="'tool.repeat'", @click="rangeRepeat",
        :disabled="!marked || !!busy",
        title="Again, directly after itself")
        .fa.fa-clone
      button(v-help="'tool.reverse'", @click="rangeFx('reverse')",
        :disabled="!marked || !!busy", title="Reverse it")
        .fa.fa-exchange
      button(v-help="'tool.invert'", @click="rangeFx('invert')",
        :disabled="!marked || !!busy", title="Flip its phase")
        .fa.fa-adjust
      button(v-help="'tool.normalize'", @click="rangeFx('norm')",
        :disabled="!marked || !!busy", title="Normalize it")
        .fa.fa-sliders
      button(v-help="'tool.measure'", @click="measure",
        :disabled="!marked || !!busy", title="Its level and root key")
        .fa.fa-info-circle

    template(v-else)
      button(v-help="'tool.del'", @click="del",
        :disabled="!!busy || (!sampleDoc && !shownSel)",
        :title="sampleDoc ? 'Delete the selected regions' : 'Delete'")
        .fa.fa-eraser
      button(v-if="!sampleDoc", v-help="'tool.trim'", @click="trim",
        :disabled="whole || !!busy", title="Trim to the selection")
        .fa.fa-crop
      button(v-if="!sampleDoc", v-help="'tool.silence'", @click="silence",
        :disabled="!!busy", title="Silence")
        .fa.fa-minus-square-o
      button(v-if="sampleDoc", v-help="'tool.copy'", @click="copyRegions(false)",
        :disabled="!picks.length || !!busy",
        title="Copy the selected regions  (Ctrl-C)")
        .fa.fa-copy
      button(v-if="sampleDoc", v-help="'tool.cut'", @click="copyRegions(true)",
        :disabled="!picks.length || !!busy",
        title="Cut the selected regions  (Ctrl-X)")
        .fa.fa-cut
      button(v-if="sampleDoc", v-help="'tool.paste'", @click="pasteRegions()",
        :disabled="!copied || !!busy",
        title="Paste where the pointer is  (Ctrl-V)")
        .fa.fa-paste
      button(v-if="sampleDoc", v-help="'tool.repeat'", @click="repeatRegion",
        :disabled="!picks.length || !!busy",
        title="Repeat the selected regions after themselves")
        .fa.fa-clone
      button(v-help="'tool.reverse'", @click="reverse",
        :disabled="!!busy", title="Reverse")
        .fa.fa-exchange
      button(v-help="'tool.invert'", @click="invert",
        :disabled="!!busy",
        title="Flip the phase")
        .fa.fa-adjust
      button(v-help="'tool.normalize'", @click="normalize",
        :disabled="!!busy", title="Normalize")
        .fa.fa-sliders
      button(v-help="'tool.reset'", @click="resetParams",
        :disabled="!!busy || (sampleDoc && !picks.length ? allPlain : plain)",
        title="Put every effect back to nothing")
        .fa.fa-refresh

    span.pb-rule

    //- Finding the attacks and cutting on them.  In every mode, because what a
    //- chop acts on is said by the selection and not by the tool in hand: the
    //- range where one is marked out, the selected regions where there are any,
    //- the whole document otherwise (see chopIn).
    template(v-if="sampleDoc")
      button(v-help="'tool.chopgrid'", @click="chopGrid",
        :disabled="!!busy || !snapStep", title="Chop on the grid")
        .fa.fa-th

      button(v-help="'tool.chopcues'", @click="chopCues",
        :disabled="!!busy || !cues.length", title="Chop at the transients")
        .fa.fa-scissors

      //- An action and not a toggle: it runs every time it is pressed, and
      //- nothing about it is a state to be left on (Joseph, 2026-09-22)
      button(v-help="'tool.detect'", @click="detect",
        :disabled="!!busy || !canRender", title="Detect transients")
        ActivityIcon(:size="14")

      span.pb-rule

      button(v-help="'tool.measure'", @click="measure", :disabled="!!busy",
        title="Level and root key")
        .fa.fa-info-circle

    button(v-if="paged", v-help="'tool.edit-part'", @click="editPart",
      :disabled="!shownSel || !!busy",
      title="Edit the selection: write it to a file of its own and open that")
      .fa.fa-external-link

    button(v-if="!sampleDoc", v-help="'tool.select-all'", @click="selectAll",
      :disabled="!ready || whole",
      title="Put the markers back around the whole clip")
      .fa.fa-object-group
    //- The same icon the graph's own zoom-to-fit wears (see MenuBar.snap)
    button(v-help="'tool.fit'", @click="zoomAll",
      :disabled="!ready || fitted()",
      title="Fit the view to the whole sample")
      ScanSquareIcon(:size="14")
    button(v-help="'tool.layout'",
      @click="layout = layout == 'stack' ? 'overlap' : 'stack'",
      :disabled="!ready || mono", title="Stack or overlap the channels")
      .fa(:class="layout == 'stack' ? 'fa-bars' : 'fa-minus'")

    label.we-name(:title="name") {{name}}

  //- In the view's place, which has nothing to draw until there is a document.
  //- No fraction is a decode that does not report, or a length not yet known.
  .wave-loading(v-if="loading")
    .load-label
      | {{busy}}
      template(v-if="caching")  — {{Math.round(caching * 100)}}%
    ProgressBar(v-if="!failed", :fraction="caching || null")
    .load-note(v-if="busy == 'Preparing'")
      | This file is too long to hold in memory, so it is being written to disk
      | once. Opening it again will be immediate.

  //- TWO pairs of markers, and they are different things: `sel` is the range an
  //- edit acts on and is thrown away after, `loop` is what the host plays.
  //- Nothing listens for `sel-done` -- settling a selection commits nothing.
  //-
  //- The range is the RANGE TOOL's: it is not drawn and not grabbable in any
  //- other mode, where there is nothing that acts on one (Joseph, 2026-09-22).
  SampleView(v-else, ref="view", :source="source", :marks="marks",
    :layout="layout", :regions="regions", :pick="picked", :picks="picks",
    @pick="onPick", @picks="onPicks", @menu="onMenu",
    @region-move="onRegionMove", @region-trim="onRegionTrim",
    @region-done="onRegionDone",
    :sel="ranging ? sel : null", @update:sel="onSel",
    v-help="'part.loop'",
    :playLoop="loop", @update:loop="onLoop", @loop-done="onLoopDone",
    :snapAt="snapPoint", :barFrames="bar", :barBeats="beats", @fit="zoomAll",
    v-model:view="view", ruler, editing, interactive, :gridAt="gridAt",
    :tool="tool", :shape="shape", :fades="fades",
    @cut="onCut", @hover="onHover",
    :extent="length",
    :fade-grab="tool == 'fade'", :gutter="gutter", :time-scale="timeScale",
    scale, :point="pointAt", :cues="cueAt",
    @click="onClick", @dblclick="onDblClick",
    @tool-move="onToolMove", @tool-done="onToolDone",
    @fade-drag="onFadeDrag", @fade-done="onFadeDone", @cancel="onCancel")

  ProgressDialog(ref="progress")

  //- Mounted once wanted, as the lane view's is: a menu nobody has opened is a
  //- component nobody needs (see LanesEditor)
  //- `select`, which is what PopupMenu emits.  It was `@pick` -- a name nothing
  //- emits, so the menu opened and not one command in it did anything (Joseph,
  //- 2026-09-22).  Every other host in the app binds `select`.
  PopupMenu(v-if="menuOn", ref="menu", :label="menuLabel()",
    :menu="regionMenu()", @select="onMenuPick")

  RegionEdit(v-if="editOn", ref="edit", :regions="editing()",
    :render="canRender", @apply="onRegionEdit")

  //- The one save dialog, with a control of this editor's own in its footer:
  //- how much of the clip to write.  The footer draws it and this owns what it
  //- means (see components/MediaGallery.vue).
  MediaGallery(v-if="browsing", :mode="browsing", place="sample",
    :name="saveName ?? name",
    :doc="!!sampleDoc && !bouncing", :title="bouncing ? 'Bounce' : null",
    @save="onSaveAudio", @close="closeSave")
    //- Which part of the AUDIO is written; a document is written whole
    template(v-if="!sampleDoc", #tools)
      select.we-part(v-model="savePart")
        option(value="all") Whole clip
        option(value="sel", :disabled="whole") Selection
    //- ...and a document may carry the audio it reads, so it stands alone
    template(v-else-if="!bouncing", #tools)
      label.we-carry(v-help="'part.carry'",
        title="Write the audio this document reads into the file")
        input(type="checkbox", v-model="carry")
        span Include the data

</template>


<style lang="stylus">
.wave-editor
  // `flex 1` and not the default `0 1 auto`: as a flex child this could SHRINK
  // and never grow back, so the editor came back short after the panel was
  // resized or hidden and shown again, and nothing put the height back
  // (Joseph, 2026-09-22).
  flex 1
  display flex
  flex-direction column
  min-height 0
  gap 6px
  outline none                    // focused for Ctrl-Z, not to be drawn round

  // Its own layout; the buttons on it are the bar's -- one look for every panel
  // toolbar in the app (see `.panel-bar` in src/base.styl).  This bar used to
  // have a look of its own: borderless, darker and rounder than every other,
  // so the same Open button was two different controls depending on where you
  // met it.
  // The save browser's footer control, which is this editor's and not the
  // dialog's (see components/MediaGallery.vue)
  .we-part
    background var(--field)
    border 1px solid var(--field-edge)
    border-radius 3px
    color var(--field-ink)
    font-size 12px
    padding 4px 6px

  .we-carry
    display flex
    align-items center
    gap 4px
    color var(--bar-label)
    font-size 12px
    white-space nowrap
    cursor pointer

    input
      margin 0

  .wave-tools
    gap 4px

    button
      .fa
        margin 0
        width 14px
        text-align center

        &.flip
          transform scaleX(-1)

      label
        cursor inherit
        font-size 12px

    // What the sample is called, in a space of its own before the readout:
    // it was competing with the buttons for room and read as one of them
    .we-name
      flex 1
      min-width 0
      font-size 11px
      color var(--bar-label)
      text-align right
      white-space nowrap
      overflow hidden
      text-overflow ellipsis
      padding-left 8px

    // ...and the readout hard right, so the row reads left to right and what
    // the pointer is on is where the eye ends up
    .info
      flex 1
      min-width 0
      font-family monospace
      font-size 11px
      color var(--bar-dim)
      text-align right
      white-space nowrap
      overflow hidden
      padding-left 8px

      // Unsaved work says so where the length was
      &.dirty
        color var(--dirty)

    // Icons only, and a lot of them, so they pack tighter than a labelled row
    button
      padding 3px 6px

    select.algo
      background var(--field)
      color var(--field-ink)
      border 1px solid var(--field-edge)
      border-radius 4px
      padding 4px 5px
      font-size 11px
      max-width 130px

      &:focus
        outline none
        border-color var(--focus)

  // Fills whatever the panel gives it, down to a strip still worth drawing on
  .wave-view
    flex 1
    min-height 80px
    border-radius 4px

  .wave-loading
    flex 1
    min-height 80px
    display flex
    flex-direction column
    align-items center
    justify-content center
    gap 10px
    color var(--bar-dim)
    font-size 12px
    text-align center

    .progress-bar
      width min(360px, 80%)

    .load-label
      color var(--bar-ink)
      font-size 13px
</style>
