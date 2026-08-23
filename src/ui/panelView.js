import panel from '../components/panelState.js'


// A component view that opens in the bottom panel rather than in a dialog of its
// own.  One at a time -- clicking into another component takes the panel over --
// and the view is TELEPORTED there rather than re-rendered, so opening it
// neither rebuilds a canvas nor loses a scroll position.
//
// `expanded` is whether the panel is showing this one right now.  Leaving its
// tab puts the view back on the component's face, where it is its own preview
// again; the tab itself stays until it is closed, so it can be come back to.
//
// The host supplies `viewLabel` and `viewIcon`, which name the tab.
export default {
  data() {return {panel}},


  computed: {
    viewKey()  {return `v${this.$.uid}`},
    viewSlot() {return panel.slot},


    // The slot has to exist before a teleport can name it: the panel mounts
    // after the grid, and a claim restored from a reload would arrive first.
    expanded() {
      return panel.tab == 'view' && panel.view?.key == this.viewKey &&
        !!panel.slot
    },
  },


  unmounted() {panel.release(this.viewKey)},


  methods: {
    openView()  {panel.claim(this.viewKey, this.viewLabel, this.viewIcon)},
    closeView() {panel.release(this.viewKey)},
  },
}
