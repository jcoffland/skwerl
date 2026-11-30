// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What an editor has COMMITTED and not yet seen come back.
//
// An edit reaches the document as a worker ECHO: `command` only sends, and the
// config is written when the worker sends the edit back (see App.command and
// ui/editHost.js).  So for the round trip after a release the host still says
// what was there before, and what was let go of flashed back to where it
// started before jumping to where it had been put (Joseph, 2026-09-11).
//
// Every read of what is being edited goes through here, the reads that build
// the next edit included: a second drag inside that window must start from
// what the first one set, or its inverse puts back a value that was already
// undone.
//
// Held by key until the host says the echo has landed (`drop`): it is the host
// that can see its document change, and what counts as that differs -- a
// curve's points are replaced whole, a note is patched in place.
export class Echo {
  constructor() {this.held = new Map}

  hold(key, value) {this.held.set(key, value)}

  // What `key` is as the host will have it: what was held, else `now`
  get(key, now) {return this.held.has(key) ? this.held.get(key) : now}

  has(key)  {return this.held.has(key)}
  drop(key) {return this.held.delete(key)}

  clear() {
    const had = 0 < this.held.size
    this.held.clear()
    return had
  }
}
