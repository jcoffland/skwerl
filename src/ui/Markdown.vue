<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {renderMarkdown} from '../algo/markdown.js'


// Rendered Markdown, wherever the app shows any: a comment box on the patch, a
// control's help in the inspector.  Presentation lives here and nowhere else --
// a caller sizes the box and says what goes in it.
//
// The source is escaped and no raw HTML is passed through (see markdown.js),
// which is what makes `v-html` safe on text out of a project file.
export default {
  name: 'Markdown',


  props: {
    text: {type: String, default: ''},
    // Wrap paragraphs rather than keeping the source's line breaks: for prose
    // written to fit its source, not to a shape someone chose (see markdown.js)
    soft: {type: Boolean, default: false},
  },


  computed: {
    html() {return renderMarkdown(this.text, this.soft)},
  },
}
</script>


<template lang="pug">
.markdown(v-html="html")
</template>


<style lang="stylus">
.markdown
  flex 1
  min-height 0
  min-width 0
  padding 2px 4px
  overflow auto
  font-size 9pt
  // More leading than print's 1.35, because this is light text on a dark
  // ground: the glyphs bloom into the line under them, and the lines run
  // together at a spacing that reads fine on paper.
  line-height 1.5
  color #ccc
  text-align left
  cursor default
  user-select none
  word-wrap break-word

  > *:first-child
    margin-top 0

  > *:last-child
    margin-bottom 0

  // The loop region's amber (see components/TimeRuler.vue).  A heading is what
  // a page is SCANNED by, and at #eee it differed from the text by weight alone
  // -- which is the one signal a bold run in the text uses too.  Not the
  // electric blue: that is a LINK here, and two roles in one colour is neither.
  h1, h2, h3, h4, h5, h6
    margin 0.4em 0 0.25em
    color #dec861
    line-height 1.2

  h1
    font-size 1.5em
  h2
    font-size 1.3em
  h3
    font-size 1.15em
  h4, h5, h6
    font-size 1em

  // A paragraph break is the only thing separating two, so it has to read as
  // one -- at 0.35em a help text and a note were both a wall (Joseph,
  // 2026-09-04)
  p
    margin 0.85em 0

  // The paragraphs' own spacing, since a list is one: an intro paragraph and
  // the list under it collapse to a single break either way
  ul, ol
    margin 0.85em 0
    padding-left 1.4em

    // Separate points, and without this they read as one block.  Less than the
    // space around the list, so the list still holds together as one thing.
    li + li
      margin-top 0.3em

    // A list INSIDE one is part of its item, so it keeps the tight spacing
    ul, ol
      margin 0.2em 0

  // Underlined, not blue alone: a colour is the one thing a reader may not be
  // able to see, and it is now also what a heading is.  Faint, and set off the
  // baseline, so a page of prose with links in it is still a page of prose.
  a
    color #4a9eff
    text-decoration underline
    text-decoration-color rgba(74, 158, 255, 0.4)
    text-underline-offset 2px

  code
    padding 0 2px
    border-radius 2px
    background #1a1a1a
    font-family monospace

  pre
    margin 0.35em 0
    padding 3px 5px
    border-radius 3px
    background #1a1a1a
    overflow auto

    code
      padding 0
      background none

  table
    margin 0.35em 0
    border-collapse collapse

    th, td
      padding 1px 5px
      border 1px solid #444

    th
      background #2a2a2a
      color #eee

  blockquote
    margin 0.35em 0
    padding-left 6px
    border-left 2px solid #555
    color #aaa

  hr
    margin 0.5em 0
    border none
    border-top 1px solid #444

  del
    color #888
</style>
