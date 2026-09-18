// The tripwire for a Vue proxy in the graph.
//
// The bug it is for is silent until something clones a config, at which point
// `structuredClone` throws `#<Object> could not be cloned` with no path and no
// culprit.  Twice now (see engine/guardProxy.js).  So this checks the walk finds
// one wherever it is, and -- just as important -- that it does not cry wolf over
// the things a config legitimately holds.
//
//   node test/guard.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'
import {toRaw} from 'vue'

await installGlobals()

const {proxyAt} = await import(join(WORK, 'engine/guardProxy.js'))

// A stand-in for what Vue hands back: the marker is the whole of the test, since
// that is the whole of what the guard can see without importing vue
const proxy = target => ({__v_raw: target})


// ---- it finds one, wherever it is ----------------------------------------
same('a proxy one level down', proxyAt({inputs: proxy({})}), 'inputs')
same('...and by its path',
  proxyAt({state: {wave: {inputs: proxy({})}}}), 'state.wave.inputs')
same('...through an array',
  proxyAt({ui: [{}, {ref: proxy({})}]}), 'ui.1.ref')

// The shape that got through: Vue raws the value it is HANDED, so a direct
// assignment is clean and the same object nested inside a fresh one is not
same('...nested in a fresh object, which is how it gets in',
  proxyAt({state: {wave: {type: 'Wavetable', inputs: proxy({}), data: {}}}}),
  'state.wave.inputs')

// The path names the component when it is given one, since a graph walk answers
// for whichever config it was handed
same('a path the caller rooted', proxyAt({inputs: proxy({})}, 'compound-0'),
  'compound-0.inputs')


// ---- ...and cries wolf over nothing ---------------------------------------
check('a plain config is clean', !proxyAt({
  type: 'compound', name: 'FM Unit',
  inputs: {freq: {type: 'signal', value: 440}},
  ui: [{ui: 'knob', input: 'freq', ref: {id: 'osc', port: 'freq'}}],
  data: {graph: {components: {osc: {type: 'PhaseGen'}}, connections: []}},
}))

check('a sample buffer is not walked into',
  !proxyAt({data: {samples: new Float32Array(1024)}}))
check('...nor a raw one', !proxyAt({data: {buf: new ArrayBuffer(64)}}))

// The handle you are holding is not a finding.  `App.graph` is reactive by
// definition and every config reached through it is too, so reporting the root
// made the net warn on every autosave and mean nothing.
check('a reactive handle is not a finding', !proxyAt(proxy({type: 'compound'})))
check('...even with a clean config behind it',
  !proxyAt(proxy({inputs: {freq: {value: 440}}})))

// An alias -- one object reachable by two paths -- is what the hoist publishes
// on purpose, and a cycle is what `_owner` would be if it were enumerable
const leaf = {inputs: {scale: {value: 'Blues'}}}
check('an alias is not a proxy',
  !proxyAt({state: {keys: leaf}, data: {graph: {components: {at: leaf}}}}))

const cycle = {type: 'compound'}
cycle.self = cycle
check('and a cycle terminates', !proxyAt(cycle))

// ...but NOTHING is skipped for being "not really the graph".  A clone takes
// every own enumerable key, so this has to look at every one of them -- skipping
// the undo stack is what hid the bug this exists for (see engine/guardProxy.js)
same('a cache is not skipped', proxyAt({data: {_levels: proxy({})}}),
  'data._levels')
same('...nor is the undo stack',
  proxyAt({data: {history: {undo: [['edit', proxy({})]]}}}),
  'data.history.undo.0.1')


// ---- the hoist over REAL reactive state -----------------------------------
//
// The oracle the first two attempts at this did not have.  The UI's graph is
// reactive and `CompGraphHistory.onEdit` hoists over it on every face edit, so
// this is that call with Vue's own proxies rather than a stand-in -- which is
// the only thing that can say whether the hoist leaks one.
//
// It has leaked twice.  `inputs`/`data` carried into the published element
// (2026-09-17, `#<Object> could not be cloned`), and then `{...held}` -- where
// spreading a reactive object copies every key THROUGH it, so a `media` array a
// class declares on its state element came across as a proxy and the message
// changed to `[object Array]`.  Both are one mistake, and it is invisible in the
// source: `a.b = x` is safe because Vue unwraps what it is handed, `{x}` is not.
{
  const {reactive}    = await import('vue')
  const {hoistConfig} = await import(join(WORK, 'engine/CompoundMap.js'))

  // A leaf whose state element carries what a class declares on one -- a view
  // name, the media kinds it accepts, its data bag -- and a port with a choice
  // list, which is the other array in reach
  const live = reactive({
    type: 'compound', name: 'WT Osc', inputs: {}, outputs: {}, state: {},
    ui: [{state: 'wave', ui: 'wavetable', ref: {id: 'wt', port: 'wave'}},
      {input: 'mode', ui: 'select', ref: {id: 'wt', port: 'mode'}}],
    data: {graph: {components: {wt: {
      type: 'Wavetable',
      inputs: {mode: {type: 'enum', choices: ['a', 'b']}},
      state: {wave: {ui: 'wavetable', media: ['wavetable']}},
      data: {frames: [{points: [0, 1]}], src: 'user://w/PWM.wav'},
    }}, connections: []}},
  })

  hoistConfig(live, 'wtc')

  const at = proxyAt(toRaw(live), 'wtc')
  check('the hoist leaves no proxy in the config', !at, at ?? '')

  // ...which is the whole of what the drag copy needs (see DragGridAction)
  let threw = null
  try {structuredClone(toRaw(live))} catch (e) {threw = e.message}
  check('so a drag copy can clone it', !threw, threw ?? '')

  // And what it published is still the leaf's own objects, not copies of them
  const leaf = toRaw(live).data.graph.components.wt
  check('  while still publishing the leaf itself',
    toRaw(live).pub.state.wave.inputs === toRaw(leaf.inputs))
  check('  and its bag',
    toRaw(live).pub.state.wave.data === toRaw(leaf.data))
}


