<script>
import Canvas                 from '../ui/Canvas.js'
import ProgressDialog         from './ProgressDialog.vue'
import {formats, encodeRange} from '../engine/encode.js'

// Waveform view and trim-to-export for one stored clip.
//
// Peaks come from a pyramid built once after decoding -- level 0 is min/max per
// BUCKET samples, each level above it half that resolution -- so a zoom draws
// from whichever level is closest to the pixels on screen instead of walking
// millions of samples per frame.  Zoomed in past a sample per pixel there is no
// envelope left to draw, so it draws the samples themselves.
//
// Decoding costs rate * channels * 4 bytes a second, so an hour-long clip would
// be well over a gigabyte.  Past MAX_SECONDS the waveform is refused rather
// than risk taking the tab down with it; the clip still saves verbatim.

const BUCKET      = 256
const RULER       = 16          // px of time scale above the lanes
const MIN_SPAN    = 64          // samples, the deepest zoom
const MAX_SECONDS = 20 * 60
const FMT_KEY     = 'recExportFormat'

const STEPS = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30,
  60, 120, 300, 600]

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))


// mm:ss.mmm, dropping the fraction once a tick is a second or more apart
const clock = (sec, frac = true) => {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60

  return `${m}:${(s < 10 ? '0' : '') + s.toFixed(frac ? 3 : 0)}`
}


