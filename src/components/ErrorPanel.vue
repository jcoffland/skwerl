<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import MediaGallery from './MediaGallery.vue'
import {KINDS, SOURCES} from '../engine/MediaRegistry.js'
import {mediaErrors, mediaHolders, notices as loadNotices}
  from '../engine/projectErrors.js'
import {relinkFields, bagPatch} from '../engine/relink.js'
import {copyOf} from '../engine/carry.js'


// What is wrong with the project, as a tab of the bottom panel -- missing media
// so far (see engine/projectErrors.js).
//
// The point of it is that this used to be a console line.  A component whose
// file is gone falls back to its default and goes on playing, which is the
// right thing to do and completely silent: the patch is quietly not the patch
// that was saved.
//
// Mounted only while its tab is on show, and its tab exists only while there is
// something in the store, so there is nothing here to tear down.
export default {
  name:       'ErrorPanel',
  components: {MediaGallery},


  data() {return {browsing: null}},   // the entry being located, if any


  computed: {
    errors() {return mediaErrors()},

    // ...and what a LOAD could not carry over, which has no fix: nothing can be
    // pointed anywhere, so it says what went and which component it went from
    // (see engine/projectErrors.noticed)
    notices() {return loadNotices()},

    // What the head says.  Two conditions with one tab between them, so it
    // names whichever there is and counts both where there are both.
    headline() {
      const n = this.errors.length, m = this.notices.length
      const files = `${n} missing ${n == 1 ? 'file' : 'files'}`

      if (!n) return `${m} ${m == 1 ? 'notice' : 'notices'}`

      return m ? `${files}, ${m} ${m == 1 ? 'notice' : 'notices'}` : files
    },
  },


  methods: {
    icon(err)  {return KINDS[err.kind]?.icon ?? 'fa-file-o'},
    label(err) {return KINDS[err.kind]?.label ?? err.kind},
    where(err) {return SOURCES[err.source]?.label ?? err.source},


    // The component a holder names, which may be inside a compound -- the key
    // is a path of ids, the same one an edit is addressed by
    compName(cid) {
      let comps = this.$root.graph?.components
      let comp  = null

      for (const id of String(cid).split('/')) {
        comp  = comps?.[id]
        comps = comp?.data?.graph?.components
      }

      return comp?.name || cid
    },


    who(err) {
      const names =
        [...new Set(mediaHolders(err).map(h => this.compName(h.cid)))]

      return names.length > 2 ? `${names.length} components` : names.join(', ')
    },


    // Every one of them by its full path, for the hover: `who` has room for two
    // names and a patch may reference one file from a dozen places
    at(err) {return mediaHolders(err).map(h => h.cid).join('\n')},


    onPick(files) {
      if (files?.[0]) this.relink(this.browsing, files[0])
      this.browsing = null
    },


    // Every holder of the missing file at once: the same file referenced from
    // three components is ONE problem to whoever is looking at it, and a button
    // that fixed a third of it would be lying.
    //
    // One edit each, so one undo step each -- there is no batched command.
    // `mediaHolders` hands back a list of its own, which is what makes this
    // safe: an edit resolves media synchronously on its way through, and that
    // prunes the very entry being read (see MediaResolve.load).
    async relink(err, file) {
      // A document copied in, as anywhere one enters (see engine/carry.js)
      const copy = await copyOf(file.uri)
      if (!copy) return this.$root.message(`Could not read ${file.name}`)

      const next    = copy.src ? relinkFields(err.kind, copy.src, file.name)
        : {...copy, src: null}
      const holders = mediaHolders(err)

      for (const h of holders) {
        const {patch, inverse} = bagPatch(h.data, h.path, next)

        this.$root.command('edit',
          {id: h.cid, port: h.port, patch, inverse, desc: 'relink media'})
      }
    },
  },
}
</script>


<template lang="pug">
.error-panel(v-help)
  .ep-head
    .fa.fa-exclamation-triangle
    span {{headline}}

  p.ep-hint(v-if="errors.length").
    The project asks for media this machine does not have.  Each component is
    playing its default instead, so the patch is not the one that was saved.
    Locate the file to point it somewhere it exists.

  .ep-rows
    .ep-row(v-for="e in errors", :key="e.uri")
      .fa.ep-icon(:class="icon(e)", :title="label(e)")
      .ep-what
        .ep-name {{e.name}}
        .ep-path {{where(e)}} · {{e.path}}
      .ep-who(:title="at(e)") {{who(e)}}
      button.ep-fix(@click="browsing = e") Locate…

    //- ...and the ones with nothing to fix, which is why they have no button
    .ep-row(v-for="n in notices", :key="n.key")
      .fa.ep-icon.fa-info-circle
      .ep-what
        .ep-name {{n.text}}
      .ep-who(:title="n.cid") {{compName(n.cid)}}

  MediaGallery(v-if="browsing", :kind="browsing.kind",
    :title="`Locate ${browsing.name}`", @pick="onPick",
    @close="browsing = null")
</template>


<style lang="stylus">
.error-panel
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  padding 10px 16px

  .ep-head
    display flex
    align-items center
    gap 8px
    flex none
    font-size 14px
    font-weight 600
    color #fff

    .fa
      color #e0a030

  .ep-hint
    flex none
    margin 6px 0 10px
    max-width 62em
    font-size 11px
    color #888

  .ep-rows
    flex 1
    min-height 0
    overflow auto

  .ep-row
    display flex
    align-items center
    gap 10px
    padding 5px 8px
    border-bottom 1px solid #1e1e1e

    &:hover
      background #171717

    .ep-icon
      flex none
      width 16px
      text-align center
      color #777

    .ep-what
      flex 1
      min-width 0

    .ep-name
      font-size 12px
      color #e0e0e0
      overflow hidden
      white-space nowrap
      text-overflow ellipsis

    .ep-path
      font-size 10px
      color #777
      overflow hidden
      white-space nowrap
      text-overflow ellipsis

    .ep-who
      flex none
      max-width 14em
      font-size 11px
      color #999
      overflow hidden
      white-space nowrap
      text-overflow ellipsis

    // The look is `.panel-bar button`'s, restated because this one is in a ROW
    // and not on a bar -- but it is the same control and has to read as one
    // (see base.styl)
    .ep-fix
      flex none
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 3px 8px
      font-size 12px
      line-height 1
      cursor pointer

      &:hover
        background #3a3a3a
</style>
