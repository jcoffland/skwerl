// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What App lends a panel editor, spelled out over a standalone graph mirror:
// the one history, the scopes it is stepped from and the provisional groups a
// gesture is held in (see App.docHistory, scopeOf, gridScope, enterVisit,
// leaveVisit, undoIn, holdIn, releaseHold).  App is a Vue component, so it is
// mirrored here rather than called.  Standing alone the history replays into
// the graph at once, so a step has landed by the time the call returns -- and a
// hold is released at once, where App sends an `end-hold` through the worker.
import {join} from 'path'
import {WORK} from './harness.js'

const {dataTag} = await import(join(WORK, 'engine/History.js'))


export const appRoot = g => ({
  command:     (c, d) => g.command(c, d),
  docHistory:  () => g.sink,
  historyOf:   () => g.sink,
  scopeOf:     (id, port, path = []) => [dataTag(id, undefined, path)],
  gridScope:   () => [''],
  enterVisit:  (scope, label) => ({id: g.sink.enter(scope, label)}),
  leaveVisit:  v => v && g.sink.leave(v.id),
  undoIn:      scope => g.sink.undo(scope),
  redoIn:      scope => g.sink.redo(scope),
  holdIn:      (scope, desc, soft) => ({id: g.sink.hold(scope, desc, soft)}),
  releaseHold: (h, commit, desc) => h && g.sink.release(h.id, commit, desc),
  histRev: 0, modified: false, storeProject() {},
})
