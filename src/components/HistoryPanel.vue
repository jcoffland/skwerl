<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panel     from './panelState.js'
import {inScope} from '../engine/History.js'

// Config segments that say where a value is kept, not what it is
const SKIP = new Set(['data', 'inputs', 'state'])


// A config path as a person reads it: `data/lanes/3/clips/2` -> `lanes 3 ›
// clips 2`.  An index joins the key it indexes.
function humanPath(path) {
  const out = []

  for (const s of path.split('/'))
    if (!s || SKIP.has(s)) continue
    else if (/^\d+$/.test(s) && out.length) out[out.length - 1] += ` ${s}`
    else out.push(s)

  return out.join(' › ')
}


// A tag's component and what of it (see engine/History.js).  A scope's prefix
// parses the same, its trailing `/` dropped: `c3/` is the inside of `c3`.
function parseTag(t) {
  const [, id, kind, rest] = /^(.*?)([:#@]|$)(.*)$/.exec(t)
  const part = kind == '#' ? 'position' : kind == '@' ? 'wires'
    : kind == ':' ? humanPath(rest) : ''

  return {id: id.replace(/\/$/, ''), part}
}


const clock = time => new Date(time).toTimeString().slice(0, 8)


// The document's undo history, as a tab of the bottom panel: every change,
// newest at the top, grouped by the editor visit it was made in (see
// docs/Undo_and_Versions.md, part 4).
//
// A row is a PLACE: clicking one goes back to just after it, a greyed one
// forward to it.  Undone rows stay where they were rather than a marker saying
// where "now" is, because undo from an editor takes entries out of order and
// there may be no one place it would go.
//
// The History is not reactive; `histRev` is what says it changed.  Mounted only
// while its tab is on show, so nothing is kept.
export default {
  name: 'HistoryPanel',


  data() {
    return {
      only: false,   // just what the editor with the keyboard touched
      fold: {},      // group key -> collapsed, where it was toggled
      busy: false,   // a step on its way, whose flags have not yet landed
    }
  },


  computed: {
    // Read again on every change: the tab can be the one on show at the first
    // render, before App has made its histories
    hist() {
      this.$root.histRev
      return this.$root.docHistory()
    },


    // The editor with the keyboard: the view claimed on this panel, kept
    // mounted while this tab is on show, or else the compound the grid is in.
    // At the root the grid's is everything, and there is nothing to narrow.
    scope() {
      const at = panel.view?.id
      if (at != undefined) return this.$root.scopeOf(at)
      const s = this.$root.gridScope()
      return s[0] ? s : null
    },


    scopeName() {
      return panel.view?.label ?? this.tied(this.scope ?? []).short
    },


    // What the list shows and a click steps in: the filter's, or everything
    shown() {return this.only && this.scope || undefined},


    entries() {
      this.$root.histRev
      const scope = this.shown
      return (this.hist?.entries ?? [])
        .filter(e => !scope || inScope(e.tags, scope))
    },


    // Consecutive entries of one visit under one group, nested the way the
    // visits were.  Built oldest first, where a visit's run is easy to follow.
    tree() {
      const top = {kids: []}, stack = []

      for (const e of this.entries) {
        const chain = this.chainOf(e.visit)
        let d = 0
        while (d < stack.length && stack[d].visit == chain[d]) d++
        stack.length = d

        for (; d < chain.length; d++) {
          const g = {visit: chain[d], first: e, last: e, kids: [], count: 0}
          const at = stack[d - 1] ?? top
          at.kids.push(g)
          stack.push(g)
        }

        const at = stack[stack.length - 1] ?? top
        at.kids.push(e)

        for (const g of stack) {
          g.last = e
          g.count++
          if (e.done) g.done = true
        }
      }

      return top.kids
    },


    rows() {
      const out = []
      this.flatten(this.tree, 0, out)
      return out
    },


    empty() {
      return this.only && this.scope && this.hist?.entries.length
        ? 'Nothing from this editor yet' : 'Nothing to undo yet'
    },
  },


  methods: {
    // A visit and the ones it sits in, outermost first
    chainOf(v) {
      const out = []
      for (; this.hist.visits.has(v); v = this.hist.visits.get(v).parent)
        out.unshift(v)
      return out
    },


    // Newest first at every level
    flatten(kids, depth, out) {
      for (const k of [...kids].reverse()) {
        if (!k.kids) {
          const {short, all} = this.tied(k.tags)
          out.push({key: k.n, depth, entry: k, time: clock(k.time),
            desc: k.desc, tied: short, all, undone: !k.done})
          continue
        }

        const v    = this.hist.visits.get(k.visit)
        const key  = `${k.visit}:${k.first.n}`
        const open = !(this.fold[key] ?? !v.open)
        const {short, all} = this.tied(v.scope)
        const what = short == v.label ? [] : [short]
        const n    = `${k.count} change${k.count == 1 ? '' : 's'}`

        out.push({key, depth, group: k, open, time: clock(k.last.time),
          desc: v.label, tied: [...what, n].join(' · '), all,
          undone: !k.done})

        if (open) this.flatten(k.kids, depth + 1, out)
      }
    },


    // What a list of tags is tied to, by component name: short for the row,
    // everything for its hover
    tied(tags) {
      if (tags.some(t => !t)) return {short: 'everything', all: ''}

      const by = new Map
      for (const t of tags) {
        const {id, part} = parseTag(t)
        if (!by.has(id)) by.set(id, new Set)
        if (part) by.get(id).add(part)
      }

      const list = [...by].map(([id, parts]) =>
        [this.compName(id), ...parts.size ? [[...parts].join(', ')] : []]
          .join(' › '))

      return {short: list.length < 4 ? list.join(', ')
        : `${list.length} components`, all: list.join('\n')}
    },


    // A component by name, and the compounds it is in.  A deleted one by its id.
    compName(id) {
      const graph = this.$root.rootHistory('edit', {id})
      const path  = id.split('/')

      return path.map((seg, i) => {
        const c = graph._resolveComp(path.slice(0, i + 1).join('/'))
        return c?.name || c?.type || seg
      }).join(' › ')
    },


    // One step at a time: the flags a second click would read are only right
    // once the first has landed
    run(step) {
      if (this.busy) return
      this.busy = true
      step().finally(() => this.busy = false)
    },


    // Filtered, a step is the filter's: only the entries shown, asking about
    // one elsewhere that touched the same thing (see History.goTo)
    goTo(e)   {this.run(() => this.hist.goTo(e.n, this.shown, this.ask))},


    // Back to before entry `e`: everything from it on undone
    backTo(e) {this.run(() => this.hist.back(e.n, this.shown, this.ask))},
    ask(n, list, undo) {return this.$root.askMore(undo ? 'undo' : 'redo', n)},


    toggle(r) {this.fold[r.key] = r.open},
  },
}
</script>


<template lang="pug">
.history-panel(v-help)
  .hp-bar.panel-bar
    button(:class="{on: only && scope}", :disabled="!scope",
      :title="scope ? `Only what touched ${scopeName}` : 'No editor open'",
      @click="only = !only")
      .fa.fa-filter
      span This editor only

  .hp-rows(v-if="rows.length", :class="{busy}")
    .hp-row(v-for="r in rows", :key="r.key",
      :class="{undone: r.undone, group: r.group}",
      :style="{paddingLeft: `${8 + r.depth * 16}px`}",
      @click="r.group ? toggle(r) : goTo(r.entry)")
      .fa.hp-fold(:class="r.group && `fa-caret-${r.open ? 'down' : 'right'}`")
      .hp-time {{r.time}}
      .hp-desc {{r.desc}}
      .hp-tied(:title="r.all") {{r.tied}}
      .fa.fa-undo.hp-back(v-if="r.group", title="Back to before these changes",
        @click.stop="backTo(r.group.first)")

    //- The oldest kept state, the one place no row goes back to
    .hp-row.hp-start(@click="backTo(hist.entries[0])")
      .fa.hp-fold
      .hp-desc Start

  .hp-empty(v-else) {{empty}}
</template>


<style lang="stylus">
.history-panel
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  .hp-bar
    gap 6px
    padding 3px 8px
    border-bottom 1px solid #2a2a2a

  .hp-rows
    flex 1
    min-height 0
    overflow auto

    &.busy
      cursor progress

  .hp-row
    display flex
    align-items center
    gap 10px
    padding 3px 8px
    font-size 12px
    color #e0e0e0
    border-bottom 1px solid #1a1a1a
    cursor pointer

    &:hover
      background #171717

    &.group
      background #141414
      color #9fd

      &:hover
        background #1c1c1c

    &.undone
      color #666

      .hp-desc
        text-decoration line-through

    .hp-fold
      flex none
      width 10px
      color #777

    .hp-time
      flex none
      font-size 11px
      font-variant-numeric tabular-nums
      color #777

    .hp-desc
      flex none
      max-width 40%
      overflow hidden
      white-space nowrap
      text-overflow ellipsis

    .hp-tied
      flex 1
      min-width 0
      font-size 11px
      color #999
      overflow hidden
      white-space nowrap
      text-overflow ellipsis

    .hp-back
      flex none
      padding 0 4px
      color #777

      &:hover
        color #fff

    &.hp-start
      color #999
      font-style italic

  .hp-empty
    padding 16px
    font-size 12px
    color #777
</style>
