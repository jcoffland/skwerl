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
  line-height 1.35
  color #ccc
  text-align left
  cursor default
  user-select none
  word-wrap break-word

  > *:first-child
    margin-top 0

  > *:last-child
    margin-bottom 0

  h1, h2, h3, h4, h5, h6
    margin 0.4em 0 0.25em
    color #eee
    line-height 1.2

  h1
    font-size 1.5em
  h2
    font-size 1.3em
  h3
    font-size 1.15em
  h4, h5, h6
    font-size 1em

  p
    margin 0.35em 0

  ul, ol
    margin 0.25em 0
    padding-left 1.4em

  a
    color #4a9eff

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
