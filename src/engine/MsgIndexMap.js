// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Message indices, the names the UI and the audio thread address a port by.
//
// An index is a stable name for its key, for the life of the map: a key that
// comes back -- a component deleted and re-added, or every port re-registering
// after a stop rebuilds the chain -- gets the index it had before.  The UI
// caches indices (`_index` on a port config, a MIDI mapping, a subscription), so
// handing the same port a different index would silently point them elsewhere.
export default class MsgIndexMap {
  constructor() {this.reset()}


  reset() {
    this.next  = 1
    this.keys  = new Map    // key -> index, kept even while unregistered
    this.index = new Map    // index -> [key, ref], live registrations only
  }


  add(key, ref = {}) {
    let index = this.keys.get(key)

    if (index == undefined) this.keys.set(key, index = this.next++)
    else if (this.index.has(index))
      throw TypeError(`Message index ${key} already exists`)

    this.index.set(index, [key, ref])

    return index
  }


  get(index) {return this.index.get(index)?.[1]}


  // What an index was handed out for, whether or not it is registered now.  An
  // index on its own says nothing about what went wrong; the key names the port
  // (see AudioProcessor.warnStaleIndex).  A walk, since it is only ever a
  // report -- the map itself is never read this way.
  keyOf(index) {
    for (const [key, i] of this.keys) if (i == index) return key
  }


  // Unregister, keeping the key's index reserved for its return.  Dropping what
  // isn't registered is a no-op: a teardown shouldn't care whether a rebuild or
  // a reset got there first.
  del(index) {this.index.delete(index)}


  // ...and the same by KEY, for a port whose config has already gone: a face
  // element taken off the face takes its input declaration with it, so the
  // `_index` that would release it goes in the same patch (see
  // AudioGraph._releaseFace).
  delKey(key) {
    const index = this.keys.get(key)
    if (index != undefined) this.index.delete(index)
  }
}
