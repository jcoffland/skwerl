<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog from '../../../components/Dialog.vue'
import Input  from '../../../components/Input.vue'
import {fxOf, trimFx, FX, readOf} from '../../../engine/sampleDoc.js'
import {ALGOS} from '../../../algo/sampleParams.js'


// Regions, in numbers.
//
// Everything about a region can be got at by dragging it, and every one of
// those gestures is approximate: this is where you say 1.5 seconds and mean it.
// So it shows the same numbers the gestures move -- where it sits, how long it
// is, and which stretch of the file it reads -- and then every effect it
// carries, with the parameters each of them has and a way to take it off.
//
// SEVERAL AT ONCE.  A selection is what every other command in the editor acts
// on, and the dialog is one of those commands, so it takes the whole of it
// (Joseph, 2026-09-22).  Where they agree about a number it shows the number;
// where they do not it shows a dash and changes nothing until you type one.
// The OFFSET is the exception: it is where a region sits, and there is no one
// answer for several -- moving them all to one place would stack them.
//
// The EFFECTS it lists are the ones that are actually on somewhere: a region
// carries nothing until something is set, and a list of nine rows all reading
// "off" says nothing about the region (see engine/sampleDoc.trimFx).  What is not
// on anywhere is offered as a row to add.
//
// Two numbers and not four: where it STARTS and how LONG it is, which are what
// the gestures move.  Where it reads from in the file is not something anyone
// types -- it is what dragging an edge or sliding the audio under it says --
// and four boxes over two facts is two of them disagreeing (Joseph,
// 2026-09-22).  A length change moves `to`, keeping what it reads from.
//
// The widgets are the app's: `Input` for a number, a native `select` for a
// choice, the header's own close for the dialog.  A `Select` here opened its
// popup BEHIND the dialog -- a modal `<dialog>` draws in the top layer and a
// popup teleported to `body` cannot reach it -- which is why the stretch type
// would not open (see components/MediaGallery.vue, which uses a native one for
// the same reason).
//
// It edits a COPY and hands it back on Apply.  A dialog that wrote through
// would put an undo entry on the stack per keystroke.
const SHOWN = [
  {key: 'gain',    label: 'Gain',      unit: 'dB',   min: -60, max: 24},
  {key: 'pitch',   label: 'Pitch',     unit: 'semi', min: -24, max: 24},
  {key: 'stretch', label: 'Stretch',   unit: 'x',    min: 1 / 8, max: 8},
  {key: 'norm',    label: 'Normalize', unit: 'dB',   min: -24, max: 0},
  {key: 'reverse', label: 'Reverse',   flag: true},
  {key: 'invert',  label: 'Flip phase', flag: true},
  {key: 'fadeIn',  label: 'Fade in',   fade: true},
  {key: 'fadeOut', label: 'Fade out',  fade: true},
]


// What a set of regions agrees on, or undefined where they do not.  Undefined
// and not null: null is a value `norm` actually takes, meaning "not normalized".
const agreed = (list, of) => {
  if (!list.length) return undefined

  const first = of(list[0])

  return list.every(r => same(of(r), first)) ? first : undefined
}

const same = (a, b) => a && b && typeof a == 'object'
  ? a.len == b.len && a.curve == b.curve : a === b


