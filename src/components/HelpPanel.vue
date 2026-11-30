<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Markdown from '../ui/Markdown.vue'
import help     from '../help/panel.js'
import {helpText, loadAll, searchHelp, refLabel, snippet}
  from '../help/index.js'

// Said in the box rather than left blank: an empty panel reads as a broken one
const NONE = '*Nothing written for this one yet.*'

// Refs already reported, so a missing section is named once and not on every
// pass of the pointer
const said = new Set


// What the pointer is over, explained.  A column down the right of the editing
// area, beside the library and the full height of it -- the two boxes it
// replaced were columns of two panels, so a control only explained itself while
// the panel it happened to be in was the one on show.
//
// Two ways to reach a text, and the `?` says which is live:
//
//  - FOLLOW the pointer, which is what it does by default.  Every ref comes
//    from the DOM (see help/panel.js), so a part of the UI is documented by
//    declaring where its text lives and writing it -- nothing here changes.
//  - HOLD STILL, and search.  A search returns refs, so picking a result is
//    the same thing as hovering whatever answers to it -- which is the only way
//    to read about something the pointer would have to travel through the rest
//    of the UI to reach, or about a component that is not in the patch at all.
//
// It has no close button: the divider beside it collapses it, and F1 brings it
// back where it was.  A panel that can only be shut from inside itself is one
// you cannot get back to (see PanelDivider).
export default {
  name:       'HelpPanel',
  components: {Markdown},


  data() {
    return {
      help,
      dev:     import.meta.env.DEV,
      query:   '',
      results: [],
    }
  },


  computed: {
    // `helpText` is looking a file up, so it answers undefined while one is on
    // its way and this fills in when it lands (see src/help/index.js).  Blank
    // rather than "nothing written" in the meantime: the placeholder would
    // flash on every pass of the pointer.
    text() {
      const text = helpText(help.chain)
      return text === undefined ? '' : text ?? NONE
    },


    // The list replaces the text while there is a search to show.  Not beside
    // it: the panel is one column wide, and a result is picked to be read.
    searching() {return !help.follow && 1 < this.query.trim().length},
  },


  methods: {
    label: refLabel,
    line:  snippet,


    // Every file is read to search them, so it happens on the way in to a
    // search and not on the way in to the app (see loadAll)
    async onQuery() {
      await loadAll()
      this.results = searchHelp(this.query)
    },


    // Picking a result is hovering it: the panel holds a ref either way
    pick(r) {
      help.show([{ref: r.ref}], refLabel(r.ref))
      this.query = ''
      this.results = []
    },


    // Following again drops the search: the pointer is about to answer, and a
    // list left up would be a list of what was asked before
    toggleFollow() {
      help.setFollow(!help.follow)
      if (help.follow) {this.query = ''; this.results = []}
      else this.$nextTick(() => this.$refs.search?.focus())
    },
  },


  watch: {
    // A ref that nothing answers is invisible from the app -- the box says
    // "nothing written" whether the section is missing or the whole file is --
    // so in dev it is said once where whoever is writing the help will see it.
    // Here rather than in the resolver: only what is actually SHOWN is worth
    // reporting, and only once its file has been given the chance to land.
    text(text) {
      const ref = help.ref
      if (!this.dev || !ref || text != NONE || said.has(ref)) return

      said.add(ref)
      console.warn(`No help written for ${ref}`)
    },
  },
}
</script>


<template lang="pug">
.help-panel
  .hp-head
    //- Whether the pointer drives the panel.  Its own help is on it, which is
    //- what makes the mode explain itself while the mode is on.
    .hp-follow(v-help="'tool.follow'", :class="{on: help.follow}",
      title="Follow the pointer — off, the panel holds still and searches",
      @click="toggleFollow") ?

    //- Read-only rather than disabled while the pointer is driving: a disabled
    //- control dispatches no mouse events at all, so this one could not have
    //- explained itself in the mode it is greyed out in
    input.hp-search(v-help="'part.search'", ref="search", v-model="query",
      :readonly="help.follow", :class="{off: help.follow}", spellcheck="false",
      :placeholder="help.follow ? 'following the pointer' : 'search the help'",
      :title="help.follow ? 'Turn ? off to search the help' : ''",
      @input="onQuery", @keyup.esc="query = ''")

  //- What a search found, in place of a text: a row per section, named by what
  //- it is about with a line of what it says
  .hp-results(v-if="searching")
    .hp-none(v-if="!results.length") Nothing matches “{{query}}”
    .hp-hit(v-for="r in results", :key="r.ref", @click="pick(r)")
      .hp-hit-name {{label(r.ref)}}
      .hp-hit-line {{line(r.text)}}

  template(v-else)
    .hp-title {{help.label || 'Help'}}
    //- Which section to write, for whoever is writing it
    .hp-ref(v-if="dev && help.ref") {{help.ref}}
    Markdown(:text="text", soft)
</template>


<style lang="stylus">
// The Markdown scrolls itself, so the column only has to hold it
.help-panel
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  overflow hidden
  padding 6px 8px

  .hp-head
    flex none
    display flex
    align-items center
    gap 6px
    margin-bottom 5px

    .hp-follow
      flex none
      width 20px
      height 20px
      display flex
      align-items center
      justify-content center
      border 1px solid #3a3a3a
      border-radius 3px
      background #1a1a1a
      color #888
      font-size 12px
      font-weight bold
      cursor pointer
      user-select none

      &:hover
        color #fff

      &.on
        border-color #5ccacb
        color #5ccacb

    .hp-search
      flex 1
      min-width 0
      background #000
      border 1px solid #3a3a3a
      border-radius 3px
      padding 2px 5px
      color #ddd
      font-size 9pt
      outline none

      &:focus
        border-color #4a9eff

      &.off
        background #141414
        color #555
        border-color #2a2a2a
        cursor default

  // This IS the page's heading -- the section's own `##` is what became it (see
  // help/index.helpText) -- so it is the colour a heading in the text is
  .hp-title
    flex none
    margin-bottom 4px
    padding-bottom 4px
    border-bottom 1px solid #2a2a2a
    // Over the text it heads, which is 10pt here
    font-size 11pt
    color #dec861
    text-transform capitalize
    overflow hidden
    text-overflow ellipsis
    white-space nowrap

  .hp-ref
    flex none
    margin-bottom 3px
    font-family monospace
    font-size 7pt
    color #556

  .hp-results
    flex 1
    min-height 0
    overflow-y auto

    .hp-none
      padding 6px 2px
      font-size 8pt
      color #666

    .hp-hit
      padding 3px 4px
      border-radius 3px
      cursor pointer

      &:hover
        background #1c2733

      .hp-hit-name
        font-size 9pt
        color #cde

      .hp-hit-line
        font-size 8pt
        color #777
        overflow hidden
        text-overflow ellipsis
        white-space nowrap

  // The one place in the app where the text IS a document: a port's range, an
  // expression out of an editor's help, a name to paste somewhere.  `body` turns
  // selection off everywhere -- every other drag in the app is a gesture and
  // used to leave a smear of highlight behind it (see base.styl) -- so it is
  // turned back on here, webkit prefix and all.
  .hp-title, .markdown
    user-select text
    -webkit-user-select text

  // Bigger than the shared 9pt: everywhere else a text is a caption on
  // something you are looking at, and here it is the thing you are reading.  A
  // caption can be small; a page of 12px prose is a page nobody reads.
  .markdown
    padding 0
    cursor auto
    font-size 10pt
</style>
