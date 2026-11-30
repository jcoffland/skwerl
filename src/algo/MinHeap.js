// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class MinHeap {
  constructor(size, less) {
    this.size = size
    this.less = less
    this.heap = new Array(size)
    this.fill = 0
  }


  clear() {this.fill = 0}


  push(entry) {
    if (this.fill == this.size) throw TypeError('MinHeap overflow')

    const heap = this.heap
    let   pos  = this.fill++

    while (0 < pos) {
      const parent = (pos - 1) >> 1
      if (!this.less(entry, heap[parent])) break
      heap[pos] = heap[parent]
      pos = parent
    }

    heap[pos] = entry
  }


  pop() {
    if (!this.fill) return

    const heap = this.heap
    const top  = heap[0]
    const n    = --this.fill
    if (!n) return top

    const entry = heap[n]
    let   pos   = 0
    let   l     = 1

    while (l < n) {
      let m = l
      if (l + 1 < n && this.less(heap[l + 1], heap[l])) m = l + 1
      if (!this.less(heap[m], entry)) break
      heap[pos] = heap[m]
      pos = m
      l   = (pos << 1) + 1
    }

    heap[n]   = 0
    heap[pos] = entry

    return top
  }
}