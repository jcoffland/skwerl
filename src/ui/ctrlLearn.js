// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive} from 'vue'
import {SOURCES} from '../engine/portConfig.js'


// Which control is armed to learn, and the arming itself.
//
// Shared because the two ends are no longer one component: the config panel
// arms it and the CONTROL wears the outline, and from the bottom panel there is
// no way to reach the knob on the grid.  One at a time, as each engine
// handler's learn is -- arming anything replaces whatever was armed.
//
// The mapping is made with the same undoable command a value edit uses, so it
// undoes with the rest of the project rather than beside it.
const state = reactive({at: null})

const key = (id, port) => `${id}:${port}`

// The pair of engine calls behind each source's key on the port
const SRC = {
  midi: {learn: 'learnMIDI', cancel: 'cancelLearnMIDI'},
  pad:  {learn: 'learnPad',  cancel: 'cancelLearnPad'},
}

const setCtrl = (app, id, port, src, start, end) =>
  app.command('set-value', {id, port, key: src, start, end})


export const armedAt = (id, port) => state.at == key(id, port)


// Listen on EVERY source at once and take whichever moves.  Which of them a
// knob should follow is not a question worth asking before the fact: the
// answer is in the hand already on the controller.
//
// They resolve differently -- a CC binds on the next message, a pad watches for
// 300ms and takes the biggest mover (see GamepadHandler.learn) -- so the race
// is real, and the first to ANSWER wins.  The rest stop listening then.
//
// `app` is the root: it owns the engine the learn runs on and the command that
// records what it caught.
export function armLearn(app, id, port, cfg) {
  cancelLearn(app)
  state.at = key(id, port)

  let done = false

  const caught = src => mapping => {
    // No mapping means this arm was superseded or cancelled, and whoever did
    // that has already re-pointed the state -- there is nothing to clear here
    if (done || !mapping) return
    done = true

    for (const s of SOURCES)
      if (s != src) app.engine[SRC[s].cancel]()

    if (armedAt(id, port)) state.at = null

    if (!mapping.matches(cfg[src]))
      setCtrl(app, id, port, src, cfg[src], mapping.state)

    // The learn bound to a throwaway callback; CtrlMap maps it for real
    mapping.unmap()
  }

  for (const src of SOURCES) app.engine[SRC[src].learn](() => {}, caught(src))
}


export function cancelLearn(app) {
  state.at = null
  for (const src of SOURCES) app.engine[SRC[src].cancel]()
}


export function unmapCtrl(app, id, port, cfg, src) {
  if (armedAt(id, port)) cancelLearn(app)
  if (cfg[src]) setCtrl(app, id, port, src, cfg[src], undefined)
}
