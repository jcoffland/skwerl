<script>
import Select from './Select.vue'
import Input  from './Input.vue'


const mimeTypes = {
  ogg:  'audio/ogg',
  acc:  'audio/mp4',
  webm: 'audio/webm',
  wav:  'audio/wav',
}


const swapExt = (name, ext) => {
  const i = name.lastIndexOf('.')
  return (i < 1 ? name : name.slice(0, i)) + '.' + ext
}


const parseDuration = str => {
  const p = str.split(':').map(Number).reverse()
  const s = p[0] || 0
  const m = p[1] || 0
  const h = p[2] || 0
  return (h * 3600) + (m * 60) + s
}


export default {
  props: ['audioCtx', 'audioNode', 'filename', 'active'],
  components: {Select, Input},


  data() {
    return {
      durationPat: "^(?:(?:(\\d+):)?(\\d+):)?(\\d+)$|^:(\\d+)$",
      duration:    '3:30',
      sec:         0,
      rec:         false,
      now:         0,
      fmt:         null,
      fmts:        [],
      file:        null,
      stream:      null,
      node:        null
    }
  },


  computed: {
    progress() {
      return this.sec ? Math.min((this.now / this.sec) * 100, 100) : 0
    },


    durationValid() {return new RegExp(this.durationPat).test(this.duration)},
  },


  mounted() {
    for (let [fmt, mime] of Object.entries(mimeTypes))
      if (MediaRecorder.isTypeSupported(mime))
        this.fmts.push(fmt)

    if (this.fmts.indexOf('wav') == -1) this.fmts.push('wav')
    this.fmt = this.fmts[0]
  },


  methods: {
    // Create a 44-byte WAV header
    makeWavHeader(size) {
      const b = new ArrayBuffer(44)
      const v = new DataView(b)
      const s = (str, off) => {
        for (let i = 0; i < str.length; i++)
          v.setUint8(off + i, str.charCodeAt(i))
      }

      s('RIFF', 0); v.setUint32(4, 36 + size, true); s('WAVE', 8)
      s('fmt ', 12); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
      v.setUint16(22, 1, true); v.setUint32(24, 44100, true)
      v.setUint32(28, 44100 * 2, true); v.setUint16(32, 2, true)
      v.setUint16(34, 16, true); s('data', 36); v.setUint32(40, size, true)

      return b
    },


    // Convert Float32 (-1.0 to 1.0) to Int16 (-32768 to 32767)
    floatTo16(floatArr) {
      const out = new Int16Array(floatArr.length)

      for (let i = 0; i < floatArr.length; i++) {
        const s = Math.max(-1, Math.min(1, floatArr[i]))
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
      }

      return out.buffer
    },


    async start() {
      try {
        const mime = mimeTypes[this.fmt]
        this.file = await window.showSaveFilePicker({
          suggestedName: swapExt(this.filename, this.fmt),
          types: [{
            description: 'Audio',
            accept: {[mime]: [`.${this.fmt}`]}
          }]
        })
        this.stream = await this.file.createWritable()

        this.message('Recording')

        this.rec    = true
        this.bytes  = 0
        this.startT = this.audioCtx.currentTime
        this.now    = 0
        this.sec    = parseDuration(this.duration)

        if (this.fmt == 'wav') await this.recordWav()
        else await this.recordMediaStream(mime)

      } catch (e) {
        console.log(e)
        this.message('Recording failed')
      }
    },


    addBytes(bytes) {
      this.bytes += bytes
      this.now = this.audioCtx.currentTime - this.startT
      return this.sec <= this.now
    },


    async recordWav() {
      this.node = this.audioCtx.createScriptProcessor(4096, 1, 1)
      this.audioNode.connect(this.node)
      this.node.connect(this.audioCtx.destination)

      // Write placeholder header (will overwrite at end with correct size)
      await this.stream.write(new ArrayBuffer(44))

      this.node.onaudioprocess = async e => {
        if (!this.rec) return
        const pcm16 = this.floatTo16(e.inputBuffer.getChannelData(0))
        await this.stream.write(pcm16)
        if (this.addBytes(pcm16.byteLength)) this.stop()
      }
    },


    async stopWav() {
      if (this.node) this.node.disconnect()

      if (this.stream) {
        // Seek to start and write the real header with final size
        await this.stream.write({
          type: 'write',
          position: 0,
          data: this.makeWavHeader(this.bytes)
        })

        await this.stream.close()
        this.message('Audio saved')
      }
    },


    async recordMediaStream(mime) {
      const dest = this.audioCtx.createMediaStreamDestination()
      this.audioNode.connect(dest)
      this.recorder = new MediaRecorder(dest.stream, {mimeType: mime})

      this.recorder.ondataavailable = async e => {
        if (0 < e.data.size) await this.stream.write(e.data)
        if (this.addBytes(e.data.size)) this.stop()
      }

      this.recorder.onstop = async () => {
        await this.stream.close()
        this.message('Audio saved')
      }

      this.recorder.start(250) // ms
    },


    stopMediaStream() {if (this.recorder) this.recorder.stop()},


    async stop() {
      if (!this.rec) return
      this.rec = false
      this.sec = 0
      this.message('Saving audio')
      if (this.fmt == 'wav') await this.stopWav()
      else this.stopMediaStream()
    },


    changeFormat(fmt) {
      if (this.rec) return
      this.fmt = fmt
    },


    message(msg) {this.$emit('msg', msg)},
  }
}
</script>


