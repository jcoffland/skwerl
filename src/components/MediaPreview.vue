<script>
import Canvas         from '../ui/Canvas.js'
import drawWaveTable  from '../ui/WaveTableView.js'
import preview        from '../engine/mediaPreview.js'
import * as player    from '../engine/mediaAudio.js'
import {KINDS}        from '../engine/MediaRegistry.js'
import {sampleCurve}  from '../algo/CurveShape.js'
import {docPoints}    from '../engine/frameDoc.js'


const KB = size => size < 1024 ? `${size} B`
  : size < 1048576 ? `${(size / 1024).toFixed(0)} KB`
  : `${(size / 1048576).toFixed(1)} MB`


// What a media item looks like: a canvas for the kinds that draw as something,
// a fact sheet for the ones that don't.  Loading is keyed on the uri, so a
// selection that moves on while a decode is in flight discards it.
//
// A library component is not media and is not shown here -- previewing one
// means rendering the component itself, which is the panel's job.
export default {
  name: 'MediaPreview',


  props: {
    item:   {type: Object,  default: null},
    folder: {type: String,  default: ''},     // shown when out of its own folder
    // Gallery tiles: decode only once scrolled into view, so opening a folder
    // of 200 tables costs nothing until they are looked at
    lazy:   {type: Boolean, default: false},
    // Offer to play what can be played.  Not on a gallery tile: four hundred
    // play buttons is not a transport.
    transport: {type: Boolean, default: false},
  },


  data() {
    return {data: null, error: null, loading: false, seen: false,
      playing: false, pos: 0}
  },


  watch: {
    'item.uri': {immediate: true, handler() {
      this.stopPlay()
      this.load()
    }},
    data() {this.$nextTick(() => this.draw())},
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


    canPlay() {return this.transport && this.data?.type == 'wave'},


    // Whatever the canvas cannot say for itself
    facts() {
      const d = this.data
      if (!d) return []

      switch (d.type) {
      case 'table': return [`${d.count} frames`, `${d.size} samples`]
      // Not a sample count: a frame document holds descriptions, so what is
      // worth saying is how many shapes and how they were authored
      case 'wt':    return [`${d.frames} frame${d.frames == 1 ? '' : 's'}`,
        d.kinds].filter(Boolean)
      case 'wave':  return [`${d.sec.toFixed(1)}s`,
        `${d.channels == 1 ? 'mono' : 'stereo'}`, `${d.rate} Hz`]
      // A length only where the curve has one of its own (see mediaSave)
      case 'curve': return [`${d.points.length} points`,
        0 < d.bars ? `${+d.bars.toFixed(3)} bars` : ''].filter(Boolean)
      case 'auto':  return [`${d.lanes.length} lane` +
        (d.lanes.length == 1 ? '' : 's'),
      `${d.lanes.reduce((n, l) => n + l.length, 0)} clips`]
      case 'midi':  return [`${d.notes.length} notes`,
        `${d.tracks} track${d.tracks == 1 ? '' : 's'}`,
        `${d.beats.toFixed(0)} beats`]
      case 'seq':   return [`${d.count} bank${d.count == 1 ? '' : 's'}`,
        `${d.steps} steps`, d.div, `${d.hits} hits`].filter(Boolean)
      // Only what is set: a preset's whole point is that most of this is at
      // its default, and a row of zeroes says nothing
      case 'eq':    return [`${d.bands} band${d.bands == 1 ? '' : 's'}`,
        d.range ? `±${d.range.toFixed(1)} dB` : 'flat',
        d.trim  ? `trim ${d.trim > 0 ? '+' : ''}${d.trim.toFixed(1)} dB` : '',
        d.shift ? `shift ${d.shift > 0 ? '+' : ''}${d.shift} st` : '',
        d.mix != 1 ? `mix ${(d.mix * 100).toFixed(0)}%` : ''].filter(Boolean)
      }

      return []
    },
  },


  methods: {
    size(n) {return KB(n)},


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
        const secs = await player.play(uri, () => this.onStopped())
        if (secs && this.item?.uri == uri) this.tick()
        else this.playing = false

      } catch (e) {
        this.playing = false
        this.error   = `Cannot play: ${e.message}`
      }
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
      this.data = this.error = null
      if (!uri || !this.seen) return

      this.loading = true

      try {
        const data = await preview(uri)
        if (this.item?.uri == uri) this.data = data

      } catch (e) {
        if (this.item?.uri == uri) this.error = e.message

      } finally {
        if (this.item?.uri == uri) this.loading = false
      }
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
      cv.clear('#000')
      if (!cv.w || !cv.h) return

      switch (this.data.type) {
      case 'wave':  return this.drawWave(cv)
      case 'wt':    return this.drawRow(cv)
      case 'curve': return this.drawCurve(cv)
      case 'auto':  return this.drawAuto(cv)
      case 'midi':  return this.drawMidi(cv)
      case 'seq':   return this.drawSeq(cv)
      case 'eq':    return this.drawEq(cv)
      }
    },


    // One row per bank, one cell per step.  Every step draws its cell, so the
    // grid is there whether or not anything is on it -- a pattern of rests has
    // to look like an empty beat and not like a preview that failed.  A struck
    // step is filled by velocity, in both height and brightness, since either
    // alone is hard to read at a few pixels a cell.
    drawSeq(cv) {
      const {ctx, w, h} = cv
      const banks = this.data.banks
      if (!banks.length) return

      const m    = 3
      const cols = this.data.steps
      const cw   = (w - 2 * m) / cols
      const rh   = (h - 2 * m) / banks.length
      const gap  = 1.5 < cw ? Math.min(1, cw * 0.12) : 0
      const cwg  = Math.max(0.5, cw - 2 * gap)

      // Beat lines, so 8ths and 16ths are countable
      const per = Math.max(1, Math.round(cols / 4))

      banks.forEach((vels, row) => {
        const y  = m + row * rh
        const bh = Math.max(1, rh - 2)

        for (let i = 0; i < vels.length; i++) {   // a shorter bank just stops
          const x = m + i * cw + gap
          const v = vels[i]

          ctx.fillStyle = i % per ? '#1b252b' : '#243239'   // the cell it sits in
          ctx.fillRect(x, y, cwg, bh)

          if (!v) continue

          const hv = Math.max(1, bh * (0.35 + 0.65 * v))
          ctx.fillStyle = `rgba(92, 202, 203, ${0.45 + 0.55 * v})`
          ctx.fillRect(x, y + bh - hv, cwg, hv)
        }
      })
    },


    // The curve, over a grid that says what the dB are.  Scaled to the setting
    // rather than to a fixed range: a preset that only lifts the top by 2dB is a
    // flat line on a ±27dB ruler, and a preview that cannot be told from another
    // preview is not one.  The 0dB line is always the middle, so a boost and a
    // cut still read as up and down.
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
      ctx.strokeStyle = '#1b252b'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (let v = -span + step; v < span; v += step) {
        if (!v) continue
        ctx.moveTo(m, y(v))
        ctx.lineTo(w - m, y(v))
      }

      ctx.stroke()

      ctx.strokeStyle = '#2f4149'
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
      ctx.fillStyle = 'rgba(92, 202, 203, 0.16)'
      ctx.fill()

      ctx.beginPath()
      for (let i = 0; i < db.length; i++) {
        const px = x(i), py = y(db[i])
        if (i) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      }

      ctx.strokeStyle = '#5ccacb'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.stroke()
    },


    drawWave(cv) {
      const {ctx, w, h}  = cv
      const p    = this.data.peaks
      const cols = p.length / 2
      const mid  = h / 2

      ctx.strokeStyle = '#2a3a44'
      ctx.beginPath()
      ctx.moveTo(0, mid)
      ctx.lineTo(w, mid)
      ctx.stroke()

      ctx.strokeStyle = '#00ccff'
      ctx.beginPath()

      for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) / cols * w
        ctx.moveTo(x, mid - p[i * 2 + 1] * mid)
        ctx.lineTo(x, mid - p[i * 2] * mid)
      }

      ctx.stroke()
      if (!this.playing) return

      // Half-pixel, or a 1px line straddles two columns and greys out
      const x = Math.round(this.pos * w) + 0.5

      ctx.strokeStyle = '#fff'
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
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

      ctx.strokeStyle = '#2a2a2a'
      ctx.beginPath()
      ctx.moveTo(m, Math.round(h / 2) + 0.5)
      ctx.lineTo(w - m, Math.round(h / 2) + 0.5)
      ctx.stroke()

      ctx.strokeStyle = '#00ccff'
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


    // A whole Automation: its lanes stacked, and where the clips sit on each.
    // A shape per clip would be a few pixels of squiggle; what says what this
    // file IS is the arrangement of them.
    drawAuto(cv) {
      const {ctx, w, h} = cv
      const lanes = this.data.lanes
      if (!lanes.length) return

      const end = Math.max(1, ...lanes.flat().map(c => c.at + c.len))
      const rh  = h / lanes.length

      ctx.fillStyle = '#5ccacb'

      lanes.forEach((list, i) => {
        for (const c of list)
          ctx.fillRect(c.at / end * w, i * rh + 1,
            Math.max(1, c.len / end * w - 1), Math.max(1, rh - 2))
      })
    },


    drawCurve(cv) {
      const {ctx, w, h} = cv
      // The file's polyline, which every curve file written here carries -- or
      // the render of its document, for one that carries only that (see
      // engine/mediaSave.SAVABLE.Curve)
      const points = 1 < this.data.points?.length ?
        this.data.points : docPoints(this.data)
      if (points.length < 2) return

      const m = 4
      ctx.strokeStyle = '#5ccacb'
      ctx.lineWidth   = 1.5
      ctx.beginPath()

      for (let i = 0; i < w; i++) {
        const v = sampleCurve(points, i / (w - 1))
        const y = h - m - v * (h - 2 * m)
        i ? ctx.lineTo(i, y) : ctx.moveTo(i, y)
      }

      ctx.stroke()
    },


    drawMidi(cv) {
      const {ctx, w, h} = cv
      const {notes, beats, lo, hi} = this.data
      if (!notes.length || !beats) return

      // One row per semitone in use, with a little air above and below
      const span = Math.max(1, hi - lo + 1)
      const rh   = h / (span + 2)

      ctx.fillStyle = '#00ccff'

      for (const n of notes) {
        const x = n.t / beats * w
        const y = h - (n.note - lo + 1.5) * rh
        ctx.globalAlpha = 0.35 + 0.65 * (n.vel ?? 1)
        ctx.fillRect(x, y, Math.max(1, n.dur / beats * w - 0.5),
          Math.max(1, rh - 0.5))
      }

      ctx.globalAlpha = 1
    },
  },
}
</script>


