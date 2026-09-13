<script>
import {markRaw}              from 'vue'
import WaveView               from '../ui/WaveView.vue'
import ProgressDialog         from './ProgressDialog.vue'
import ExportDialog            from './ExportDialog.vue'
import previewURL              from '../engine/WavePreview.js?worker&url'
import FFT                     from '../algo/FFT.js'
import registry, {format}    from '../engine/MediaRegistry.js'
import WaveDoc, {copyOf, isShared} from '../algo/WaveDoc.js'
import * as edit              from '../algo/waveEdit.js'
import * as pieceEdit         from '../algo/pieceEdit.js'
import {formats, encodeStream} from '../engine/encode.js'
import {ChannelSource, clampView, clock} from '../ui/waveSource.js'
import {openPagedClip}    from '../ui/clipSource.js'
import {cacheOf, blobOf, clipSeconds} from '../engine/WaveCache.js'
import {streamPieces, streamChans}   from '../engine/waveStream.js'
import {fileSink, mediaSink}         from '../engine/sink.js'
import PagedDoc  from '../engine/PagedDoc.js'
import openSource from '../engine/audioSource.js'
import editorKeys from '../ui/editorKeys.js'
import PanelFile  from '../ui/PanelFile.vue'
import PanelSteps from '../ui/PanelSteps.vue'
import feederURL from '../engine/WaveFeeder.js?worker&url'
import RingBuffer from '../engine/RingBuffer.js'
import {RING}     from '../engine/waveBlock.js'
import {DEFAULTS, ALGOS, paramsOf, trimParams, applyParams, renderParams,
  levelAt, isDefault, curveFor} from '../algo/waveParams.js'

// The library's sample editor: a WaveDoc with a transport, a toolbar and a way
// out to a file or back to the library.  The waveform itself is WaveView, which
// the Sampler's own plot draws with too.
//
// Nothing here writes over what was opened.  An edit lives in the document
// until it is saved, and saving asks for a name -- so the way to lose an
// original is to type its name back, which the registry asks about again.
//
// Decoding costs rate * channels * 4 bytes a second: a gigabyte and a half an
// hour, and sixteen for twelve hours, which is not a thing a tab holds.  So
// past MEM_SECONDS the clip is not decoded into memory at all.  It is paged
// onto disk once (see WaveCache) and read back as the view and the transport
// ask for it -- drawn from an envelope, played out of a ring a worker fills.
//
// It is still edited: the document becomes a list of extents over those pages
// rather than a buffer, so a cut is bookkeeping and undo carries pieces (see
// PagedDoc, pieceEdit.js).  What is given up is the tools that resynthesise --
// a stretch, a pitch shift -- because those have to produce samples, and there
// is nowhere for twelve hours of new samples to go.
const MEM_SECONDS = 30 * 60

const FMT_KEY = 'recExportFormat'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// How far the pointer travels for one unit of each tool, and on which axis.
// Negative because up is louder, higher and steeper, and up is -y.
// How far the pointer travels for one unit of each tool, and on which axis.
// Negative because up is louder, higher and steeper, and up is -y.
//
// Every one of these SETS a value rather than adding an edit.  Dragging a
// stretch to 2x and back to 1x leaves the sample as it started, because there
// was never a 2x baked into anything -- there is one stretch and it is now 1
// (see algo/waveParams.js).
// The fade is not here: it is dragged by its own handles on the curve rather
// than by pushing the pointer around (see WaveView.fadeKnobs).
const TOOLS = {
  gain:    {axis: 'y', per:  -3},     // px per dB
  stretch: {axis: 'x', per: 250},     // px per doubling of the length
  pitch:   {axis: 'y', per: -14},     // px per semitone
}

const STRETCH = {min: 1 / 8, max: 8}

// Tools whose preview cannot be a multiplier, so they have to be rendered
const SLOW = new Set(['stretch', 'pitch'])


