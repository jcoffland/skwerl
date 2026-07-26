// Pre-authored stock compounds built from the phase/shaper split.  Each
// factory returns a fresh config (mutable per palette instance).  See
// Compound.js for the compound config shape.
//
// Layout: control proxies use FRACTIONAL cell units (l/t/w/h in grid cells) --
// the layout engine scales them by block size, which already excludes the port
// gutters, so they never overflow.  Only edge PORTS use px (they hug the
// border via negative offsets, like defaultPortUI).
//
// Modulation: a plain proxy (knob) isn't connectable -- only declared external
// inputs/outputs become wireable dots.  So a knob you want to modulate is given
// an `input` name equal to its inner port and declared in `inputs`; the knob
// then doubles as its own wire target, exactly like a control on a normal
// component.

const base = (name, w, h, cat = 'oscillator') => ({
  type: 'compound', name, cat, width: w, height: h,
  resize: {minX: 1, minY: 1, maxX: 16, maxY: 16},
  inputs: {}, outputs: {},
  ui: [], data: {graph: {components: {}, connections: []}, history: {undo: [], redo: []}},
})

// Edge ports (px): inputs hug the left border, outputs the right; stacked.
const inPort = (name, id, p, i) => ({ui: 'port', input: name, ref: {id, port: p},
  units: 'px', w: 8, h: 8, l: -10, t: i * 18 + 6})
const outPort = (name, id, p, i) => ({ui: 'port', output: name, ref: {id, port: p},
  units: 'px', w: 8, h: 8, r: -10, t: i * 18 + 6})

// A knob proxy that also is a wireable input (external name == inner port).
const knob = (id, p, l, t, w, h, extra = {}) =>
  ({ui: 'knob', input: p, ref: {id, port: p}, l, t, w, h, ...extra})
// A plain (non-wireable) proxy control: select, button, sigplot, …
const ctrl = (ui, id, p, l, t, w, h, extra = {}) =>
  ({ui, ref: {id, port: p}, l, t, w, h, ...extra})


// Oscillator = PhaseGen -> Waveshaper.  A drop-in rebuild of UniversalOscillator
// as a compound: the phase engine and the waveform readout as separate nodes.
export function newOscillator() {
  const c = base('Oscillator', 3, 2)
  c.data.graph.components = {
    pg: {type: 'PhaseGen',   name: 'pg', x: 0, y: 0, inputs: {}},
    ws: {type: 'Waveshaper', name: 'ws', x: 3, y: 0, inputs: {mode: {value: 'sine'}}},
  }
  c.data.graph.connections = [{srcID: 'pg', srcPort: 'phase', dstID: 'ws', dstPort: 'phase'}]

  c.inputs = {
    freq: {type: 'signal'}, gate: {type: 'signal'}, fm: {type: 'signal'},
    pm: {type: 'signal'},
    sync: {type: 'scalar'}, stereo: {type: 'scalar'}, pw: {type: 'scalar'},
    fmMode: {type: 'scalar'},
  }
  c.outputs = {signal: {type: 'audio'}}

  c.ui = [
    inPort('freq', 'pg', 'freq', 0),
    inPort('gate', 'pg', 'gate', 1),
    inPort('fm',   'pg', 'fm',   2),
    inPort('pm',   'ws', 'pm',   3),
    outPort('signal', 'ws', 'signal', 0),

    ctrl('sigplot', 'ws', 'wave', 0, 0, 1.5, 1.5),
    ctrl('select', 'ws', 'mode', 0.25, 1.65, 1, 0.25),
    ctrl('button', 'ws', 'smooth',  1.5,  1.7, 0.75, 0.25, {icon: 'Smooth'}),
    ctrl('button', 'ws', 'bipolar', 2.25, 1.7, 0.75, 0.25, {icon: 'Bipolar'}),
    knob('pg', 'sync',   1.5,  0,    0.75, 0.75),
    knob('ws', 'pw',     2.25, 0,    0.75, 0.75, {label: 'width'}),
    knob('pg', 'stereo', 1.5,  0.85, 0.75, 0.75, {format: 'percent'}),
    knob('pg', 'fmMode', 2.25, 0.85, 0.75, 0.75, {label: 'lin/exp FM'}),
  ]
  return c
}