<template lang="pug">
.media-preview
  .mp-empty(v-if="!item") Select an item

  template(v-else)
    .mp-msg(v-if="loading") Loading…
    .mp-msg(v-else-if="error") {{error}}
    .mp-info(v-else-if="data && data.type == 'info'")
      .mp-info-title {{data.title}}
      .mp-info-row(v-for="r in data.rows", :key="r[0]")
        span.mp-info-label {{r[0]}}
        span.mp-info-value {{r[1]}}
    canvas.mp-canvas(v-else-if="data", ref="canvas",
      :class="{playable: canPlay}", @click="togglePlay")
    .mp-msg(v-else) No preview

    .mp-foot
      .fa.mp-play(v-if="canPlay", :class="playing ? 'fa-stop' : 'fa-play'",
        :title="playing ? 'Stop' : 'Play'", @click="togglePlay")
      span.mp-name(:title="item.path") {{item.name}}
      span.mp-dir(v-if="folder") {{folder}}
      span.mp-facts {{facts.join(' · ')}}
      span.mp-size {{size(item.size)}}
</template>


<style lang="stylus">
.media-preview
  flex 1
  display flex
  flex-direction column
  align-items center
  justify-content center
  min-height 0
  padding 6px
  gap 4px

  .mp-empty, .mp-msg
    color #666
    font-size 9pt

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
      color #5ccacb
      margin-bottom 4px

    .mp-info-row
      display flex
      gap 6px

      .mp-info-label
        width 90px
        color #888

      .mp-info-value
        color #ccc
        overflow hidden
        text-overflow ellipsis
        white-space nowrap

  .mp-foot
    flex-shrink 0
    align-self stretch
    display flex
    gap 6px
    font-size 8pt
    color #888

    .mp-play
      flex-shrink 0
      color #5ccacb
      cursor pointer

      &:hover
        color #fff

    .mp-name
      color #ccc
      overflow hidden
      text-overflow ellipsis
      white-space nowrap

    .mp-dir
      color #567
      overflow hidden
      text-overflow ellipsis
      white-space nowrap
      direction rtl        // keep the leaf folder visible when it doesn't fit

    .mp-facts
      flex 1
      overflow hidden
      white-space nowrap

    .mp-size
      flex-shrink 0
</style>
