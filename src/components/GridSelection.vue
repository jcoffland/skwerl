<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panel from './panelState.js'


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


    // Always a block, even for one: deleting a component takes its wires with
    // it, and a wire is what holds a strip somewhere else -- so the settle that
    // follows has to undo with the delete (see Grid.settle).
    //
    // ...and asked about first where one of them is in the panel holding unsaved
    // work, which Cancel keeps (see panelState.spare)
    async deleteSelection() {
      if (this.selection.size && await panel.spare(this.selection)) {
        const many = 1 < this.selection.size
        this.command('begin-block',
          many ? 'delete components' : 'delete component')

        for (const id of this.selection)
          this.command('del-comp', id)

        this.command('end-block')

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
