<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}         from '../ui/Canvas.js'
import drawWaveTable  from '../ui/WaveTableView.js'
import preview        from '../engine/mediaPreview.js'
import * as player    from '../engine/mediaAudio.js'
import {KINDS, parse, isSampleDoc} from '../engine/MediaRegistry.js'
import {clipFrom} from '../engine/kinds/index.js'
import {barBeats}     from '../engine/MusicalTime.js'
import {uiForMedia, clipSpec, drawClip}    from '../ui/kinds/index.js'
import {PHOSPHOR, hotColor} from '../ui/voiceColor.js'
import T              from '../ui/theme.js'
import {paintStrips} from '../ui/lanes/lanePaint.js'
import {sizeText, secText} from '../engine/mediaTree.js'
import {drawAlgo}     from '../ui/pm6Algo.js'
import {paintPreset}  from '../ui/nesView.js'
import {renderNote}   from '../engine/nesAudition.js'


// What a media item looks like: a canvas for the kinds that draw as something,
// a fact sheet for the ones that don't.  Loading is keyed on the uri, so a
// selection that moves on while a decode is in flight discards it.
//
// A library component is not media and is not shown here -- previewing one
// means rendering the component itself, which is the panel's job.
export default {
  name: 'MediaPreview',
  mixins: [rescaling()],


  props: {
    item:   {type: Object,  default: null},
    // What to draw where there is no file to read -- a bank held inline --
    // as a file's would be read: `{data, clip}` (see ui/nesBank.bankView)
    given:  {type: Object,  default: null},
    // Which of a file's items, where it holds several: a bank's (see
    // engine/wavetableFile.js)
    index:  {type: Number,  default: 0},
    folder: {type: String,  default: ''},     // shown when out of its own folder
    // Gallery tiles: decode only once scrolled into view, so opening a folder
    // of 200 tables costs nothing until they are looked at
    lazy:   {type: Boolean, default: false},
    // Offer to play what can be played.  Not on a gallery tile: four hundred
    // play buttons is not a transport.
    transport: {type: Boolean, default: false},
    // Say how big it is.  Not on a gallery tile: the browser's list is where
    // the sizes are, a column of them rather than one per picture.
    sized:  {type: Boolean, default: true},
  },


  data() {
    // `clip` is the file as a LANE would hold it, for a kind a lane can hold --
    // which is then drawn exactly as the lane draws it (see ui/kinds/index.drawClip)
    // `bank` is which of a file's NES presets is on show and plays
    return {data: null, clip: null, error: null, loading: false, seen: false,
      playing: false, pos: 0, bank: 0}
  },


  watch: {
    'item.uri': {immediate: true, handler() {
      this.stopPlay()
      this.bank = 0
      this.load()
    }},
    given() {this.load()},
    index() {this.load()},
    bank() {this.draw()},
    data() {this.$nextTick(() => this.draw())},
    // ...and again when what the clip is drawn FROM arrives: a sample's picture
    // is fetched on first sight (see SampleUI.clipArt)
    spec() {this.$nextTick(() => this.draw())},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$el)

    // The load is gated on `seen`, and the immediate watcher above has already
    // run and found it false -- so becoming seen is what asks for the item.
    // Mounted with one already selected is the normal case now that the panel
    // builds this only for what it shows.
    if (!this.lazy) {
      this.seen = true
      return this.load()
    }

    this.io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      this.io.disconnect()
      this.seen = true
      this.load()
    }, {root: this.$el.closest('.scroller'), rootMargin: '120px'})

    this.io.observe(this.$el)
  },


  unmounted() {
    this.ro?.disconnect()
    this.io?.disconnect()
    this.stopPlay()
  },


  computed: {
    kindLabel() {return KINDS[this.item?.kind]?.label ?? this.item?.kind},
    audio()     {return this.data?.type == 'wave'},

    // The name as the file has it.  A recording's path carries no extension,
    // which is kept beside it (see RecordingStore).
    fileName() {
      const {name, meta} = this.item
      return meta?.ext && !name.endsWith(`.${meta.ext}`)
        ? `${name}.${meta.ext}` : name
    },


    // Not a sample DOCUMENT: the player plays a file, and a document is a page
    // of JSON naming one.  An NES preset plays a note of itself.
    canPlay() {
      return this.transport && (this.nes || this.data?.type == 'wave' &&
        !isSampleDoc(parse(this.item?.uri ?? '')?.path))
    },


    nes()     {return this.data?.type == 'nes'},
    presets() {return this.nes ? this.data.presets : []},
    preset()  {return this.presets[this.bank]},


    // A set's size, where the file is one
    tables() {
      const n = this.data?.items
      return 1 < n ? `${n} ${this.audio ? 'samples' : 'tables'}` : ''
    },


    // The clip as the lanes would draw it, one time round of it
    spec() {
      return this.clip && clipSpec(this.clip, {beats: barBeats(this.$root.timeSig),
        bpm: this.$root.bpm, rate: this.$root.engine?.ctx?.sampleRate ?? 48000})
    },


    // Whatever the canvas cannot say for itself
    facts() {
      const d = this.data
      if (!d) return []

      switch (d.type) {
      case 'table': return [`${d.count} frames`, `${d.size} samples`,
        this.tables].filter(Boolean)
      // Not a sample count: a frame document holds descriptions, so what is
      // worth saying is how many shapes and how they were authored
      case 'wt':    return [`${d.frames} frame${d.frames == 1 ? '' : 's'}`,
        d.kinds, this.tables].filter(Boolean)
      case 'wave':  return [d.enc, secText(d.sec),
        d.channels == 1 ? 'mono' : 'stereo', `${d.rate} Hz`, this.tables]
        .filter(Boolean)
      // A length only where the curve has one of its own (see mediaSave)
      case 'curve': return [`${d.points.length} points`,
        0 < d.bars ? `${+d.bars.toFixed(3)} bars` : ''].filter(Boolean)
      case 'lanes': return [`${d.lanes.length} lane` +
        (d.lanes.length == 1 ? '' : 's'),
      `${d.lanes.reduce((n, l) => n + l.clips.length, 0)} clips`]
      case 'midi':  return [`${d.notes.length} notes`,
        `${d.tracks} track${d.tracks == 1 ? '' : 's'}`,
        `${d.beats.toFixed(0)} beats`]
      case 'seq':   return [`${d.count} pattern${d.count == 1 ? '' : 's'}`,
        `${+d.bars.toFixed(3)} bars`, `${d.hits} hits`]
      // Only what is set: a preset's whole point is that most of this is at
      // its default, and a row of zeroes says nothing
      case 'eq':    return [`${d.bands} band${d.bands == 1 ? '' : 's'}`,
        d.range ? `±${d.range.toFixed(1)} dB` : 'flat',
        d.trim  ? `trim ${d.trim > 0 ? '+' : ''}${d.trim.toFixed(1)} dB` : '',
        d.shift ? `shift ${d.shift > 0 ? '+' : ''}${d.shift} st` : '',
        d.mix != 1 ? `mix ${(d.mix * 100).toFixed(0)}%` : ''].filter(Boolean)
      case 'pm6':   return 1 < d.presets ? [`${d.presets} presets`] : []
      case 'nes':   return 1 < d.presets.length && !this.transport
        ? [`${d.presets.length} presets`] : []
      }

      return []
    },
  },


  methods: {
    size(n) {return sizeText(n)},


    // --- Auditioning ---------------------------------------------------------
    async togglePlay() {
      if (!this.transport || !this.item) return
      if (this.playing) return player.stop()

      const uri = this.item.uri

      // A double-click in the tree can land before the decode has finished.
      // `preview` is memoised, so waiting here costs nothing extra.
      if (!this.data)
        try {
          const data = await preview(uri)
          if (this.item?.uri != uri) return
          this.data = data

        } catch (e) {return}

      if (!this.canPlay) return
      this.playing = true

      try {
        // Zero back means a newer click overtook this one, so it never started
        const secs = await (this.nes ? this.playNote(uri)
          : player.play(uri, () => this.onStopped()))
        if (secs && this.item?.uri == uri) this.tick()
        else this.playing = false

      } catch (e) {
        this.playing = false
        this.error   = `Cannot play: ${e.message}`
      }
    },


    // A note of the preset on show, rendered at the player's own rate
    playNote(uri) {
      const rate = player.context().sampleRate
      const out  = renderNote(this.preset, {rate})
      return player.playSamples([out, out], rate, uri, () => this.onStopped())
    },


    // Another of a file's presets on show
    step(by) {
      const n = this.presets.length
      this.stopPlay()
      this.bank = (this.bank + by + n) % n
    },


    onStopped() {
      cancelAnimationFrame(this._raf)
      this.playing = false
      this.pos     = 0
      this.draw()
    },


    // Only stop what this preview started
    stopPlay() {if (this.playing) player.stop()},


    tick() {
      if (!this.playing) return
      this.pos  = player.progress()
      this._raf = requestAnimationFrame(() => this.tick())
      this.draw()
    },


    async load() {
      const uri = this.item?.uri
      this.data = this.clip = this.error = null
      if (this.given && this.seen) {
        this.data = this.given.data
        this.clip = this.given.clip ?? null
        return
      }
      if (!uri || !this.seen) return

      this.loading = true

      try {
        const data = await preview(uri, this.index)
        const clip = await this.clipOf(uri)
        if (this.item?.uri == uri) {this.data = data; this.clip = clip}

      } catch (e) {
        if (this.item?.uri == uri) this.error = e.message

      } finally {
        if (this.item?.uri == uri) this.loading = false
      }
    },


    // The file as a lane would hold it -- read by its kind, as long as its
    // kind says -- or null for a kind no lane holds (a wavetable, an EQ, a
    // whole arrangement) and for a file its kind cannot read
    async clipOf(uri) {
      const song  = {beats: barBeats(this.$root.timeSig), bpm: this.$root.bpm}
      const paint = uiForMedia(parse(uri).kind)
      const load  = await paint?.read(uri, song)
      if (!load) return null

      const bars = await paint.barsOf(uri, load, song)

      return clipFrom(paint.kind, load, bars)
    },


    draw() {
      const canvas = this.$refs.canvas
      if (!canvas || !this.data) return

      // Both waterfall: a .wav table and a frame document are the same shape
      // drawn the same way, which is the point of the format (see frameDoc.js).
      //
      // Except a document of ONE frame, which has no waterfall to be: a stack of
      // one drawn in perspective is a single line receding into a picture that
      // says nothing, where the shape itself is the whole of what there is to
      // see.  Which is also what a one-frame document IS -- a curve.
      if (this.data.type == 'table' ||
        (this.data.type == 'wt' && 1 < this.data.frames))
        return drawWaveTable(canvas, this.data, {maxRows: 28, margin: 0.03})

      const cv = new Canvas(canvas)
      cv.clear(T.canvasBg)
      if (!cv.w || !cv.h) return

      // Anything a lane can hold is drawn as the lane draws it
      if (this.spec) return this.drawAsClip(cv)

      switch (this.data.type) {
      case 'wave':  return this.drawWave(cv)
      case 'wt':    return this.drawRow(cv)
      case 'lanes': return this.drawLanes(cv)
      case 'eq':    return this.drawEq(cv)
      case 'pm6':   return drawAlgo(cv.ctx, this.data.algorithm,
        {x: 4, y: 4, w: cv.w - 8, h: cv.h - 8}, hotColor())
      case 'nes':   return paintPreset(cv.ctx, this.preset, cv.w, cv.h)
      }
    },


    // A curve, a pattern, a sequence, a sample: by its kind's painter, in the
    // lanes' own colour, one time round of it
    drawAsClip(cv) {
      const {ctx, w, h} = cv

      this._buf = drawClip(ctx, this.spec, {x: 0, y: 2, w, h: h - 4},
        {hue: PHOSPHOR.cyan, buf: this._buf})
      this.drawHead(cv)
    },


    // Where an audition has got to, over whatever is drawn
    drawHead(cv) {
      if (!this.playing) return

      // Half-pixel, or a 1px line straddles two columns and greys out
      const {ctx, w, h} = cv
      const x = Math.round(this.pos * w) + 0.5

      ctx.strokeStyle = T.head
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
    },


    drawEq(cv) {
      const {ctx, w, h} = cv
      const db  = this.data.db
      if (!db?.length) return

      const m    = 3
      const span = Math.max(3, Math.ceil(this.data.range * 1.25))
      const y    = v => m + (span - v) / (2 * span) * (h - 2 * m)
      const x    = i => m + i / (db.length - 1) * (w - 2 * m)

      // A line per 6dB while they are far enough apart to read as separate
      const step = span <= 6 ? 3 : span <= 15 ? 6 : 12
      ctx.strokeStyle = T.previewGrid
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (let v = -span + step; v < span; v += step) {
        if (!v) continue
        ctx.moveTo(m, y(v))
        ctx.lineTo(w - m, y(v))
      }

      ctx.stroke()

      ctx.strokeStyle = T.previewGridMajor
      ctx.beginPath()
      ctx.moveTo(m, y(0))
      ctx.lineTo(w - m, y(0))
      ctx.stroke()

      // Filled from the 0dB line, so which way a band went is the shape and not
      // something to trace along
      ctx.beginPath()
      ctx.moveTo(x(0), y(0))
      for (let i = 0; i < db.length; i++) ctx.lineTo(x(i), y(db[i]))
      ctx.lineTo(x(db.length - 1), y(0))
      ctx.closePath()
      ctx.fillStyle = T.previewFill
      ctx.fill()

      ctx.beginPath()
      for (let i = 0; i < db.length; i++) {
        const px = x(i), py = y(db[i])
        if (i) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      }

      ctx.strokeStyle = T.previewLine
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.stroke()
    },


    drawWave(cv) {
      const {ctx, w, h}  = cv
      const p    = this.data.peaks
      const cols = p.length / 2
      const mid  = h / 2

      ctx.strokeStyle = T.zero
      ctx.beginPath()
      ctx.moveTo(0, mid)
      ctx.lineTo(w, mid)
      ctx.stroke()

      ctx.strokeStyle = T.point(PHOSPHOR.cyan)
      ctx.beginPath()

      for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) / cols * w
        ctx.moveTo(x, mid - p[i * 2 + 1] * mid)
        ctx.lineTo(x, mid - p[i * 2] * mid)
      }

      ctx.stroke()
      this.drawHead(cv)
    },


    // The one row of a single-frame document, on its own: the shape across the
    // axis, from the samples the waterfall would have drawn (see frameDoc.docPreview)
    drawRow(cv) {
      const {ctx, w, h} = cv
      const row = this.data.data
      const n   = this.data.cols
      if (!n) return

      const m  = 4
      const xs = px => m + px * (w - 2 * m) / (n - 1)
      const ys = v  => h / 2 - v * (h / 2 - m)

      ctx.strokeStyle = T.grid
      ctx.beginPath()
      ctx.moveTo(m, Math.round(h / 2) + 0.5)
      ctx.lineTo(w - m, Math.round(h / 2) + 0.5)
      ctx.stroke()

      ctx.strokeStyle = T.point(PHOSPHOR.cyan)
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      for (let i = 0; i < n; i++) {
        const y = ys(row[i])
        if (i) ctx.lineTo(xs(i), y)
        else ctx.moveTo(xs(i), y)
      }
      ctx.stroke()
    },


    // A whole stack, as the stack itself draws a group: a line per clip,
    // where it sits, one row per lane in the lane's color (see
    // ui/lanes/lanePaint.paintStrips)
    drawLanes(cv) {
      const {ctx, w, h} = cv
      const lanes = this.data.lanes
      if (!lanes.length) return

      const end = Math.max(1, ...lanes.flatMap(l => l.clips.map(c => c.at + c.len)))

      paintStrips(ctx, {x: 0, y: 0, w, h}, lanes.map(({color, clips}) =>
        ({color, spans: clips.map(c =>
          ({x0: c.at / end * w, x1: (c.at + c.len) / end * w}))})))
    },
  },
}
</script>


