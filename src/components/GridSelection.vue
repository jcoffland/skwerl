<script>
export default {
  name: 'GridSelection',


  data() {
    return {
      selection: new Set,
    }
  },


  methods: {
    isSelected(id) {return this.selection.has(id)},
    clearSelection() {this.selection.clear()},


    deleteSelection() {
      if (this.selection.size) {
        if (1 < this.selection.size)
          this.command('begin-block', 'delete components')

        for (const id of this.selection)
          this.command('del-comp', id)

        if (1 < this.selection.size) this.command('end-block')

        this.selection.clear()
        this.message('Deleted selected components')
      }
    },


    toggleSelect(id) {
      if (this.selection.has(id)) this.selection.delete(id)
      else this.selection.add(id)
    },


    groupSelect(id) {
      if (!this.selection.has(id)) this.selection.clear()
      this.selection.add(id)
    },


    // Shift ADDS and never removes.  A graph has no order, so there is no
    // range to extend along -- "extend the selection to here" comes to adding
    // this one, and taking things back out is Ctrl's job (see toggleSelect and
    // docs/Mouse_Input.md).
    addSelect(id) {this.selection.add(id)},


    selectAll() {this.selection = new Set(Object.keys(this.components))},
  }
}
</script>
