<script>
import Dialog     from './Dialog.vue'
import WaveEditor from './WaveEditor.vue'
import recordings, {MAX_RECORDINGS} from '../engine/RecordingStore.js'

// The automatic recordings.  Selecting one opens the editor on it, which is
// where trimming and export live; this list only saves clips whole, verbatim,
// in whatever format they were captured in.

const clock = sec => {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec - m * 60)

  return `${m}:${String(s).padStart(2, '0')}`
}


const when = ms => new Date(ms).toLocaleString([],
  {dateStyle: 'medium', timeStyle: 'short'})


export default {
  name: 'RecordingsDialog',
  components: {Dialog, WaveEditor},
  emits: ['msg'],


  data() {
    return {
      recs:    [],
      clip:    null,
      usage:   0,
      quota:   0,
      confirm: false,
      max:     MAX_RECORDINGS,
    }
  },


  computed: {
    used() {
      const mb = this.usage / 1e6

      return 1000 < mb ? `${(mb / 1000).toFixed(2)} GB`
        : `${mb.toFixed(1)} MB`
    },


    room() {
      return this.quota ? `${(this.quota / 1e9).toFixed(1)} GB available` : ''
    },
  },


  methods: {
    async open() {
      await this.refresh()
      await this.$refs.dialog.open()
      this.clip = null            // drop the decoded audio when it closes
    },


    async refresh() {
      const all = await recordings.list()
      this.recs = all.filter(r => r.done)

      const {usage, quota} = await recordings.usage()
      this.usage = usage
      this.quota = quota
    },


    size(rec) {return `${(rec.size / 1e6).toFixed(1)} MB`},
    clock,
    when,


    async select(rec) {
      if (this.clip?.id == rec.id) return this.clip = null

      this.clip = {...rec, blob: await recordings.blob(rec.id)}
    },


    // The picker first, while the click's user gesture is still good
    async save(rec) {
      const mime = rec.mime.split(';')[0]

      try {
        const file = await window.showSaveFilePicker({
          suggestedName: `${rec.name}.${rec.ext}`,
          types: [{description: 'Audio', accept: {[mime]: [`.${rec.ext}`]}}],
        })

        const stream = await file.createWritable()
        await stream.write(await recordings.blob(rec.id))
        await stream.close()

        this.$emit('msg', 'Recording saved')

      } catch (e) {
        if (e.name != 'AbortError')
          this.$emit('msg', `Could not save: ${e.message}`)
      }
    },


    async remove(rec) {
      if (this.clip?.id == rec.id) this.clip = null
      await recordings.remove(rec.id)
      await this.refresh()
    },


    async removeAll() {
      if (!this.confirm) {
        this.confirm = true
        setTimeout(() => this.confirm = false, 4000)
        return
      }

      this.confirm = false
      this.clip    = null
      await recordings.clear()
      await this.refresh()
    },
  }
}
</script>


<template lang="pug">
Dialog.recordings-dialog(ref="dialog", icon="microphone", title="Recordings")
  .rec-empty(v-if="!recs.length")
    | Nothing recorded yet.  Every session is captured while the audio engine
    | runs, and the last {{max}} are kept here.

  .rec-list(v-else)
    .rec-row(v-for="rec in recs", :key="rec.id",
        :class="{open: clip?.id == rec.id}", @click="select(rec)")
      .fa(:class="clip?.id == rec.id ? 'fa-caret-down' : 'fa-caret-right'")

      .rec-name {{rec.project}}
      .rec-when {{when(rec.date)}}
      .rec-len {{clock(rec.sec)}}
      .rec-size {{size(rec)}}

      button(@click.stop="save(rec)", title="Save this clip to disk as it was recorded")
        .fa.fa-save
      button(@click.stop="remove(rec)", title="Delete this clip")
        .fa.fa-trash

  WaveEditor(v-if="clip", :key="clip.id", :clip="clip",
    @msg="$emit('msg', $event)")

  template(#footer)
    .rec-usage {{used}} used{{room ? ` — ${room}` : ''}}

    button.cancel-button(v-if="recs.length", @click="removeAll")
      .fa.fa-trash
      label {{confirm ? 'Click again to confirm' : 'Delete All'}}

    button.cancel-button(@click="$refs.dialog.close()")
      .fa.fa-times
      label Close
</template>


<style lang="stylus">
.recordings-dialog
  max-width 900px

  .rec-empty
    color #888
    font-size 12px
    padding 10px

  .rec-list
    display flex
    flex-direction column
    gap 2px

  .rec-row
    display flex
    gap 8px
    align-items center
    padding 6px 8px
    border-radius 4px
    background #333
    cursor pointer
    font-size 12px

    &:hover
      background #3a3a3a

    &.open
      background #3a4a4a

    .fa
      margin 0

    .rec-name
      flex 1
      white-space nowrap
      overflow hidden
      text-overflow ellipsis

    .rec-when
      color #aaa

    .rec-len, .rec-size
      font-family monospace
      color #888
      text-align right
      width 5em

    button
      background transparent
      border 0
      color #aaa
      cursor pointer
      padding 2px 4px
      border-radius 3px

      &:hover
        background #555
        color #fff

  .wave-editor
    margin-top 12px
    border-top 1px solid #3a3a3a
    padding-top 12px

  .rec-usage
    flex 1
    font-size 11px
    color #888
    align-self center
</style>