<template lang="pug">
.media-preview
  .mp-empty(v-if="!item") Select an item

  template(v-else)
    //- Audio says what it is over the wave, where the foot has room for a name
    .mp-head(v-if="audio") {{facts.join(' · ')}}
    .mp-msg(v-if="loading") Loading…
    .mp-msg(v-else-if="error") {{error}}
    .mp-info(v-else-if="data && data.type == 'info'")
      .mp-info-title(v-if="data.title") {{data.title}}
      .mp-info-row(v-for="r in data.rows", :key="r[0]")
        span.mp-info-label {{r[0]}}
        span.mp-info-value {{r[1]}}
    canvas.mp-canvas(v-else-if="data", ref="canvas",
      :class="{playable: canPlay}", @click="togglePlay")
    .mp-msg(v-else) No preview

    .mp-foot
      .fa.mp-play(v-if="canPlay", :class="playing ? 'fa-stop' : 'fa-play'",
        :title="playing ? 'Stop' : 'Play'", @click="togglePlay")
      span.mp-banks(v-if="transport && 1 < presets.length")
        .fa.fa-chevron-left(title="The one before", @click="step(-1)")
        span {{bank + 1}}/{{presets.length}}
        .fa.fa-chevron-right(title="The next", @click="step(1)")
        span.mp-bank {{preset?.name ?? ''}}
      span.mp-name(:title="item.path") {{fileName}}
      span.mp-dir(v-if="folder") {{folder}}
      span.mp-facts(v-if="!audio") {{facts.join(' · ')}}
      span.mp-size(v-if="sized") {{size(item.size)}}