<template lang="pug">
.recorder(:class="{recording: rec, active}", :inert="!active")
  .rec-left
    button(@click="rec ? stop() : start()",
        :disabled="!durationValid || !active")
      span {{rec ? 'STOP' : 'REC'}}
      .dot

    Select.audio-fmt(v-model="fmt", :choices="fmts", @change="changeFormat",
      :disabled="rec")

  .rec-right
    Input(v-model="duration", :disabled="rec", :pattern="durationPat")

    .rec-progress(v-if="rec")
      .bar(:style="{width: progress + '%'}")
</template>


<style lang="stylus">
@keyframes rec-blink
  0%, 100%
    background #f00
  50%
    background #000

.recorder
  display flex
  flex-direction row
  font-family 'Courier New', monospace
  background #111
  border-radius 4px
  height 40px

  .rec-left, .rec-right
    flex 1
    display flex
    flex-direction column
    height 100%

  .rec-left
    gap 0

    > *
      font-size 8pt
      height 50%
      border 0
      margin 0

    > button
      display flex
      background #111
      color #eee
      cursor pointer
      width 6em
      margin 0
      align-items center
      justify-content right
      border-radius 0
      border-top-left-radius 4px

      .dot
        background #f00
        border-radius 50%
        display inline-block
        height 8px
        margin-left 6px
        margin-right 1px
        width 8px

    .audio-fmt
      flex 1
      display flex
      color #5ccacb
      font-size 10pt
      font-weight bold
      align-items center
      justify-content center
      text-transform uppercase

      .control
        flex 1
        width 5em
        border 0
        border-radius 0
        border-bottom-left-radius 4px
        background #111
        justify-content right

        &:hover
          background #666

        .arrow
          height 24px
          margin-top -4px

  .rec-right
    > .input
      flex 1
      font-size 12pt
      font-weight bold
      width 4.5em
      background #000
      text-align center
      border-top-right-radius 4px
      border-bottom-right-radius 4px

    .rec-progress
      height 4px
      margin-top -4px
      background #181818
      border-bottom-right-radius 4px
      overflow hidden

      .bar
        background #00f7ff
        box-shadow 0 0 10px #00f7ff
        height 100%

  &.recording .dot
    animation rec-blink 0.5s steps(1) infinite
</style>