// LFO = SyncPhase -> Waveshaper.  Transport-locked, note-synced; produces any
// of the shaper's waveforms in the LFO frequency range.
export function newLFO() {
  const c = base('LFO', 3, 2)
  c.data.graph.components = {
    sp: {type: 'SyncPhase',  name: 'sp', x: 0, y: 0, inputs: {div: {value: '1/4'}}},
    ws: {type: 'Waveshaper', name: 'ws', x: 3, y: 0,
      inputs: {mode: {value: 'triangle'}, smooth: {value: 0}, bipolar: {value: 1}}},
  }
  c.data.graph.connections = [{srcID: 'sp', srcPort: 'phase', dstID: 'ws', dstPort: 'phase'}]

  c.inputs  = {rate: {type: 'signal'}, stereo: {type: 'scalar'}}
  c.outputs = {signal: {type: 'audio'}, gate: {type: 'signal'}}

  c.ui = [
    outPort('signal', 'ws', 'signal', 0),
    outPort('gate',   'sp', 'gate',   1),

    ctrl('sigplot', 'ws', 'wave', 0, 0, 1.5, 1.3),
    ctrl('select', 'sp', 'div',  0, 1.35, 1.5, 0.28),
    ctrl('select', 'ws', 'mode', 0, 1.68, 1.5, 0.28),
    knob('sp', 'rate',   1.6, 0.05, 0.7, 0.8, {label: 'rate'}),
    knob('sp', 'stereo', 2.3, 0.05, 0.7, 0.8, {format: 'percent'}),
    ctrl('button', 'ws', 'bipolar', 1.6,  1.0, 0.7, 0.28, {icon: 'Bipolar'}),
    ctrl('button', 'ws', 'smooth',  2.35, 1.0, 0.6, 0.28, {icon: 'Smooth'}),
  ]
  return c
}


// Random LFO = SyncPhase clocks a RandomWalk into a SampleHold.  The walk
// (mag = step size, reflected at +/-1) is the S&H's input; the S&H snapshots it
// each note division and `smooth` glides between steps.
export function newRandomLFO() {
  const c = base('Random LFO', 3, 2, 'random')
  c.data.graph.components = {
    sp: {type: 'SyncPhase',  name: 'sp', x: 0, y: 0, inputs: {div: {value: '1/4'}}},
    rw: {type: 'RandomWalk', name: 'rw', x: 2, y: 0, inputs: {}},
    sh: {type: 'SampleHold', name: 'sh', x: 2, y: 1, inputs: {}},
  }
  c.data.graph.connections = [
    {srcID: 'sp', srcPort: 'gate',   dstID: 'rw', dstPort: 'gate'},
    {srcID: 'sp', srcPort: 'gate',   dstID: 'sh', dstPort: 'gate'},
    {srcID: 'rw', srcPort: 'signal', dstID: 'sh', dstPort: 'signal'},
  ]

  c.inputs  = {rate: {type: 'signal'}, mag: {type: 'scalar'}, smooth: {type: 'scalar'}}
  c.outputs = {signal: {type: 'signal'}}

  c.ui = [
    outPort('signal', 'sh', 'signal', 0),

    ctrl('select', 'sp', 'div', 0, 0, 1.8, 0.3),
    knob('sp', 'rate',   0.1, 0.6, 0.8, 0.95, {label: 'rate'}),
    knob('rw', 'mag',    1.0, 0.6, 0.8, 0.95, {format: 'percent', label: 'mag'}),
    knob('sh', 'smooth', 2.0, 0.6, 0.8, 0.95, {label: 'smooth'}),
  ]
  return c
}