// ---- ...and across a library boundary, where the bag is COPIED -------------
//
// A linked compound is a black box, so the hoist cannot publish the leaf's own
// bag -- its caches must not cross -- and copies it instead (see faceData,
// ownData).  A copy built by reading a reactive bag is the same leak by another
// route, and the arrays are the same ones: a curve's points, a document's
// frames.
{
  const {reactive}    = await import('vue')
  const {hoistConfig} = await import(join(WORK, 'engine/CompoundMap.js'))

  const live = reactive({
    type: 'compound', inputs: {}, outputs: {}, state: {},
    ui: [{state: 'shape', ui: 'curve', ref: {id: 'lib', port: 'curve'}}],
    data: {graph: {components: {lib: {
      type: 'compound', ref: {lib: 'mine', name: 'Env'},
      inputs: {}, outputs: {}, state: {},
      ui: [{state: 'curve', ui: 'curve', ref: {id: 'c', port: 'curve'}}],
      data: {graph: {components: {c: {
        type: 'Curve',
        data: {points: [{x: 0, y: 1}], _levels: [1, 2, 3]},
        state: {curve: {ui: 'curve', media: ['curve']}},
      }}, connections: []}},
    }}, connections: []}},
  })

  hoistConfig(live, 'env')

  const at = proxyAt(toRaw(live), 'env')
  check('the copy across a boundary is raw too', !at, at ?? '')

  let threw = null
  try {structuredClone(toRaw(live))} catch (e) {threw = e.message}
  check('  so that clones as well', !threw, threw ?? '')

  // ...and the caches stayed on the far side of it
  check('  without the caches',
    toRaw(live).pub.state.shape?.data?._levels === undefined)
}

// ---- opening a compound for editing ---------------------------------------
//
// THE one that was actually reported, three times over, and the one the hoist
// had nothing to do with.  `App.makeSubGraph` used to ensure the sub-editor's
// undo stacks existed by rebuilding the object from itself:
//
//   cfg.data.history = {undo: cfg.data.history?.undo || [], redo: ...}
//
// -- which reads each array back THROUGH the reactive config and nests the
// proxy it gets in a fresh object.  From then on the compound could not be
// structured-cloned, so a Ctrl-drag copy of it threw `[object Array] could not
// be cloned` on every pointer move, and it took editing the compound once to
// arm it.
//
// Mirrored here rather than called, since it is a method on a Vue component:
// `test/proxy.js` does the same for App's echo routing and says so.
{
  const {reactive} = await import('vue')

  const cfg = reactive({type: 'compound',
    data: {graph: {components: {}, connections: []},
      history: {undo: [], redo: []}}})

  // As it is now: filled in place, nothing rebuilt from itself
  cfg.data ??= {graph: {components: {}, connections: []}}
  cfg.data.graph ??= {components: {}, connections: []}
  cfg.data.history ??= {}
  cfg.data.history.undo ??= []
  cfg.data.history.redo ??= []

  const at = proxyAt(toRaw(cfg), 'c0')
  check('opening a compound leaves its history raw', !at, at ?? '')

  let threw = null
  try {structuredClone(toRaw(cfg))} catch (e) {threw = e.message}
  check('  so a Ctrl-drag copy of it clones', !threw, threw ?? '')

  // ...and the old form is what the guard now catches, which it did not while
  // it was skipping `history` as "not really the graph"
  const was = reactive({type: 'compound',
    data: {graph: {}, history: {undo: [], redo: []}}})

  was.data.history = {undo: was.data.history?.undo || [],
    redo: was.data.history?.redo || []}

  same('and the shape that caused it is named now',
    proxyAt(toRaw(was), 'c0'), 'c0.data.history.undo')
}

done('guard')
