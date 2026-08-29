// What turns a file written by an older Skwerl into a current one.
//
// Nothing is upgraded on the way out: a save writes what the app holds, which
// is always the current shape.  So every upgrade runs on the way IN, over what
// a load hands over and before anything is built from it.
//
// There is no version to switch on -- a project has carried `version: '1.0'`
// since the first one -- so an upgrade recognizes its own old shape instead,
// and every one of them is idempotent: run the set over a current file, or
// twice over the same file, and nothing changes.
//
// Three ways in, and everything that upgrades a loaded file is reached from
// one of them:
//
//   upgradeProject(project, bars)  a loaded .skwerl (see App.loadProject)
//   upgradeGraph(graph)            any graph on its own: a library entry's
//                                  internals (see Libraries.add)
//   upgradeConfig(config)          one component, wherever it was found
//
// The one upgrade that is not here is normalizeCompound (see Compound.js): a
// compound's face model is brought up to date on every add rather than only on
// a load, since a compound also arrives from the library and from the face
// editor, and it has to be current whichever it came from.

import {fixLaneBars} from './transport.js'
import {fixBeatSeqs} from './seqData.js'


// A retired component class, and what a project holding one gets instead: the
// library compound the class became, linked exactly as the palette would drop
// a new one in.  `inputs`/`outputs` name the ports that moved, `values` what
// the replacement has to be told to keep sounding the same, and `choices` how
// an enum's values translate.  Anything not named keeps the name it had.
//
// Oscillator and UniversalOscillator both became `default:Oscillator`, which
// is PhaseGen + Waveshaper and does what either of them did.  The old
// Oscillator had no antialiasing, so what it drew is `smooth` off; its `esaw`
// and `psine` have no equivalent and fall back to the wave they are nearest.
const RETIRED = {
  UniversalOscillator: {
    ref:     {lib: 'default', name: 'Oscillator'},
    inputs:  {trigger: 'gate'},   // what it called the gate at first
    outputs: {audio: 'signal'},
  },

  Oscillator: {
    ref:     {lib: 'default', name: 'Oscillator'},
    inputs:  {phase: 'pm', type: 'mode'},
    outputs: {audio: 'signal'},
    values:  {smooth: 0},
    choices: {mode: {esaw: 'saw', psine: 'sine'}},
  },
}


// What a retired component's instance keeps: where it sat, what it was called,
// and every port value it held under the name the replacement uses.  The rest
// -- its face, its ports, its size -- comes from the library entry, the way it
// does for any other linked instance (see Libraries.refConfig, INSTANCE_KEYS).
// `shared` travels with them: pinning a component mono is the instance's own,
// the same way `disabled` is.
function retire(config, spec) {
  const out    = {type: 'compound', ref: spec.ref}
  const inputs = {}

  for (const key of ['name', 'x', 'y', 'disabled', 'shared'])
    if (config[key] != undefined) out[key] = config[key]

  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    const to  = spec.inputs?.[name] ?? name
    const val = spec.choices?.[to]?.[cfg.value] ?? cfg.value

    if (val != undefined) (inputs[to] ??= {}).value = val
    if (cfg.midi != undefined) (inputs[to] ??= {}).midi = cfg.midi
  }

  for (const [name, value] of Object.entries(spec.values || {}))
    (inputs[name] ??= {}).value = value

  if (Object.keys(inputs).length) out.inputs = inputs

  return out
}


// One component, wherever it was found -- a graph, or a command on the undo
// stack.  Gives back what belongs in its place, which is the config itself
// where there is nothing to do.
export function upgradeConfig(config) {
  upgradeGraph(config?.data?.graph)
  upgradeHistory(config?.data?.history)

  const spec = RETIRED[config?.type]
  return spec ? retire(config, spec) : config
}


// An undo stack carries configs of its own, so a class retired in the graph is
// still on it: undoing far enough back would otherwise add a component that no
// longer exists, and it would go missing there instead.  A compound keeps its
// own stack for its sub-editor, which is why this is per graph and not per
// project.  Wires on a stack are left as they were -- an old port name simply
// fails to connect (see ComponentGraph.addConnection).
function upgradeHistory(history) {
  for (const stack of [history?.undo, history?.redo])
    for (const cmd of stack || [])
      if (cmd[0] == 'add-comp' && cmd[1]?.config)
        cmd[1].config = upgradeConfig(cmd[1].config)
}


// Every retired component in `graph`, and in the graphs nested inside it,
// replaced by what took its place -- with the wires that name a moved port
// renamed to follow.  A wire naming a port that went nowhere is left alone and
// simply fails to connect (see ComponentGraph.addConnection).
export function upgradeGraph(graph) {
  if (!graph) return

  const retired = new Map

  for (const [id, config] of Object.entries(graph.components || {})) {
    const next = upgradeConfig(config)
    if (next == config) continue

    graph.components[id] = next
    retired.set(id, RETIRED[config.type])
  }

  if (!retired.size) return

  for (const con of graph.connections || []) {
    const src = retired.get(con.srcID)
    const dst = retired.get(con.dstID)

    if (src) con.srcPort = src.outputs?.[con.srcPort] ?? con.srcPort
    if (dst) con.dstPort = dst.inputs?.[con.dstPort] ?? con.dstPort
  }
}


// A loaded project, in the order the upgrades have to run: the ones that need
// the project itself before the graph is walked.  `bars` is the song length
// the project was saved with, which only the caller knows.
export function upgradeProject(project, bars) {
  // An Automation lane drawn before lanes had a length of their own spanned
  // the song, so the song it was saved with is the length its points cover
  // (see transport.js, fixLaneBars)
  fixLaneBars(project.components, bars)

  // A Beat Seq drawn before it had lanes is one lane, and its wires name the
  // outputs it had then (see seqData.js, fixBeatSeqs)
  fixBeatSeqs(project)

  upgradeGraph(project)
  upgradeHistory(project.history)
}