</template>


<style lang="stylus">
.media-preview
  flex 1
  display flex
  flex-direction column
  align-items center
  justify-content center
  min-height 0
  // Else as wide as the foot's text, which the canvas then stretches to
  min-width 0
  padding 6px
  gap 4px

  .mp-empty, .mp-msg
    color var(--bar-dim)
    font-size 9pt

  .mp-head
    flex-shrink 0
    align-self stretch
    font-size 8pt
    color var(--bar-dim)
    overflow hidden
    text-overflow ellipsis
    white-space nowrap

  .mp-canvas
    flex 1
    width 100%
    min-height 0

    &.playable
      cursor pointer

  .mp-info
    flex 1
    align-self stretch
    overflow auto
    font-size 9pt

    .mp-info-title
      color var(--strip)
      margin-bottom 4px

    .mp-info-row
      display flex
      gap 6px

      // As wide as its words: a fixed column took most of a gallery tile
      .mp-info-label
        flex none
        color var(--bar-label)

      .mp-info-value
        color var(--bar-ink)
        overflow hidden
        text-overflow ellipsis
        white-space nowrap

  .mp-foot
    flex-shrink 0
    align-self stretch
    display flex
    gap 6px
    font-size 8pt
    color var(--bar-dim)
    overflow hidden

    .mp-play
      flex-shrink 0
      color var(--strip)
      cursor pointer

      &:hover
        color var(--face-tool-hot)

    .mp-banks
      flex-shrink 0
      display flex
      align-items center
      gap 4px
      color var(--bar-ink)

      .fa
        color var(--strip)
        cursor pointer

        &:hover
          color var(--face-tool-hot)

      .mp-bank
        color var(--strip)

    .mp-name
      color var(--bar-ink)
      overflow hidden
      text-overflow ellipsis
      white-space nowrap

    .mp-dir
      color var(--preview-dir)
      overflow hidden
      text-overflow ellipsis
      white-space nowrap
      direction rtl        // keep the leaf folder visible when it doesn't fit

    // Kept whole: the name is what gives way
    .mp-facts
      flex 1 0 auto
      white-space nowrap

    // Right, whether or not facts are there to push it
    .mp-size
      flex-shrink 0
      margin-left auto
</style>
