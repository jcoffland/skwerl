<script>
import media          from '../engine/MediaLibrary.js'
import drawWaveTable  from './WaveTableView.js'


// One gallery tile in the wavetable browser.  Its 16KB preview is fetched the
// first time the tile scrolls into view, so opening a folder of 200 tables
// costs nothing until they're looked at.
export default {
  name: 'WavetableCard',


  props: {
    file:     {type: Object, required: true},
    folder:   {type: String,  default: ''},   // set when shown outside its own
    selected: {type: Boolean, default: false},
  },


  data() {return {preview: null, failed: false}},


  mounted() {
    this.io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        this.io.disconnect()
        this.load()
      }
    }, {root: this.$el.closest('.wt-scroll'), rootMargin: '120px'})

    this.io.observe(this.$el)
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$el)
  },


  unmounted() {
    this.io?.disconnect()
    this.ro?.disconnect()
  },


  methods: {
    async load() {
      try {
        this.preview = await media.preview('wavetable', this.file.path)
        this.$nextTick(() => this.draw())

      } catch (e) {
        this.failed = true
      }
    },


    draw() {
      if (this.preview && this.$refs.canvas)
        drawWaveTable(this.$refs.canvas, this.preview, {maxRows: 24, margin: 2})
    },
  },
}
</script>


<template lang="pug">
.wt-card(:class="{selected}", :title="file.path")
  canvas(ref="canvas")
  .wt-card-name {{file.name.replace(/\.wav$/i, '')}}
  .wt-card-dir(v-if="folder") {{folder}}
  .wt-card-info(v-if="preview") {{preview.count}} frames
  .wt-card-info(v-else-if="failed") unreadable
</template>


<style lang="stylus" scoped>
.wt-card
  display flex
  flex-direction column
  background #0a0a0a
  border 1px solid #333
  border-radius 3px
  padding 3px
  cursor pointer
  overflow hidden

  &:hover
    border-color #555

  &.selected
    border-color #00ccff

  canvas
    // Fixed basis, no shrink: as a flex child it would otherwise squash
    // whenever the card's height is constrained
    flex 0 0 74px
    width 100%
    height 74px
    display block

  .wt-card-name
    color #ccc
    font-size 11px
    white-space nowrap
    overflow hidden
    text-overflow ellipsis

  .wt-card-dir
    color #567
    font-size 10px
    white-space nowrap
    overflow hidden
    text-overflow ellipsis
    direction rtl        // keep the leaf folder visible when it doesn't fit

  .wt-card-info
    color #666
    font-size 10px
</style>
