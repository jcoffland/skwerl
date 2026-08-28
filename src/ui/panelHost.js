// What every component panel is handed, and what the helpers inside one read
// back: the component the panel is FOR, and the id the UI addresses it by.
//
// Provided as well as declared, so a panel composed of `<PanelView>` and
// `<PanelCtrl>` says only which element it wants and where it goes -- neither
// has to be threaded the component, and adding a control to a panel is one
// tag.  `this` is the reactive proxy, so what they read stays live.
//
// A panel written without either helper still gets both props, which is what an
// editor that is its own thing needs (see panels/Console.vue).
export default {
  props: {
    id:   {type: String, default: ''},
    comp: {type: Object, required: true},
    // Which of its elements was clicked, for a panel where that is a choice
    // and not decoration: an Automation opens on the lane that was picked.
    ui:   {type: Object, default: null},
  },


  provide() {return {panelHost: this}},
}
