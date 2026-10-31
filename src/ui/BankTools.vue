<script>
// A panel toolbar's banks: `Banks: ‹ n/N › + ⧉ ✕` and a bin for all of them,
// and ▶k where a wired `bank` input plays another than the one on show.  What each does is the host's
// (see banks.js); this is how they look, the same on every panel.  `help` is
// the host's own section, written out in full, since what a bank IS differs:
// `:help="'ui/PM6Panel:part.banks'"`.
export default {
  name:  'BankTools',
  emits: ['bank', 'add', 'del', 'clear'],

  props: {
    count:   {type: Number, default: 1},
    shown:   {type: Number, default: 0},
    playing: {type: Number, default: -1},
    help:    {type: String, required: true},
  },
}
</script>


<template lang="pug">
span Banks:
button(v-help="help", @click="$emit('bank', shown - 1)",
  :disabled="shown <= 0", title="Previous bank") ‹
span.bt-at(v-help="help") {{shown + 1}}/{{count}}
button(v-help="help", @click="$emit('bank', shown + 1)",
  :disabled="count - 1 <= shown", title="Next bank") ›
button(v-help="help", @click="$emit('add', false)", title="Add bank") +
button(v-help="help", @click="$emit('add', true)",
  title="Duplicate bank") ⧉
button(v-help="help", @click="$emit('del')",
  :title="count < 2 ? 'Reset bank' : 'Delete bank'") ✕
button(v-help="help", @click="$emit('clear')", title="Delete every bank")
  i.fa.fa-trash
span.bt-play(v-if="0 <= playing && playing != shown",
  title="The bank playing") ▶ {{playing + 1}}
</template>


<style lang="stylus">
.bt-at
  min-width 32px
  text-align center

.bt-play
  color var(--button-on-ink)
  white-space nowrap
</style>