export default {
  name: 'WaveEditor',
  mixins: [editorKeys],
  components: {WaveView, ProgressDialog, ExportDialog, PanelFile,
    PanelSteps},

  // Whoever owns the scope owns the stack, and reporting to a host is exactly
  // that: the samples here are the host's buffer and what is made here is a
  // description of what to do to it, so its stack is the one the buttons and
  // Ctrl-Z step (see ui/WaveformPlot.vue and ui/editHost.js).
  inject: {editHost: {default: null}},

  props: {
    // Audio to open, by uri: {name, sec, uri}
    clip:   {type: Object, default: null},
    // ...or audio already in hand, which the host owns: {name, chans, rate}.
    // A Sampler's buffer is its base with its edit list replayed onto it, so
    // the host is the one that can change it -- this reports what was done and
    // waits to be handed the result (see WaveformPlot).
    audio:  {type: Object, default: null},
    // What the host has those values set to, where it keeps them itself
    values: {type: Object, default: null},
    report: {type: Boolean, default: false},
  },

  emits: ['msg', 'edit', 'params', 'browse'],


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
      // (see WaveDoc.setParams); a drag moves them and nothing accumulates.
      params:  {...DEFAULTS},
      // What `out` was actually derived with.  Usually `params`, but during a
      // stretch or a shift the vocoder has been run on the drag's values and
      // the samples are ahead of what is committed.
      shown:   {...DEFAULTS},
      view:    null,           // {start, end} in samples; null is all of it
      sel:     null,           // {start, end} in samples, ordered
      pos:     0,              // playhead, in samples
      playing: false,
      loop:    false,
      only:    false,          // playback kept inside the selection
      layout:  'stack',
      note:    '',             // what the last measurement said
      tool:    'select',       // select, fade, gain, stretch, pitch
      pending: null,           // where a drag has the values, mid-gesture
      dragFade: '',            // ...and which fade handle is being dragged
      fmts:    [],
      fmt:     localStorage.getItem(FMT_KEY) || 'aac',
      busy:    '',
      // The clip is on disk rather than in memory: {store, key}.  Everything
      // that differs between the two modes keys off this being set.
      paged:   null,
      caching: 0,             // ...and how far an import has got, 0..1
    }
  },


  computed: {
    length()  {return this.stat.length},
    dirty()   {return this.stat.dirty},

    // The host's stack where there is one, the document's own otherwise.  With
    // a host the document is never edited at all -- every op is reported rather
    // than applied -- so its stack stands empty and these read dead.
    canUndo()  {return this.editHost?.hostUndoable ?? this.stat.canUndo},
    canRedo()  {return this.editHost?.hostRedoable ?? this.stat.canRedo},
    undoDesc() {return this.editHost?.hostUndoDesc ?? this.stat.undoDesc},
    redoDesc() {return this.editHost?.hostRedoDesc ?? this.stat.redoDesc},

    // Fixed for the life of the document, so this one can be read off it
    rate()    {return this.doc?.rate ?? 48000},
    name()    {return this.audio?.name ?? this.clip?.name ?? 'sample'},

    // A paged clip is edited by describing it, so cuts, trims and levels are
    // all there.  What is not is anything that has to RENDER samples -- a
    // stretch, a pitch shift -- for a clip whose samples are on disk.
    canRender() {return !this.paged},
    ready()     {return !!this.doc},

    // Paste is the one edit that cannot be described, only carried -- so it is
    // not something a host keeping a list of descriptions can be handed
    // Nothing set: no fade, no gain, no shift, no stretch
    plain() {return isDefault(this.params)},


    // The project's own headroom trim, as a level.  Everything the engine plays
    // leaves through it (see outputStage), and a preview that skipped it would
    // come back some 9dB hotter than the same sample in a patch -- which is
    // exactly the level you are listening to it to judge.
    headroom() {return Math.pow(10, (this.$root.headroom ?? 0) / 20)},

    mono() {return (this.doc?.channels ?? 1) < 2},
    algos() {return ALGOS},


    // The playhead is the only thing over the wave that is not the selection
    marks() {return [{at: this.pos, color: '#fff'}]},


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
    // screen already has the stretch in it
    timeScale() {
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
      const to = 1 / (this.params.stretch || 1)
      const {start, end} = this.region

      return [Math.round(start * to), Math.round(end * to)]
    },


    // What plays: the selection when playback is held to it, the whole clip
    // otherwise.  A loop comes back to the START of this, not to wherever the
    // playhead happened to be when play was pressed -- going round from the
    // middle to the end for ever is not a loop of anything.
    region() {
      return this.only && this.sel && !this.whole
        ? {start: this.sel.start, end: this.sel.end}
        : {start: 0, end: this.length}
    },


    // Whether the markers are around the whole clip, which is what the labels
    // and the range-only buttons key off
    whole() {
      return !this.sel || (this.sel.start <= 0 && this.length <= this.sel.end)
    },


    // What an edit acts on: the selection, or all of it where there is none.
    // Every op reads this, so "Normalize" with nothing selected normalizing
    // the whole clip is one rule and not twelve.
    range() {return this.sel ?? {start: 0, end: this.length}},


    // What a tool is set to right now, in its own units
    toolNote() {
      const p = this.pending ?? this.params

      if (this.dragFade) {
        const f = p[this.dragFade.startsWith('in') ? 'fadeIn' : 'fadeOut']

        return `fade ${this.dragFade.startsWith('in') ? 'in' : 'out'} ` +
          `${(f.len / this.rate).toFixed(3)}s, curve ${f.curve.toFixed(2)}` +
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
    // rendered and put on at playback (see waveParams.levelAt), so this is the
    // whole of them rather than a change on top of something already applied.
    // Nothing is divided out, so nothing can blow up where a fade reaches zero.
    shape() {
      const p   = this.pending ?? this.params
      const len = this.length

      if (isDefault(p)) return null

      return s => levelAt(s, len, p)
    },


    selInfo() {
      if (this.note) return this.note
      if (!this.sel) return `${clock(this.length / this.rate)} total`

      const len = (this.sel.end - this.sel.start) / this.rate

      return `${clock(this.sel.start / this.rate)} – ` +
        `${clock(this.sel.end / this.rate)}  (${len.toFixed(3)}s)`
    },
  },


  watch: {
    // The host re-derived it -- an edit landed, or an undo took one back
    audio() {this.load()},


    // Where a loop goes round is the one thing that can change under a source
    // that is already playing: the points are moved and the next lap uses them,
    // so dragging a selection while looping neither stutters nor keeps looping
    // what it used to be.
    region: {deep: true, handler() {this.sendValues()}},
  },


  created() {
    this.deriving = false   // a live render is running
    this.tookMs   = 0       // ...and how long the last one took
    this.turn     = 0       // which run of the transport is the current one
  },


  async mounted() {
    await this.load()
  },


  beforeUnmount() {
    this.stop()
    this.feed?.postMessage({close: true})
    this.feed?.terminate()
    this.ctx?.close()
  },


  methods: {
    // What this browser can encode depends on the clip: ask about the rate and
    // channel count actually being exported, not a guess.
    async pickFormats(rate, channels) {
      this.fmts = await formats(rate, channels)
      if (!this.fmts.some(f => f.id == this.fmt)) this.fmt = this.fmts[0].id
    },


    async load() {
      // Handed over already decoded, by a host that owns it
      if (this.audio) {
        const {chans, rate} = this.audio
        this.take(chans.map(copyOf), rate)

        return this.pickFormats(rate, chans.length)
      }

      this.busy = 'Reading'

      try {
        const blob = await blobOf(this.clip.uri)

        // Asked of the file rather than of the library: a recording knows how
        // long it is and a sample file does not say, and the difference
        // between those two matters here more than anywhere else
        if (MEM_SECONDS < await this.seconds(this.clip.uri))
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

        await this.pickFormats(buf.sampleRate, buf.numberOfChannels)

      } catch (e) {
        this.busy = `Could not decode this clip: ${e.message}`
      }
    },


    // How long the clip really is, read off the container rather than taken
    // from what the library recorded (see WaveCache.clipSeconds, which the
    // Sampler decides the same question with).  A container nothing here can
    // read answers zero, and falls back to what was recorded.
    async seconds(uri) {
      return await clipSeconds(uri) || this.clip?.sec || 0
    },


    // The clip stays on disk.  Building the cache is the long part -- twelve
    // hours to decode and gigabytes to write -- so it is only done once and
    // the next open of the same clip finds it already there.
    async openPaged() {
      const uri = this.clip.uri

      try {
        const {store} = await cacheOf(uri)

        this.busy = store ? '' : 'Preparing'

        // The same open a component's plot does, so the cache and the source
        // are built one way (see ui/clipSource.js)
        const {key, store: held, doc, source} = await openPagedClip(uri,
          {params: this.values, onProgress: p => this.caching = p,
            onReady: () => this.$refs.view?.draw()})

        this.caching = 0
        this.paged   = markRaw({key, store: held})
        this.doc     = markRaw(doc)
        this.source  = markRaw(source)

        this.sel  = {start: 0, end: this.doc.length}
        this.busy = ''
        this.refresh()

        await this.pickFormats(held.rate, held.channels)

      } catch (e) {
        this.caching = 0
        this.busy = `Could not open this clip: ${e.message}`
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

      this.feed.postMessage({open: {key: this.paged.key, ring: this.ring,
        pieces: this.doc.plain}})

      return this.feed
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

      this.doc = markRaw(new WaveDoc(chans, rate, paramsOf(this.values)))
      this.sel = sel
      this.refresh()
      this.view = view && clampView(view.start, view.end, this.source)
      this.resume(was)
    },


    // The peak pyramid is rebuilt from the document as it now stands.  Raw:
    // proxying megabytes of typed arrays behind plain ones would put a reactive
    // get in the middle of every column the view draws.
    refresh() {
      const doc = this.doc

      // `doc` is the base with its destructive edits in it; the values are put
      // on top here, every time, from that same base.  That is what makes them
      // moveable rather than cumulative.
      this.params = paramsOf(doc.params)

      // A paged document holds no samples, so there is nothing to render and
      // nothing to rebuild: what changed is the list, and the view reads that
      // through the source it already has (see PagedSource)
      if (!this.paged)
        this.hold(renderParams(doc.chans, doc.rate, this.params), this.params)

      this.stat = {length: this.paged ? doc.length : this.out[0].length,
        dirty: doc.dirty, canUndo: doc.canUndo, canRedo: doc.canRedo,
        undoDesc: doc.undoDesc ?? '', redoDesc: doc.redoDesc ?? ''}

      // An edit that shortened the clip can leave both of these off the end
      if (this.view) this.view = clampView(this.view.start, this.view.end,
        this.source)

      // There is always a selection, and so always a start and an end marker.
      // Nothing to grab is nothing to see: an editor that shows its range only
      // after you have managed to drag one out gives you no way in.
      const start = Math.min(this.sel?.start ?? 0, this.length)
      const end   = Math.min(this.sel?.end ?? this.length, this.length)

      this.sel = end <= start ? {start: 0, end: this.length} : {start, end}
      this.pos = Math.min(this.pos, this.length)

      if (this.paged) this.$refs.view?.draw()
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
    // audio it is about to play (see WavePlayer.seek).
    held() {
      return this.playing ? {pos: this.pos, len: this.length} : null
    },


    // The edited list, and where the transport should pick up in it.  The run
    // goes with it: what is already in the ring is audio from a clip that no
    // longer reads that way, and the worklet drops it as it comes past.
    sendPieces(at = this.pos) {
      if (!this.feed) return

      const turn = ++this.turn
      const {start, end} = this.region

      this.feed.postMessage({pieces: this.doc.plain, seek: Math.round(at),
        run: turn, region: [start, end], loop: this.loop})
      this.wave?.port.postMessage({run: turn, turn})
    },


    // A stretch moves where every position is, so the playhead is carried by
    // the same ratio the clip's length moved -- landing on the same part of the
    // sound rather than the same sample number.
    resume(was) {
      if (this.paged) {
        this.pos = clamp(was?.pos ?? this.pos, 0, this.length)
        this.sendPieces()

        return
      }

      if (!was || !this.wave) return

      const scale = was.len ? this.length / was.len : 1
      const at    = clamp(was.pos * scale, 0, this.length)
      const to    = 1 / (this.params.stretch || 1)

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
    // the samples it produced.  That is what a Sampler keeps and replays onto
    // its base (see waveEdit.compile), and it is what the undo entry says here.
    run(desc) {
      // Only the stretch changes the length, so undoing it is all it takes to
      // get from what is on screen back to where the base keeps its samples
      const to  = 1 / (this.params.stretch || 1)
      const {start, end} = this.range
      const full = {at: Math.round(start * to),
        len: Math.round((end - start) * to), ...desc}

      if (this.report) return this.$emit('edit', full)

      // Same descriptions, two documents: one rewrites samples, the other
      // rewrites the list of extents over them (see pieceEdit.js)
      this.apply(this.paged
        ? pieceEdit.compile(this.doc, full, {level: this.doc.level(
          this.source?.levels)})
        : edit.compile(this.doc, full), full.op)
    },


    silence()   {this.run({op: 'silence'})},
    reverse()   {this.run({op: 'reverse'})},
    invert()    {this.run({op: 'invert'})},
    normalize() {this.run({op: 'normalize'})},


    del() {
      this.run({op: 'delete'})
      this.sel = null
    },


    trim() {
      if (!this.sel) return this.$emit('msg', 'Select what to keep first')

      this.run({op: 'trim'})
      this.sel  = null
      this.view = null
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
      this.tool     = this.tool == name ? 'select' : name
      this.pending  = null
      this.dragFrom = null
      this.note     = ''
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
    // stacked (see algo/waveParams.js).
    onFadeDrag({knob, at, gain}) {
      const was = this.dragFrom ??= paramsOf(this.params)
      const key = knob.startsWith('in') ? 'fadeIn' : 'fadeOut'
      const p   = paramsOf(was)

      p[key] = knob.endsWith('end')
        ? {...was[key],
          len: clamp(Math.round(key == 'fadeIn' ? at : this.length - at),
            0, this.length)}
        : {...was[key], curve: curveFor(0.5, gain)}

      this.dragFade = knob
      this.pending  = p
      this.note     = this.toolNote
      this.liveGain()
    },


    onFadeDone() {
      const p = this.pending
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

      // The gain node is NOT reset.  It carries the committed gain and fade as
      // well as the drag's -- they are held out of the rendered samples on
      // purpose (see waveParams.levelAt) -- and at this moment those are the
      // same values, so leaving it alone is what makes the commit silent.
      // Snapping it to unity was a step in the signal, on every release.
      if (this.report) return this.$emit('params', trimParams(next))

      this.doc.do({op: 'params', params: next}, desc)
      this.refresh()

      // The worklet is NOT re-sent.  It holds the base clip and applies these
      // itself, and the drag has been posting them all along -- handing it the
      // same audio again would only make it re-seek and prime, which is a
      // discontinuity, which is the click on letting go of a stretch.
      this.sendValues()
    },


    // Back to untouched, which is one move and not an unwinding
    resetParams() {this.setParams(DEFAULTS)},


    setAlgo(algo) {
      if (algo != this.params.algo) this.setParams({...this.params, algo}, algo)
    },


    // --- Measuring -----------------------------------------------------------
    measure() {
      const {start, end} = this.range

      // A paged clip's samples are on disk, so its level comes off the
      // envelope and there is no pitch detection to run over twelve hours
      if (this.paged) {
        const peak = pieceEdit.peakOf(this.doc, start, end - start,
          this.doc.level(this.source?.levels))

        this.note = `peak ${pieceEdit.dbOf(peak).toFixed(1)}dB ` +
          '(from the envelope)'

        return
      }

      const {peak, rms}  = edit.peakRMS(this.doc, start, end - start)
      const root = edit.rootKey(this.doc, start, end - start)

      this.note = `peak ${edit.dbOf(peak).toFixed(1)}dB · ` +
        `RMS ${edit.dbOf(rms).toFixed(1)}dB · ` +
        (root ? `root ${this.noteName(root.note)} ` +
          `${0 <= root.cents ? '+' : ''}${root.cents}c` : 'no pitch found')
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
        this.source)
    },


    zoomAll()   {this.view = null},
    selectAll() {this.sel = {start: 0, end: this.length}},


    // --- Playing -------------------------------------------------------------
    // Playback is a worklet holding the clip, not a source node playing a
    // rendered copy of it (see engine/WavePreview.js).  That is what makes a
    // stretch or a shift live: the value is posted and the next frame is
    // already at it, with nothing rendered and no join to hide.
    //
    // Gain and fades stay on this side, on a gain node after the worklet --
    // they are one multiplier per sample and cost nothing here (see
    // waveParams.levelAt).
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
      // the worklet does it (see WavePreview).
      this.gain = ctx.createGain()
      this.gain.connect(ctx.destination)

      // The vocoder builds an FFT, and a worklet cannot fetch its own wasm --
      // it is compiled here and handed over, as the engine does (see
      // AudioEngine, AudioProcessor)
      this.wave = new AudioWorkletNode(ctx, 'wave-preview',
        {numberOfInputs: 0, outputChannelCount: [2],
          processorOptions: {fftWASM: await FFT.load()}})
      this.wave.connect(this.gain)
      this.wave.port.onmessage = e => this.onPos(e.data)

      // A paged clip is not handed over, it is pointed at: the worklet pops
      // blocks a worker has read ahead of it (see WaveFeed)
      if (this.paged) {
        this.feeder()
        this.wave.port.postMessage(
          {ring: {buffer: this.ring, channels: this.paged.store.channels}})
      }

      return this.wave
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
    // An edit REPLACES a channel array (see WaveDoc.splice), so the worklet is
    // sent the new ones and never sees a half-written one.  Where there is no
    // cross-origin isolation there is nothing to share: copies, transferred.
    sendClip(node, at) {
      const chans = isShared(this.doc.chans[0])
        ? this.doc.chans : this.doc.chans.map(ch => ch.slice())
      const bufs  = chans.map(ch => ch.buffer)

      node.port.postMessage(
        {buffer: {chans: bufs, rate: this.rate, region: this.sourceRegion, at}},
        isShared(chans[0]) ? [] : bufs)
    },


    // What the worklet is set to.  Not `values` -- that is the prop the host
    // hands its own settings in on, and a method of the same name shadows it.
    liveValues() {
      const p = this.pending ?? this.params

      return {stretch: p.stretch, pitch: p.pitch, algo: p.algo,
        loop: this.loop}
    },


    // Posted rather than rendered: this is the whole of what makes a drag
    // audible as it happens
    sendValues() {
      if (this.paged) {
        const {start, end} = this.region

        return this.feed?.postMessage({region: [start, end], loop: this.loop})
      }

      if (!this.wave) return

      this.wave.port.postMessage({values: this.liveValues()})
      this.wave.port.postMessage({region: this.sourceRegion})
    },


    // Follows the drag, smoothed so it does not zip
    liveGain(now = false) {
      if (!this.gain) return

      const p  = this.pending ?? this.params
      const at = levelAt(this.pos, this.length, p) * this.headroom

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
      // than heard (see waveBlock.js)
      if (this.paged) {
        this.feed.postMessage({region: [start, end], loop: this.loop,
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
    // when the audio it is gating actually stops (see WavePreview).
    stop() {
      this.playing = false
      this.turn++
      this.wave?.port.postMessage({playing: false})
    },


    // Both take effect on the next frame the worklet asks for, so neither
    // interrupts what is sounding
    toggleLoop() {
      this.loop = !this.loop
      this.sendValues()
    },


    toggleOnly() {
      this.only = !this.only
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

      if (choice == 'save') return !!await this.saveAudio()

      return choice == 'discard'
    },


    // --- Saving --------------------------------------------------------------
    // What leaves the editor is what you hear: the base, its edits, and the
    // values on top.  A .wav cannot carry a fade or a stretch as a value, so
    // saving and exporting are the two places they get baked in.
    //
    // Nothing is assembled.  A paged clip is decoded again from the original
    // file, one piece at a time and at full resolution -- the pages are int16
    // and this is what a Sampler will end up playing (see waveStream).  A clip
    // held in memory is handed out in slices of what is already there.
    //
    // The gain and the fades go on HERE, over the clip's own timeline: they
    // are held out of the rendered samples on purpose (see levelAt), and this
    // is one of the two places they have to be made real.
    async *outFor(from, to) {
      const p    = paramsOf(this.params)
      const len  = this.length
      const flat = isDefault(p)

      const src = this.paged
        ? streamPieces(await openSource(await blobOf(this.clip.uri)),
          this.doc.store, this.doc, from, to)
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


    setFormat(fmt) {
      this.fmt = fmt
      localStorage.setItem(FMT_KEY, fmt)
    },


    // Into the user's library rather than out to a file.  Always a WAV: that is
    // the only thing the sample kind holds, and what everything loading one
    // expects to read (see MediaRegistry.KINDS).
    //
    // A range, because export can ask for one -- but the toolbar's own Save
    // hands over the whole clip.  An edit that saved only what happened to be
    // selected would be a trap.
    async saveToLibrary(name, from = 0, to = this.length) {
      if (to <= from || !name) return null

      const path = name.endsWith('.wav') ? name : `${name}.wav`

      if (registry.confirm && await registry.exists('sample', path) &&
        !await registry.confirm('sample', path)) return null

      try {
        this.busy = 'Encoding'

        // Written in chunks as it is encoded, the way a recording is: a twelve
        // hour wav is eight gigabytes and there is no Blob to be made of it.
        // `sec` is what the panel checks before it decodes one of these again.
        const sink = mediaSink('sample', path, {mime: 'audio/wav',
          sec: (to - from) / this.rate})

        await encodeStream('wav', this.outFor(from, to), this.rate,
          this.doc.channels, sink, {frames: to - from})

        this.busy = ''
        this.doc.markSaved()
        this.refresh()                   // ...which is what clears `dirty`
        this.$emit('msg', `Saved ${path}`)

        return format('user', 'sample', path)

      } catch (e) {
        this.busy = ''
        this.$emit('msg', `Could not save: ${e.message}`)

        return null
      }
    },


    // One dialog for both: where it goes, how much of it, and what to call it.
    // Returns the library uri where it went there, so a caller waiting to find
    // out whether the work was kept can tell.
    async saveAudio() {
      const got = await this.$refs.exportDlg.open({fmts: this.fmts,
        fmt: this.fmt, hasSel: !this.whole, name: this.name})
      if (!got) return null

      const {start, end} = got.whole ? {start: 0, end: this.length} : this.sel

      if (got.dest == 'lib') return this.saveToLibrary(got.name, start, end)

      this.setFormat(got.fmt)
      await this.toFile(got.fmt, start, end)

      return null
    },


    // The picker has to come first: it needs the click's user gesture, which an
    // encode long enough to matter would have spent.
    async toFile(id, start, end) {
      const fmt = this.fmts.find(f => f.id == id) ?? this.fmts[0]
      if (end <= start) return this.$emit('msg', 'Nothing to export')

      const prog = this.$refs.progress
      let open   = false

      try {
        const file = await window.showSaveFilePicker({
          suggestedName: `${this.name}.${fmt.ext}`,
          types: [{description: 'Audio',
            accept: {[fmt.mime]: [`.${fmt.ext}`]}}],
        })

        this.busy = 'Encoding'

        const secs = (end - start) / this.rate

        prog.open(`Writing ${clock(secs, false)} as ${fmt.label}`)
        open = true

        // Straight into the file as it is made: nothing is assembled here and
        // nothing is held, so how long the export runs to is only how long it
        // takes (see encodeStream)
        const sink = fileSink(file)

        await encodeStream(fmt.id, this.outFor(start, end), this.rate,
          this.doc.channels, sink, {frames: end - start,
            onProgress: p => prog.set(p),
            stopped:    () => prog.stopped(),
          })

        open = false
        prog.close()

        this.busy = ''
        this.$emit('msg', `Exported ${(sink.size / 1e6).toFixed(1)}MB ` +
          `as ${fmt.label}`)

      } catch (e) {
        this.busy = ''
        if (open) prog.close()
        if (e.name == 'AbortError') this.$emit('msg', 'Export cancelled')
        else this.$emit('msg', `Export failed: ${e.message}`)
      }
    },
  }
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the CLIP's stack while the editor is being worked
//- in.  Without it Ctrl-Z here undid the patch behind the panel, which is not
//- what the editor in front of you should do (see ui/editorKeys.js).
.wave-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  //- One row, in the order the work happens: Open and Save, then Undo and Redo
  //- -- the run every panel toolbar opens with (see ui/PanelFile.vue) -- then
  //- what is playing, the tool in hand, what that tool acts on, and where it is
  //- going.  The readout takes what is left, on the right.
  .wave-tools.panel-bar(v-help)
    PanelFile(:open="report", openTitle="Load a sample from the library",
      saveTitle="Save to the library, or export a file",
      :openOff="!!busy", :saveOff="!ready || !!busy",
      @open="$emit('browse')", @save="saveAudio")
    //- Whichever stack this editor's edits are going on, which Ctrl-Z reaches
    //- from the keyboard too.  There were no buttons for it at all: `canUndo`
    //- and `undoDesc` were computed and nothing drew them.
    PanelSteps(:undoable="canUndo && !busy", :redoable="canRedo && !busy",
      :undoDesc="undoDesc", :redoDesc="redoDesc",
      @undo="hostUndo", @redo="hostRedo")

    span.pb-rule

    button(v-help="'tool.play'", @click="playing ? stop() : play()",
      :disabled="!ready", :title="playing ? 'Stop' : 'Play from the playhead'")
      .fa(:class="playing ? 'fa-stop' : 'fa-play'")
    button(v-help="'tool.loop'", @click="toggleLoop", :class="{on: loop}",
      :disabled="!ready", title="Loop what is playing")
      .fa.fa-repeat
    button(v-help="'tool.only'", @click="toggleOnly", :class="{on: only}",
      :disabled="!ready || whole", title="Play only the selection")
      .fa.fa-compress

    span.pb-rule

    //- The five tools.  Select is where the pointer is unless one of the
    //- others has taken it; the fade shows its curve either way.
    button(v-help="'tool.select'", @click="armTool('select')",
      :class="{on: tool == 'select'}",
      :disabled="!!busy", title="Select a range")
      .fa.fa-i-cursor
    button(v-help="'tool.fade'", @click="armTool('fade')",
      :class="{on: tool == 'fade'}", :disabled="!!busy",
      title="Fades — drag an end for its length, a middle to bend the curve")
      .fa.fa-sort-amount-asc
    button(v-help="'tool.gain'", @click="armTool('gain')",
      :class="{on: tool == 'gain'}",
      :disabled="!!busy", title="Gain — drag the wave up or down")
      .fa.fa-arrows-v
    button(v-help="'tool.pitch'", @click="armTool('pitch')",
      :class="{on: tool == 'pitch'}", :disabled="!!busy || !canRender",
      title="Pitch shift — drag the wave up or down")
      .fa.fa-music
    button(v-help="'tool.stretch'", @click="armTool('stretch')",
      :class="{on: tool == 'stretch'}", :disabled="!!busy || !canRender",
      title="Time stretch — drag the wave sideways")
      .fa.fa-arrows-h

    //- How a stretch is worked out.  A native select: nothing here needs a
    //- teleported popup.
    select.algo(v-help="'part.algo'", :value="params.algo",
      :disabled="!!busy || !canRender",
      title="How a stretch is worked out",
      @change="setAlgo($event.target.value)")
      option(v-for="a in algos", :key="a.id", :value="a.id") {{a.label}}

    span.pb-rule

    button(v-help="'tool.del'", @click="del", :disabled="!!busy",
      title="Delete")
      .fa.fa-eraser
    button(v-help="'tool.trim'", @click="trim", :disabled="whole || !!busy",
      title="Trim to the selection")
      .fa.fa-crop
    button(v-help="'tool.silence'", @click="silence", :disabled="!!busy",
      title="Silence")
      .fa.fa-minus-square-o
    button(v-help="'tool.reverse'", @click="reverse", :disabled="!!busy",
      title="Reverse")
      .fa.fa-exchange
    button(v-help="'tool.invert'", @click="invert", :disabled="!!busy",
      title="Flip the phase of the selection")
      .fa.fa-adjust
    button(v-help="'tool.normalize'", @click="normalize", :disabled="!!busy",
      title="Normalize")
      .fa.fa-sliders
    button(v-help="'tool.reset'", @click="resetParams",
      :disabled="!!busy || plain",
      title="Put the fades, gain, pitch and stretch back to nothing")
      .fa.fa-refresh

    span.pb-rule

    button(v-help="'tool.select-all'", @click="selectAll",
      :disabled="!ready || whole",
      title="Put the markers back around the whole clip")
      .fa.fa-object-group
    button(v-help="'tool.layout'",
      @click="layout = layout == 'stack' ? 'overlap' : 'stack'",
      :disabled="!ready || mono", title="Stack or overlap the channels")
      .fa(:class="layout == 'stack' ? 'fa-bars' : 'fa-minus'")
    button(v-help="'tool.measure'", @click="measure", :disabled="!!busy",
      title="Level and root key of what is selected")
      .fa.fa-info-circle


    span.info(v-help="'part.info'", :class="{dirty}") {{busy || selInfo}}

  .too-long(v-if="caching")
    | Preparing {{name}} — {{Math.round(caching * 100)}}%
    br
    | It is too long to hold in memory, so it is being written to disk once.
    | Opening it again will be immediate.

  WaveView(v-else, ref="view", :source="source", :marks="marks",
    :layout="layout",
    v-model:sel="sel", v-model:view="view", ruler, grid, zoom, interactive,
    :tool="tool == 'select' ? '' : tool", :shape="shape", :fades="fades",
    :fade-grab="tool == 'fade'", :gutter="gutter", :time-scale="timeScale",
    @click="onClick", @dblclick="onDblClick",
    @tool-move="onToolMove", @tool-done="onToolDone",
    @fade-drag="onFadeDrag", @fade-done="onFadeDone", @cancel="onCancel")

  ProgressDialog(ref="progress")
  ExportDialog(ref="exportDlg")
</template>


<style lang="stylus">
.wave-editor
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

    // Takes what the buttons leave and sits hard right, so the row reads
    // left to right and the readout is where the eye ends up
    .info
      flex 1
      font-family monospace
      font-size 11px
      color #888
      text-align right
      white-space nowrap
      overflow hidden
      padding-left 8px

      // Unsaved work says so where the length was
      &.dirty
        color #d5b45c

    // Icons only, and a lot of them, so they pack tighter than a labelled row
    button
      padding 3px 6px

    select.algo
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      border-radius 4px
      padding 4px 5px
      font-size 11px
      max-width 130px

      &:focus
        outline none
        border-color #4a9eff

  // Fills whatever the panel gives it, down to a strip still worth drawing on
  .wave-view
    flex 1
    min-height 80px
    border-radius 4px

  .too-long
    padding 20px
    color #888
    font-size 12px
    text-align center
</style>
