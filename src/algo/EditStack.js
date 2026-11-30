// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// An undo stack, and what counts as one edit.
//
// Two documents use it and they hold nothing alike: one owns the samples and
// rewrites them (SampleBuffer), the other owns a list of extents over samples it
// never touches (PieceList).  What they share is the shape -- applying an op
// hands back the op that undoes it, a list of them is applied and undone
// together, and a save is a count you compare against.
//
// `apply` is the subclass's: it does the work and returns the inverse.

export default class EditStack {
  constructor() {this.reset()}


  reset() {
    this._undo = []
    this._redo = []
    this.saved = 0        // the edit count the last save was taken at
    this.count = 0
  }


  get canUndo()  {return !!this._undo.length}
  get canRedo()  {return !!this._redo.length}
  get dirty()    {return this.count != this.saved}

  get undoDesc() {return this._undo[this._undo.length - 1]?.desc}
  get redoDesc() {return this._redo[this._redo.length - 1]?.desc}

  markSaved() {this.saved = this.count}


  // One or a list, applied together and undone together
  do(ops, desc) {
    const list     = Array.isArray(ops) ? ops : [ops]
    const inverses = list.map(op => this.apply(op))

    // Reversed, so undoing walks back out the way it came in
    this._undo.push({inverses: inverses.reverse(), desc})
    this._redo.length = 0
    this.count++

    return this
  }


  undo() {return this._step(this._undo, this._redo)}
  redo() {return this._step(this._redo, this._undo)}


  _step(from, to) {
    const entry = from.pop()
    if (!entry) return false

    const inverses = entry.inverses.map(op => this.apply(op))
    to.push({inverses: inverses.reverse(), desc: entry.desc})
    this.count++

    return true
  }
}
