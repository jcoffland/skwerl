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


    selectAll() {this.selection = new Set(Object.keys(this.components))},
  }
}
</script>