export default {
  name:       'RegionEdit',
  components: {Dialog, Input},

  props: {
    // The regions being edited, and their ids.  A list, because the dialog acts
    // on the selection like everything else does.
    regions: {type: Array, default: () => []},
    // Whether what renders is on offer: not for a clip on disk, where there is
    // nowhere for hours of new samples to go (see engine/sampleDoc.needsFreeze)
    render:  {type: Boolean, default: true},
  },

  emits: ['apply'],


  // `edit` holds only what was TYPED.  A field nobody touched is not written,
  // which is what lets a dialog over regions that disagree change one number
  // and leave the rest as they were.
  data() {return {at: 0, edit: {}, fx: {}, drops: []}},


  computed: {
    ALGOS()   {
      return this.render ? ALGOS : ALGOS.filter(a => a.id == 'resample')
    },

    one()  {return this.regions.length == 1},
    many() {return 1 < this.regions.length},

    // What the regions are, as effects, which is what every row below reads
    all() {return this.regions.map(r => fxOf(r.fx))},

    from() {return this.val('from')},
    to()   {return this.val('to')},

    // What it covers once its stretch is in, which is the number the lane sees
    // and the one that is typed.  Only where they agree about all three: a
    // length is not a thing several regions have between them.
    length() {
      if ('len' in this.edit) return this.edit.len

      const f = this.from, t = this.to, s = this.get('stretch')

      return f == null || t == null || s == null ? null
        : readOf({from: f, to: t}) * (0 < s ? s : 1)
    },

    on()  {return SHOWN.filter(f => this.has(f))},
    off() {return SHOWN.filter(f => !this.has(f))},
  },


  methods: {
    // Open on a copy, so Cancel is free and a keystroke is not an undo entry
    open() {
      this.at    = this.regions[0]?.at ?? 0
      this.edit  = {}
      this.fx    = {}
      this.drops = []

      return this.$refs.dialog.open()
    },


    // One of `at`/`from`/`to`: what was typed, else what they agree on, else
    // null -- which the box shows as a dash
    val(key) {
      if (key in this.edit) return this.edit[key]

      const v = agreed(this.regions, r => r[key] ?? 0)

      return v === undefined ? null : v
    },


    // ...and the same for one effect
    get(key) {
      if (key in this.fx) return this.fx[key]
      if (this.drops.includes(key)) return FX[key]

      const v = agreed(this.all, p => p[key])

      return v === undefined ? null : v
    },


    // Whether an effect is on ANYWHERE in the selection.  Anywhere and not
    // everywhere: a row that vanished because one of five regions lacked it
    // would be a row you could not take off the other four.
    has(f) {
      if (this.drops.includes(f.key)) return false
      if (f.key in this.fx) return this.isSet(f, this.fx[f.key])

      return this.all.some(p => this.isSet(f, p[f.key]))
    },


    isSet(f, v) {
      return f.fade ? 0 < v?.len : f.flag ? !!v
        : f.key == 'norm' ? v != null : v != FX[f.key]
    },


    // Adding one puts it at a value that DOES something: a fade of no length
    // and a stretch of 1 are the same as not having it, so a row that appeared
    // reading "off" could not be taken off again either.
    add(f) {
      const v = f.fade ? {len: 0.05, curve: 1} : f.flag ? true
        : f.key == 'norm' ? -0.3
          : f.key == 'stretch' ? 2 : f.key == 'pitch' ? 12 : -6

      this.drops = this.drops.filter(k => k != f.key)
      this.fx = {...this.fx, [f.key]: v}
    },


    drop(f) {
      const {[f.key]: gone, ...rest} = this.fx

      this.fx    = rest
      this.drops = [...this.drops, f.key]
    },


    set(key, v)   {this.fx = {...this.fx, [key]: v}},
    setAt(key, v) {this.edit = {...this.edit, [key]: v}},

    setFade(key, k, v) {
      const was = this.get(key) ?? FX[key]

      this.fx = {...this.fx, [key]: {...was, [k]: v}}
    },


    // Back to regions with nothing done to them, which is the menu's Reset in
    // the one place the parameters are on show
    reset() {
      this.fx    = {}
      this.drops = SHOWN.map(f => f.key)
    },


    // What was TYPED, onto each region: its own values with the changes over
    // them, so a field nobody touched keeps whatever that region had
    apply() {
      const out = this.regions.map(r => {
        const p = fxOf(r.fx)

        for (const key of this.drops) p[key] = FX[key]
        for (const [key, v] of Object.entries(this.fx)) p[key] = v

        // A LENGTH typed moves what the region reads to, keeping where it
        // reads from and whatever stretch it carries: it is the same thing
        // dragging its right edge does (see sampleDoc.trimTo)
        const step = 0 < p.stretch ? p.stretch : 1
        const to   = 'len' in this.edit
          ? r.from + Math.max(0, +this.edit.len) / step : r.to

        return {id: r.id, at: this.many ? r.at : +this.at,
          from: r.from, to, fx: trimFx(p)}
      })

      this.$emit('apply', out)
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog(ref="dialog", icon="sliders",
  :title="many ? `${regions.length} regions` : regions[0]?.name || 'Region'")
  .re-body
    //- Where it sits and what it reads.  Four numbers and not three: the length
    //- follows from the other two and the stretch, so it is shown and not typed.
    .re-grid
      label Offset
      Input.re-num(:modelValue="many ? null : at", format="float", :min="0",
        :disabled="many", optional, placeholder="—",
        @change="at = +$event")
      span.re-unit s

      label Length
      Input.re-num(:modelValue="length", format="float", :min="0", optional,
        placeholder="—", @change="setAt('len', +$event)")
      span.re-unit s

    .re-head
      span Effects
      button.re-reset(@click="reset", :disabled="!on.length") Reset all

    //- What they carry, each with the parameters it has and a way off
    .re-fx(v-for="f in on", :key="f.key")
      label {{f.label}}

      template(v-if="f.fade")
        Input.re-num(:modelValue="get(f.key)?.len ?? null", format="float",
          :min="0", optional, placeholder="—",
          @change="setFade(f.key, 'len', +$event)")
        span.re-unit s
        Input.re-num(:modelValue="get(f.key)?.curve ?? null", format="float",
          :min="0.125", :max="8", optional, placeholder="—",
          @change="setFade(f.key, 'curve', +$event)")
        span.re-unit curve

      template(v-else-if="f.flag")
        span.re-read {{get(f.key) == null ? '—' : get(f.key) ? 'on' : 'off'}}
        span.re-unit

      template(v-else)
        Input.re-num(:modelValue="get(f.key)", format="float", :min="f.min",
          :max="f.max", optional, placeholder="—",
          @change="set(f.key, +$event)")
        span.re-unit {{f.unit}}

      //- How a stretch is worked out belongs to the stretch and to nothing else
      select.re-algo(v-if="f.key == 'stretch'", :value="get('algo') ?? ''",
        @change="set('algo', $event.target.value)")
        option(v-if="get('algo') == null", value="", disabled) —
        option(v-for="a in ALGOS", :key="a.id", :value="a.id") {{a.label}}

      .re-drop(@click="drop(f)", title="Take this effect off")
        .fa.fa-times

    .re-none(v-if="!on.length") Nothing is done to {{many ? 'these' : 'this'}}.

    .re-add
      button(v-for="f in off", :key="f.key", @click="add(f)")
        .fa.fa-plus
        span {{f.label}}

  template(#footer)
    button.cancel-button(@click="$refs.dialog.close()")
      .fa.fa-times
      label Cancel
    button.ok-button(@click="apply")
      .fa.fa-check
      label Apply
</template>


<style lang="stylus">
.re-body
  display flex
  flex-direction column
  gap 8px
  min-width 340px

  //- Both numbers on ONE row: they are the two halves of where a region is
  .re-grid
    display grid
    grid-template-columns auto 90px 14px auto 90px 14px
    align-items center
    gap 4px 8px

  .re-head
    display flex
    align-items center
    justify-content space-between
    margin-top 6px
    border-top 1px solid var(--bar-edge)
    padding-top 6px
    color var(--bar-label)

  .re-fx
    display grid
    grid-template-columns 90px 90px 20px minmax(0, 1fr) 20px auto
    align-items center
    gap 4px 6px

  .re-unit
    color var(--bar-dim)
    font-size 11px

  //- Wide enough for its longest choice: the grid column is 90px and
  //- "Vocoder (PVDR)" is not, so it was cutting the words off
  select.re-algo
    grid-column 4 / span 3
    justify-self stretch
    min-width 0
    background var(--field)
    color var(--field-ink)
    border 1px solid var(--field-edge)
    border-radius 4px
    padding 3px 5px

  .re-read
    color var(--readout-ink)

  .re-none
    color var(--bar-dim)

  //- An icon, not a button the width of the column it sits in
  .re-drop
    grid-column -1
    justify-self end
    cursor pointer
    color var(--bar-dim)
    padding 2px 4px

    &:hover
      color var(--readout-ink)

  .re-add
    display flex
    flex-wrap wrap
    gap 4px
    margin-top 4px

    button
      display flex
      align-items center
      gap 4px
</style>
