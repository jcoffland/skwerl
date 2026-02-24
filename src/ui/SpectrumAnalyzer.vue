<script>
export default {
  name: 'SpectrumAnalyzer',


  props: {
    config:  {type: Object, required: true},
    bars:    {type: Number, default: 512},
    minFreq: {type: Number, default: 20},
    maxFreq: {type: Number, default: 20000},
    fftSize: {type: Number, default: 4096},
    fftMin:  {type: Number, default: -100},
    fftMax:  {type: Number, default: 0},
    rate:    {type: Number, default: 48000},
  },


  mounted() {
    this.clear()

    // Pre-calculate log-bin mapping
    this.binMap = Array.from({length: this.bars}, (_, i) => {
      const freqR  = this.maxFreq / this.minFreq
      const fStart = this.minFreq * Math.pow(freqR, i / this.bars)
      const fEnd   = this.minFreq * Math.pow(freqR, (i + 1) / this.bars)

      return {
        start: Math.floor((fStart * this.fftSize) / this.rate),
        end:   Math.ceil ((fEnd   * this.fftSize) / this.rate)
      }
    })

    this.$root.engine.addStateListener(this.config.index, this.onState)
  },


  unmounted() {
    this.$root.engine.removeStateListener(this.config.index, this.onState)
  },


  methods: {
    onState(index, data) {
      this.fft = data
      this.draw()
    },


    _clear(canvas) {
      canvas.width  = canvas.clientWidth
      canvas.height = canvas.clientHeight
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    },


    clear() {
      this._clear(this.$refs.spec)
      this._clear(this.$refs.fall)
    },


    computeIntensities() {
      const min = this.fftMin
      const max = this.fftMax

      return this.binMap.map((range, i) => {
        let mag   = 0
        let count = 0

        for (let b = range.start; b <= range.end; b++)
          if (this.fft[b] !== undefined) {
            mag += this.fft[b]
            count++
          }

        const finalMag = count ? mag / count : (this.fft[range.start] || min)
        return Math.max(0, (finalMag - min) / (max - min))
      })
    },


    drawSpec(intensities) {
      const canvas = this.$refs.spec
      const ctx    = canvas.getContext('2d')
      const width  = canvas.width
      const height = canvas.height
      const barW   = width / this.bars

      // Static gradient
      const grad   = ctx.createLinearGradient(0, height, 0, 0)
      const colors = ['#833ab4', '#fd1d1d', '#fcb045']
      //const colors = ['#2a7b9b', '#57c785', '#edd353']
      for (let i = 0; i < colors.length; i++)
        grad.addColorStop(i / (colors.length - 1), colors[i])

      // Clear
      this._clear(canvas)

      // Draw spectrum bar with static gradient
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.moveTo(0, height)

      intensities.forEach((intensity, i) => {
        const x = (i + 0.5) * barW
        const y = (1 - intensity) * height
        ctx.lineTo(x, y)
      })

      ctx.lineTo(width, height)
      ctx.closePath()
      ctx.fill()
    },


    drawFall(intensities) {
      const canvas = this.$refs.fall
      const ctx    = canvas.getContext('2d')
      const width  = canvas.width
      const height = canvas.height

      // Shift
      ctx.drawImage(canvas, 0, 0, width, height, 0, 2, width, height)

      // Draw scanlines
      intensities.forEach((intensity, i) => {
        const hue     = (1.0 - intensity) * 200 // 200 (Blue) to 0 (Red)
        ctx.fillStyle = `hsla(${hue}, 100%, ${intensity * 60}%, 1)`
        ctx.fillRect(i * (width / this.bars), 0, (height / this.bars) + 1, 2)
      })
    },


    draw() {
      const intensities = this.computeIntensities()
      this.drawSpec(intensities)
      this.drawFall(intensities)
    }
  }
}
</script>


<template lang="pug">
.spectrum-analyzer
  canvas(ref="spec")
  canvas(ref="fall")
</template>


<style lang="stylus" scoped>
.spectrum-analyzer
  display flex
  flex 1
  flex-direction column
  overflow hidden
  min-height 0
  min-width 0
  height 100%

  canvas
    flex 1
    min-height 0
    width 100%
    display block
    image-rendering pixelated
</style>
