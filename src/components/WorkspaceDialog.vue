<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog         from './Dialog.vue'
import ProgressDialog from './ProgressDialog.vue'
import Toggle         from './Toggle.vue'
import {BlobSink}     from '../engine/zip.js'
import {scan, exportSpace, importSpace, EXT} from '../engine/Workspace.js'
import {download}     from '../engine/mediaSave.js'

// Both directions of a .skwerlspace: what is in this browser, or what is in a
// file, as the same five rows.  Media always travels; the rest is the user's
// call, because recordings are most of the size and the autosaved session is
// this browser's open project, not their work.

const GROUPS = [
  {key: 'media', icon: 'database', unit: 'item',
    label: 'Projects, libraries & media', fixed: true},
  {key: 'recordings', icon: 'microphone', unit: 'clip', label: 'Recordings'},
  {key: 'versions', icon: 'history', unit: 'version', label: 'Saved versions'},
  {key: 'session', icon: 'clock-o', unit: 'item', label: 'Autosaved session'},
  {key: 'settings', icon: 'cog', unit: 'setting',
    label: 'Settings & preferences'},
]


const size = n =>
  1e9 <= n ? `${(n / 1e9).toFixed(2)} GB`
    : 1e6 <= n ? `${(n / 1e6).toFixed(1)} MB`
      : 1e3 <= n ? `${Math.round(n / 1e3)} KB` : `${n} B`


const plural = (n, unit) => `${n} ${unit}${n == 1 ? '' : 's'}`


export default {
  name:       'WorkspaceDialog',
  components: {Dialog, ProgressDialog, Toggle},


  data() {
    return {
      mode:    'export',
      groups:  null,
      created: '',
      opts:    {},
      result:  null,
      rows:    GROUPS,
    }
  },


  computed: {
    importing() {return this.mode == 'import'},


    title() {
      return this.importing ? 'Import Workspace' : 'Export Workspace'
    },


    // Settings are counted, not weighed: a few hundred bytes of preferences
    // next to a gigabyte of audio is noise.
    total() {
      let bytes = 0
      if (!this.groups) return bytes

      for (const row of GROUPS)
        if (this.selected(row)) bytes += this.groups[row.key].bytes

      return bytes
    },


    // Nothing to write is not an export
    valid() {return GROUPS.some(row => this.selected(row) &&
      this.groups?.[row.key].count)},
  },


  methods: {
    size,


    count(row) {
      const group = this.groups?.[row.key] ?? {count: 0, bytes: 0}

      return group.count ? plural(group.count, row.unit) +
        (row.key == 'settings' ? '' : ` · ${size(group.bytes)}`) : 'none'
    },


    selected(row) {return row.fixed || !!this.opts[row.key]},


    // `space` is what readSpace() returned; export scans the store itself.
    // It is held off the reactive data on purpose: an item's meta would come
    // back a Proxy, and IndexedDB cannot store one -- structured clone throws
    // on the first write and the whole import comes to nothing.
    async open(mode, space = null) {
      this.mode    = mode
      this._space  = space
      this.groups  = space ? space.groups : (await scan()).groups
      this.created = space?.created
        ? new Date(space.created).toLocaleString([],
          {dateStyle: 'medium', timeStyle: 'short'}) : ''
      this.result  = null

      // Everything the file or the store actually has, on by default
      this.opts = {replace: false}
      for (const row of GROUPS)
        this.opts[row.key] = !!this.groups[row.key].count

      await this.$refs.dialog.open()

      return this.result
    },


    async run() {
      if (!this.valid) return
      if (this.importing) return this.runImport()
      return this.runExport()
    },


    // The picker first, while the click's user gesture is still good.  With a
    // file to stream into, the archive is never held whole.
    async runExport() {
      const name = `skwerl ${new Date().toISOString().slice(0, 10)}${EXT}`
      let sink

      try {
        if (window.showSaveFilePicker) {
          const file = await window.showSaveFilePicker({suggestedName: name,
            types: [{description: 'Skwerl workspace',
              accept: {'application/zip': [EXT]}}]})
          sink = await file.createWritable()

        } else sink = new BlobSink

      } catch (e) {
        if (e.name != 'AbortError') this.done(`Could not save: ${e.message}`)
        return
      }

      const prog = this.$refs.progress
      prog.open('Collecting')

      try {
        const n = await exportSpace(sink, this.opts, prog)
        if (sink.blob) download(name, sink.blob)
        this.done(`Exported ${plural(n, 'item')}`)

      } catch (e) {
        console.error('Workspace export failed', e)
        await sink.abort?.()      // drop the half-written file
        this.done(prog.stopped() ? 'Export cancelled'
          : `Export failed: ${e.message}`)

      } finally {prog.close()}
    },


    // A cancelled import leaves what it had already written; the store is
    // item by item and there is nothing to roll back to.
    async runImport() {
      const prog = this.$refs.progress
      prog.open('Reading')

      try {
        const res = await importSpace(this._space, this.opts, prog)
        this.done(`Imported ${plural(res.count, 'item')}`, res)

      } catch (e) {
        console.error('Workspace import failed', e)
        this.done(prog.stopped() ? 'Import cancelled'
          : `Import failed: ${e.message}`)

      } finally {prog.close()}
    },


    done(msg, res = {}) {
      this.result = {...res, msg}
      this.$refs.dialog.close()
    },


    close() {this.$refs.dialog.close()},
  },
}
</script>


<template lang="pug">
Dialog.workspace-dialog(ref="dialog", :icon="importing ? 'upload' : 'download'",
  :title="title")
  .space-note(v-if="importing") Saved {{created}}
  .space-note(v-else) Everything this browser holds, in one file

  .space-row(v-for="row in rows", :key="row.key",
    :inert="!groups?.[row.key].count")
    .fa(:class="`fa-${row.icon}`")

    .space-what
      label {{row.label}}
      .space-size {{count(row)}}

    .space-always(v-if="row.fixed") always
    Toggle(v-else, v-model="opts[row.key]")

  .space-total(v-if="!importing") Total {{size(total)}}

  .setting-group(v-if="importing")
    label Existing
    select(v-model="opts.replace")
      option(:value="false") Merge — keep what is not in the file
      option(:value="true") Replace — clear each kind first

  template(#footer)
    button.cancel-button(@click="close")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="!valid", @click="run")
      .fa(:class="importing ? 'fa-upload' : 'fa-download'")
      label {{importing ? 'Import' : 'Export'}}

  ProgressDialog(ref="progress")
</template>


<style lang="stylus">
.workspace-dialog
  max-width 480px

  .space-note
    color #888
    font-size 9pt
    margin-bottom 12px

  .space-row
    display flex
    align-items center
    gap 12px
    padding 8px 0
    border-top 1px solid #222

    &[inert]
      opacity 0.4

    > .fa
      color #9cf
      width 16px
      margin 0

    .space-what
      flex 1

      label
        display block

      .space-size
        color #888
        font-size 9pt

    .space-always
      color #666
      font-size 9pt

  .space-total
    text-align right
    margin-top 12px
    font-family monospace
    color #ccc

  .setting-group
    display flex
    align-items center
    gap 10px
    margin-top 16px

    label
      color #aaa

    select
      flex 1
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      border-radius 3px
      padding 4px 6px
</style>
