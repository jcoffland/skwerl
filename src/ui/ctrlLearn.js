import {reactive} from 'vue'


// Which control is armed for MIDI-learn, and the arming itself.
//
// Shared because the two ends are no longer one component: the config panel
// arms it and the CONTROL wears the outline, and from the bottom panel there is
// no way to reach the knob on the grid.  One at a time, as the engine's learn
// is -- arming anything replaces whatever was armed.
//
// The mapping is made with the same undoable command a value edit uses, so it
// undoes with the rest of the project rather than beside it.
const state = reactive({at: null})

const key = (id, port) => `${id}:${port}`

const setMIDI = (app, id, port, start, end) =>
  app.command('set-value', {id, port, key: 'midi', start, end})


export const armedAt = (id, port) => state.at == key(id, port)


// `app` is the root: it owns the engine the learn runs on and the command that
// records what it caught.
export function armLearn(app, id, port, cfg) {
  state.at = key(id, port)

  app.engine.learnMIDI(() => {}, mapping => {
    if (armedAt(id, port)) state.at = null
    if (!mapping) return

    if (!mapping.matches(cfg.midi)) setMIDI(app, id, port, cfg.midi, mapping.state)

    // The learn bound to a throwaway callback; MidiMap maps it for real
    mapping.unmap()
  })
}


export function cancelLearn(app) {
  state.at = null
  app.engine.cancelLearnMIDI()
}


export function unmapMIDI(app, id, port, cfg) {
  if (armedAt(id, port)) cancelLearn(app)
  if (cfg.midi) setMIDI(app, id, port, cfg.midi, undefined)
}
