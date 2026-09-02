import {reactive} from 'vue'

// A toolbar a VIEW can put its own tools on.
//
// A view is drawn in more than one place -- a grid cell, a panel of its own, the
// panel of a component that merely contains it, a stack of lanes -- and the
// tools that belong to the view go with it: snap, the grid size, the zoom and
// the library pair belong to the curve editor wherever it appears, and the host
// that frames it should not have to know what they are.  Wired per host they
// were three copies drifting apart, and a view added to a fourth place arrived
// with none of them.
//
// So the HOST provides a registry and draws what is in it; the VIEW fills it and
// takes its own entries away when it goes.  Nothing about either end names the
// other.
//
// A tool is a plain descriptor, as the face editor's and the bar row's are (see
// components/FaceEditor.vue, ui/barTools.js):
//
//   {icon}      a Font Awesome class, drawn as a button
//   {label}     ...or a word, for something a glyph cannot say
//   {title}     the tooltip, always
//   {act}       what pressing it does
//   {on}        drawn pressed
//   {off}       drawn dead, and `act` not called
//   {sep}       a rule between groups
//   {choices}   a select instead of a button, with `value` and `act(v)`
//   {labels}    ...and what to show each choice as
//
// `on`/`off` are read at render time, so a view may pass either a value or a
// function of one.
export const toolState = (t, key) =>
  typeof t[key] == 'function' ? t[key]() : t[key]


// The HOST half: `provide` one of these and render `tools.list`.
export function makeTools() {
  const groups = reactive(new Map())

  return {
    // Ordered by the key, so a group's place on the bar does not depend on
    // which view mounted first: `10:curve` sits left of `20:media` whatever
    // order they arrive in.
    set(key, items) {groups.set(key, items ?? [])},
    drop(key)       {groups.delete(key)},

    get list() {
      return [...groups.keys()].sort()
        .flatMap(k => groups.get(k))
        .filter(Boolean)
    },
  }
}


// The VIEW half: declare `toolKey` and a `tools` computed, and they appear on
// whatever toolbar is above -- or nowhere, which is what a view on the grid
// wants.  Withdrawn on unmount, so a panel that switched components is not left
// showing the last one's.
export default {
  inject: {panelTools: {default: null}},


  computed: {
    // A component option, as `mediaKind` is (see ui/mediaHolder.js): what a view
    // publishes under is a property of the view and not of an instance
    toolKey() {return this.$options.toolKey ?? this.$options.name},
  },


  watch: {
    tools: {immediate: true, handler(items) {
      this.panelTools?.set(this.toolKey, items)
    }},
  },


  unmounted() {this.panelTools?.drop(this.toolKey)},
}
