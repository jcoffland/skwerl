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
    this.first = true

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


    draw() {
      const specC   = this.$refs.spec
      const fallC   = this.$refs.fall
      const specCtx = specC.getContext('2d')
      const fallCtx = fallC.getContext('2d')
      const sw      = specC.width
      const sh      = specC.height
      const fw      = fallC.width
      const fh      = fallC.height
      const barW    = sw / this.bars
      const min     = this.fftMin
      const max     = this.fftMax

      // Static gradient
      const staticGrad = specCtx.createLinearGradient(0, sh, 0, 0)
      const grad = ['#833ab4', '#fd1d1d', '#fcb045']
      //const grad = ['#2a7b9b', '#57c785', '#edd353']
      for (let i = 0; i < grad.length; i++)
        staticGrad.addColorStop(i / (grad.length - 1), grad[i])

      // Shift waterfall
      fallCtx.drawImage(fallC, 0, 0, fw, fh, 0, 2, fw, fh)

      // Main draw loop
      specCtx.fillStyle = '#000'
      specCtx.fillRect(0, 0, sw, sh)

      if (this.first) {
        this.first = false
        fallCtx.fillRect(0, 0, sw, sh)
      }

      this.binMap.forEach((range, i) => {
        let mag   = 0
        let count = 0

        for (let b = range.start; b <= range.end; b++)
          if (this.fft[b] !== undefined) {
            mag += this.fft[b]
            count++
          }

        const finalMag  = count ? mag / count : (this.fft[range.start] || min)
        const intensity = Math.max(0, (finalMag - min) / (max - min))
        const barH      = intensity * sh

        // Draw spectrum bar with static gradient
        specCtx.fillStyle = staticGrad
        specCtx.fillRect(
          Math.round(i * barW), sh - barH, Math.round(barW), barH)

        // Draw waterfall scanline
        const hue = (1.0 - intensity) * 200 // 200 (Blue) to 0 (Red)
        fallCtx.fillStyle = `hsla(${hue}, 100%, ${intensity * 60}%, 1)`
        fallCtx.fillRect(i * (fw / this.bars), 0, (fw / this.bars) + 1, 2)
      })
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
  align-items stretch
  flex-direction column
  overflow hidden
  min-width 0
  min-height 0
  flex 1

  canvas
    display block
    height 50%
    image-rendering pixelated
</style>