export default {
  name: 'WaveEditor',
  components: {ProgressDialog},
  props: ['clip'],
  emits: ['msg'],


  data() {
    return {
      buffer:  null,
      peaks:   null,
      view:    {start: 0, end: 1},
      sel:     null,           // {start, end} in samples, ordered
      pos:     0,              // playhead, in samples
      playing: false,
      fmts:    [],
      fmt:     localStorage.getItem(FMT_KEY) || 'aac',
      busy:    '',
    }
  },


  computed: {
    length()  {return this.buffer?.length ?? 0},
    rate()    {return this.buffer?.sampleRate ?? 48000},
    tooLong() {return MAX_SECONDS < (this.clip.sec || 0)},
    maxMinutes() {return Math.round(MAX_SECONDS / 60)},


    selInfo() {
      if (!this.sel) return 'No selection'
      const len = (this.sel.end - this.sel.start) / this.rate

      return `${clock(this.sel.start / this.rate)} – ` +
        `${clock(this.sel.end / this.rate)}  (${len.toFixed(3)}s)`
    },
  },


  async mounted() {
    if (this.tooLong) return this.pickFormats()

    this.observer = new ResizeObserver(() => this.draw())
    this.observer.observe(this.$refs.canvas)
    this.$refs.canvas.addEventListener('wheel', this.onWheel, {passive: false})

    await this.load()
  },


  beforeUnmount() {
    this.stop()
    this.observer?.disconnect()
    this.$refs.canvas?.removeEventListener('wheel', this.onWheel)
    this.audio?.close()
  },


  methods: {
    // What this browser can encode depends on the clip: ask about the rate and
    // channel count actually being exported, not a guess.
    async pickFormats(rate, channels) {
      this.fmts = await formats(rate, channels)
      if (!this.fmts.some(f => f.id == this.fmt)) this.fmt = this.fmts[0].id
    },


    async load() {
      this.busy = 'Decoding'

      try {
        const ctx = this.audio ??= new AudioContext()
        const buf = await this.clip.blob.arrayBuffer()

        this.buffer = await ctx.decodeAudioData(buf)
        this.peaks  = this.buildPeaks(this.buffer)
        this.view   = {start: 0, end: this.buffer.length}
        this.busy   = ''

        await this.pickFormats(this.buffer.sampleRate,
          this.buffer.numberOfChannels)
        this.draw()

      } catch (e) {
        this.busy = `Could not decode this clip: ${e.message}`
      }
    },


    clearSel() {
      this.sel = null
      this.draw()
    },


    buildPeaks(buf) {
      const chs    = buf.numberOfChannels
      const levels = []
      const mins   = []
      const maxs   = []
      const n      = Math.ceil(buf.length / BUCKET)

      for (let ch = 0; ch < chs; ch++) {
        const data = buf.getChannelData(ch)
        const lo   = new Float32Array(n)
        const hi   = new Float32Array(n)

        for (let b = 0; b < n; b++) {
          const from = b * BUCKET
          const to   = Math.min(from + BUCKET, buf.length)
          let min    = data[from]
          let max    = data[from]

          for (let i = from + 1; i < to; i++) {
            if (data[i] < min) min = data[i]
            if (max < data[i]) max = data[i]
          }

          lo[b] = min
          hi[b] = max
        }

        mins.push(lo)
        maxs.push(hi)
      }

      levels.push({spp: BUCKET, mins, maxs})

      // Halve the one before, which costs a single pass over what is already
      // a fraction of the samples
      while (2 < levels[levels.length - 1].mins[0].length) {
        const prev = levels[levels.length - 1]
        const m    = Math.ceil(prev.mins[0].length / 2)
        const los  = []
        const his  = []

        for (let ch = 0; ch < chs; ch++) {
          const lo = new Float32Array(m)
          const hi = new Float32Array(m)

          for (let b = 0; b < m; b++) {
            const i = b * 2
            const j = Math.min(i + 1, prev.mins[ch].length - 1)
            lo[b] = Math.min(prev.mins[ch][i], prev.mins[ch][j])
            hi[b] = Math.max(prev.maxs[ch][i], prev.maxs[ch][j])
          }

          los.push(lo)
          his.push(hi)
        }

        levels.push({spp: prev.spp * 2, mins: los, maxs: his})
      }

      return levels
    },


    // Coarsest level still finer than the pixels asking for it
    levelFor(spp) {
      if (spp < BUCKET) return null

      let hit = this.peaks[0]
      for (const level of this.peaks)
        if (level.spp <= spp) hit = level

      return hit
    },


    sampleToX(s) {
      const {start, end} = this.view
      return (s - start) / (end - start) * this.$refs.canvas.width
    },


    xToSample(x) {
      const {start, end} = this.view
      return start + x / this.$refs.canvas.width * (end - start)
    },


    localX(e) {
      return (e.clientX - this.$refs.canvas.getBoundingClientRect().left) *
        (this.$refs.canvas.width / this.$refs.canvas.clientWidth)
    },


    draw() {
      const el = this.$refs.canvas
      if (!el || !this.buffer) return

      const c = new Canvas(el)
      // Closing the dialog hides the canvas, and the ResizeObserver reports the
      // 0x0 before the editor unmounts.  Nothing to draw, and every geometry
      // helper divides by this.
      if (!c.w || !c.h) return

      const ctx  = c.ctx
      const chs  = this.buffer.numberOfChannels
      const lane = (c.h - RULER) / chs
      const spp  = (this.view.end - this.view.start) / c.w
      const lvl  = this.levelFor(spp)

      c.clear('#111')
      this.drawRuler(c, spp)
      this.drawSelection(c, lane * chs)

      for (let ch = 0; ch < chs; ch++) {
        const mid = RULER + ch * lane + lane / 2
        const amp = lane / 2 - 2
        const data = lvl ? null : this.buffer.getChannelData(ch)

        ctx.strokeStyle = '#333'
        ctx.beginPath()
        ctx.moveTo(0, mid)
        ctx.lineTo(c.w, mid)
        ctx.stroke()

        ctx.strokeStyle = '#5ccacb'
        ctx.beginPath()

        // Past one sample per pixel the envelope collapses, so trace the
        // samples instead of drawing a column of nothing
        if (data && spp < 1) {
          for (let x = 0; x < c.w; x++) {
            const i = Math.round(this.view.start + x * spp)
            const v = clamp(data[i] ?? 0, -1, 1)
            if (x) ctx.lineTo(x + 0.5, mid - v * amp)
            else ctx.moveTo(x + 0.5, mid - v * amp)
          }

        } else for (let x = 0; x < c.w; x++) {
          const from = this.view.start + x * spp
          let min    = 1
          let max    = -1

          if (lvl) {
            const b0 = Math.floor(from / lvl.spp)
            const b1 = Math.max(b0 + 1, Math.ceil((from + spp) / lvl.spp))

            for (let b = b0; b < b1 && b < lvl.mins[ch].length; b++) {
              if (lvl.mins[ch][b] < min) min = lvl.mins[ch][b]
              if (max < lvl.maxs[ch][b]) max = lvl.maxs[ch][b]
            }

          } else {
            const to = Math.min(Math.ceil(from + spp), data.length)

            for (let i = Math.floor(from); i < to; i++) {
              if (data[i] < min) min = data[i]
              if (max < data[i]) max = data[i]
            }
          }

          if (max < min) {
            min = 0
            max = 0
          }

          ctx.moveTo(x + 0.5, mid - clamp(max, -1, 1) * amp)
          ctx.lineTo(x + 0.5, mid - clamp(min, -1, 1) * amp)
        }

        ctx.stroke()
      }

      this.drawPlayhead(c)
    },


    drawRuler(c, spp) {
      const ctx  = c.ctx
      const step = STEPS.find(s => 60 <= s * this.rate / spp) ??
        STEPS[STEPS.length - 1]
      const frac = step < 1

      // Ticks the loop below would never advance past
      if (step * this.rate / spp < 1) return

      ctx.fillStyle   = '#181818'
      ctx.fillRect(0, 0, c.w, RULER)
      ctx.strokeStyle = '#444'
      ctx.fillStyle   = '#888'
      ctx.font        = '9px monospace'
      ctx.textBaseline = 'top'

      const first = Math.ceil(this.view.start / this.rate / step)

      for (let i = first; ; i++) {
        const x = this.sampleToX(i * step * this.rate)
        if (c.w < x) break

        ctx.beginPath()
        ctx.moveTo(x + 0.5, 0)
        ctx.lineTo(x + 0.5, RULER)
        ctx.stroke()
        ctx.fillText(clock(i * step, frac), x + 3, 3)
      }
    },


    drawSelection(c, h) {
      if (!this.sel) return

      const x0 = this.sampleToX(this.sel.start)
      const x1 = this.sampleToX(this.sel.end)

      c.ctx.fillStyle = 'rgba(0, 247, 255, 0.12)'
      c.ctx.fillRect(x0, RULER, x1 - x0, h)

      c.ctx.strokeStyle = '#00f7ff'
      for (const x of [x0, x1]) {
        c.ctx.beginPath()
        c.ctx.moveTo(x + 0.5, RULER)
        c.ctx.lineTo(x + 0.5, RULER + h)
        c.ctx.stroke()
      }
    },


    drawPlayhead(c) {
      const x = this.sampleToX(this.pos)
      if (x < 0 || c.w < x) return

      c.ctx.strokeStyle = '#fff'
      c.ctx.beginPath()
      c.ctx.moveTo(x + 0.5, 0)
      c.ctx.lineTo(x + 0.5, c.h)
      c.ctx.stroke()
    },


    onPointerDown(e) {
      if (!this.buffer) return
      this.$refs.canvas.setPointerCapture(e.pointerId)

      this.drag = {
        x:    this.localX(e),
        at:   this.xToSample(this.localX(e)),
        pan:  e.button == 1 || e.shiftKey,
        view: {...this.view},
        moved: false,
      }
    },


    onPointerMove(e) {
      if (!this.drag) return

      const x = this.localX(e)
      if (3 < Math.abs(x - this.drag.x)) this.drag.moved = true
      if (!this.drag.moved) return

      if (this.drag.pan) {
        const span = this.drag.view.end - this.drag.view.start
        const by   = (this.drag.x - x) / this.$refs.canvas.width * span
        this.setView(this.drag.view.start + by, this.drag.view.end + by)

      } else {
        const at = clamp(this.xToSample(x), 0, this.length)
        this.sel = {start: Math.min(this.drag.at, at),
          end: Math.max(this.drag.at, at)}
      }

      this.draw()
    },


    onPointerUp(e) {
      if (!this.drag) return
      const {moved, at} = this.drag
      this.drag = null

      // A click, not a drag: drop the selection and put the playhead there
      if (!moved) {
        this.sel = null
        this.pos = clamp(at, 0, this.length)
        if (this.playing) this.play(this.pos)
        this.draw()
      }
    },


    onWheel(e) {
      e.preventDefault()

      const span = this.view.end - this.view.start

      if (e.shiftKey) {
        const by = e.deltaY / this.$refs.canvas.width * span
        this.setView(this.view.start + by, this.view.end + by)

      } else {
        const at   = this.xToSample(this.localX(e))
        const next = clamp(span * Math.exp(e.deltaY * 0.002), MIN_SPAN,
          this.length)
        const frac = (at - this.view.start) / span

        this.setView(at - frac * next, at + (1 - frac) * next)
      }

      this.draw()
    },


    setView(start, end) {
      const span = Math.min(end - start, this.length)

      start = clamp(start, 0, this.length - span)
      this.view = {start, end: start + span}
    },


    zoomSel() {
      if (!this.sel) return
      this.setView(this.sel.start, this.sel.end)
      this.draw()
    },


    zoomAll() {
      this.setView(0, this.length)
      this.draw()
    },


    // Play the playhead to `to`, except when it is already sitting at the end
    // of that range -- where the last play left it -- which starts over.
    async play(from = null, to = null) {
      this.stop()

      const end = to ?? this.length
      const ctx = this.audio ??= new AudioContext()
      if (ctx.state == 'suspended') await ctx.resume()

      const src = ctx.createBufferSource()
      src.buffer = this.buffer
      src.connect(ctx.destination)

      this.src     = src
      this.from    = clamp(from ?? (this.pos + 1 < end ? this.pos : 0), 0, end)
      this.to      = end
      this.startAt = ctx.currentTime
      this.playing = true

      src.onended = () => {
        if (this.src != src) return
        this.pos = this.to     // land exactly, so the next play starts over
        this.stop()
      }

      src.start(0, this.from / this.rate, (this.to - this.from) / this.rate)
      this.tick()
    },


    playSel() {
      if (this.sel) this.play(this.sel.start, this.sel.end)
    },


    stop() {
      if (this.src) {
        this.src.onended = null
        this.src.stop()
        this.src = null
      }

      if (this.aid) cancelAnimationFrame(this.aid)
      this.aid     = null
      this.playing = false
      this.draw()
    },


    tick() {
      if (!this.playing) return

      const on = (this.audio.currentTime - this.startAt) * this.rate
      this.pos = Math.min(this.to, this.from + on)
      this.draw()
      this.aid = requestAnimationFrame(() => this.tick())
    },


    setFormat(fmt) {
      this.fmt = fmt
      localStorage.setItem(FMT_KEY, fmt)
    },


    // The picker has to come first: it needs the click's user gesture, which an
    // encode long enough to matter would have spent.
    async exportSel() {
      const fmt = this.fmts.find(f => f.id == this.fmt) ?? this.fmts[0]
      const {start, end} = this.sel ?? {start: 0, end: this.length}
      if (end <= start) return this.$emit('msg', 'Nothing selected to export')

      const prog = this.$refs.progress
      let open   = false

      try {
        const file = await window.showSaveFilePicker({
          suggestedName: `${this.clip.name}.${fmt.ext}`,
          types: [{description: 'Audio',
            accept: {[fmt.mime]: [`.${fmt.ext}`]}}],
        })

        this.busy   = 'Encoding'
        const chans = []

        for (let ch = 0; ch < this.buffer.numberOfChannels; ch++)
          chans.push(this.buffer.getChannelData(ch))

        // WAV is a memory copy; only an encode is worth a dialog
        if (fmt.codec) {
          const secs = (end - start) / this.rate
          prog.open(`Encoding ${secs.toFixed(1)}s as ${fmt.label}`)
          open = true
        }

        const blob = await encodeRange(fmt.id, chans, this.rate, start, end, {
          onProgress: p => prog.set(p),
          stopped:    () => prog.stopped(),
        })

        if (open) {
          prog.set(1, 'Writing the file')
          open = false
          prog.close()
        }

        const stream = await file.createWritable()
        await stream.write(blob)
        await stream.close()

        this.busy = ''
        this.$emit('msg', `Exported ${(blob.size / 1e6).toFixed(1)}MB ` +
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
.wave-editor
  .wave-tools
    button(@click="playing ? stop() : play()", :disabled="!buffer",
        :title="playing ? 'Stop' : 'Play from the playhead'")
      .fa(:class="playing ? 'fa-stop' : 'fa-play'")

    button(@click="playSel", :disabled="!buffer || !sel",
      title="Play the selection")
      .fa.fa-play-circle-o

    span.sep

    button(@click="zoomSel", :disabled="!sel", title="Zoom to the selection")
      .fa.fa-search-plus
    button(@click="zoomAll", :disabled="!buffer",
      title="Zoom out to the whole clip")
      .fa.fa-arrows-h
    button(@click="clearSel", :disabled="!sel", title="Clear the selection")
      .fa.fa-times-circle-o

    span.info {{busy || selInfo}}

    //- A native select, not our Select: nothing here needs a teleported popup
    select.fmt(:value="fmt", @change="setFormat($event.target.value)")
      option(v-for="f in fmts", :key="f.id", :value="f.id")
        | {{f.label}} (.{{f.ext}})

    button.export(@click="exportSel", :disabled="!buffer || !!busy")
      .fa.fa-download
      label {{sel ? 'Export Selection' : 'Export All'}}

  .too-long(v-if="tooLong")
    | This clip runs over {{maxMinutes}} minutes.  Decoding it for display would
    | need more memory than a browser tab should take, so save it to disk and
    | trim it elsewhere.

  canvas(v-else, ref="canvas", @pointerdown="onPointerDown",
    @pointermove="onPointerMove", @pointerup="onPointerUp",
    @pointercancel="onPointerUp", @contextmenu.prevent)

  ProgressDialog(ref="progress")
</template>


<style lang="stylus">
.wave-editor
  display flex
  flex-direction column
  min-height 0
  gap 6px

  .wave-tools
    display flex
    gap 4px
    align-items center

    button
      display flex
      align-items center
      gap 4px
      background #3a3a3a
      color #e0e0e0
      border 0
      border-radius 4px
      padding 6px 8px
      cursor pointer

      &:hover:not(:disabled)
        background #4a4a4a

      &:disabled
        opacity 0.4
        cursor default

      .fa
        margin 0

      label
        cursor inherit
        font-size 12px

    .sep
      width 1px
      height 20px
      background #3a3a3a
      margin 0 4px

    .info
      flex 1
      font-family monospace
      font-size 11px
      color #888
      text-align center
      white-space nowrap
      overflow hidden

    select.fmt
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      border-radius 4px
      padding 6px 8px
      font-size 12px

      &:focus
        outline none
        border-color #4a9eff

  // Fills whatever the panel gives it, down to a strip still worth drawing on
  canvas
    flex 1
    width 100%
    min-height 80px
    background #111
    border-radius 4px
    touch-action none
    cursor text

  .too-long
    padding 20px
    color #888
    font-size 12px
    text-align center
</style>
