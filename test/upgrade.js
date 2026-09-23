// What an older file becomes on the way in (see src/engine/upgrade.js).
//
// A project outlives the code that wrote it, so the shapes here are the ones
// real .skwerl files on disk still hold.  Two things have to hold for every
// upgrade: nothing an instance owned is lost -- where it sat, what it was
// called, every value set on it -- and running the set twice, or over a file
// that is already current, changes nothing.
//
//   node test/upgrade.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

// A retired class is replaced by one that is still here, and the port map that
// comes with it is the NEW class's -- so this reaches the registry, and every
// component class with it (see upgrade.retire)
await installGlobals()

const {upgradeProject, upgradeGraph, upgradeConfig} =
  await import(join(WORK, 'engine/upgrade.js'))

const same = (name, got, want) =>
  check(name, JSON.stringify(got) == JSON.stringify(want),
    JSON.stringify(got))

const OSC = {lib: 'default', name: 'Oscillator'}

// The whole-oscillator class, as a project written with one holds it: the full
// config it was saved with, values and all
const univOsc = () => ({
  type: 'UniversalOscillator', name: 'Osc', cat: 'oscillator',
  width: 3, height: 2, x: 12, y: 4, disabled: false,
  inputs: {
    freq:    {type: 'signal'},
    gate:    {type: 'signal'},
    pm:      {type: 'signal'},
    fm:      {type: 'signal'},
    sync:    {type: 'scalar', min: 0, max: 1, default: 0, value: 0.25},
    stereo:  {type: 'scalar', min: -1, max: 1, default: 0, value: 0},
    pw:      {type: 'scalar', min: 0.01, max: 0.99, default: 0.5, value: 0.3},
    fmMode:  {type: 'scalar', min: 0, max: 1, default: 0, value: 0},
    bipolar: {type: 'scalar', min: 0, max: 1, default: 1, value: 1},
    smooth:  {type: 'scalar', min: 0, max: 1, default: 1, value: 1},
    mode:    {type: 'enum', choices: ['sine', 'triangle', 'saw', 'square'],
      value: 'saw'},
  },
  outputs: {audio: {type: 'audio'}},
  state:   {signal: {}},
  ui:      [{state: 'signal', ui: 'sigplot', l: 0, t: 0, w: 1.5, h: 1.5}],
})


// The one that predates it: six waves, a phase input and nothing else
const plainOsc = (type = 'esaw') => ({
  type: 'Oscillator', cat: 'oscillator', width: 2, height: 2, x: 3, y: 7,
  inputs: {
    freq:    {type: 'signal'},
    phase:   {type: 'signal'},
    gate:    {type: 'signal'},
    type:    {type: 'enum', value: type,
      choices: ['sine', 'saw', 'square', 'triangle', 'esaw', 'psine']},
    bipolar: {type: 'scalar', min: 0, max: 1, default: 1, value: 0},
  },
  outputs: {audio: {type: 'audio'}},
})


console.log('\nthe oscillator that was one component')
{
  const graph = {
    components: {osc: univOsc(), amp: {type: 'MixPan'}},
    connections: [
      {srcID: 'osc', srcPort: 'audio', dstID: 'amp', dstPort: 'audio'},
      {srcID: 'amp', srcPort: 'audio', dstID: 'osc', dstPort: 'fm'},
    ],
  }

  upgradeGraph(graph)
  const osc = graph.components.osc

  same('it links the library entry it became', osc.ref, OSC)
  check('...as a compound', osc.type == 'compound')
  same('...keeping where it sat and what it was called',
    [osc.name, osc.layout?.x, osc.layout?.y], ['Osc', 12, 4])
  same('...and every value that was set on it',
    [osc.inputs.sync.value, osc.inputs.pw.value, osc.inputs.mode.value],
    [0.25, 0.3, 'saw'])
  check('nothing of the class travels with it',
    !osc.ui && !osc.outputs && !osc.state && osc.layout?.width == undefined)

  same('the wire off it follows the port that moved',
    graph.connections.map(c => `${c.srcPort}->${c.dstPort}`),
    ['signal->audio', 'audio->fm'])

  // Older still: the gate was called `trigger`, and a project written then has
  // been carrying a wire that connects to nothing since it was renamed
  const older = {
    components: {osc: univOsc()},
    connections: [{srcID: 'seq', srcPort: 'gate', dstID: 'osc',
      dstPort: 'trigger'}],
  }

  older.components.osc.inputs.trigger = older.components.osc.inputs.gate
  delete older.components.osc.inputs.gate
  upgradeGraph(older)

  same('the gate it first called a trigger is one again',
    older.connections.map(c => c.dstPort), ['gate'])

  const once = JSON.stringify(graph)
  upgradeGraph(graph)
  check('...and a second pass changes nothing', JSON.stringify(graph) == once)
}


console.log('\nthe oscillator before that')
{
  const graph = {
    components: {osc: plainOsc()},
    connections: [
      {srcID: 'lfo', srcPort: 'signal', dstID: 'osc', dstPort: 'phase'},
    ],
  }

  upgradeGraph(graph)
  const osc = graph.components.osc

  same('its wave is a mode', osc.inputs.mode, {value: 'saw'})
  check('...it stays unipolar', osc.inputs.bipolar.value === 0)
  check('...and it keeps the antialiasing it never had off',
    osc.inputs.smooth.value === 0)
  same('its phase input is the shaper\'s pm, and the wire follows',
    graph.connections.map(c => c.dstPort), ['pm'])
  check('...which is wire-only, so it stores nothing of its own',
    osc.inputs.pm == undefined && osc.inputs.phase == undefined)

  const sine = {components: {osc: plainOsc('psine')}}
  upgradeGraph(sine)
  check('a wave with no equivalent falls back to the nearest',
    sine.components.osc.inputs.mode.value == 'sine')
}


console.log('\nwhere else one can be')
{
  const inner = {
    components: {osc: univOsc()},
    connections: [
      {srcID: 'osc', srcPort: 'audio', dstID: 'out', dstPort: 'audio'},
    ],
  }

  const stack = () => ({
    undo: [['add-comp', {id: 'osc', config: univOsc()}],
      ['mov-comps', {osc: {endX: 1, endY: 2}}]],
    redo: [],
  })

  const project = {
    components: {
      comp: {type: 'compound', data: {graph: inner, history: stack()}},
    },
    connections: [],
    history: stack(),
  }

  upgradeProject(project, 8)

  check('a compound\'s internals are upgraded with it',
    inner.components.osc.ref?.name == 'Oscillator')
  same('...and the wires inside it', inner.connections.map(c => c.srcPort),
    ['signal'])
  check('what the undo stack holds is upgraded too',
    project.history.undo[0][1].config.ref?.name == 'Oscillator')
  check('...including the stack a compound keeps for its own editor',
    project.components.comp.data.history.undo[0][1].config.ref?.name
      == 'Oscillator')
  check('...and a command carrying no config is left alone',
    project.history.undo[1][0] == 'mov-comps')
}


console.log('\nthe upgrades that came before')
{
  const project = {
    components: {
      seq: {type: 'BeatSeq', data: {patterns: [{steps: 4, vels: [1]}],
        pattern: 0, div: '1/16'}},
      auto: {type: 'Automation', data: {curves: [{points: [{t: 0, v: 1}]}]}},
    },
    connections: [
      {srcID: 'seq', srcPort: 'gate', dstID: 'auto', dstPort: 'gate'},
    ],
  }

  upgradeProject(project, 16)

  check('a Beat Seq drawn before lanes is one lane',
    project.components.seq.data.banks?.[0].seqs[0].steps == 4)
  same('...and its wires name lane 0',
    project.connections.map(c => c.srcPort), ['note0'])
  // ...and that length is what the clip it becomes is made as: one clip at the
  // song's zero, as long as the lane was (see upgrade.fixLaneClips).  Read off
  // a LANES now -- an Automation is retired into one on the way in, and its
  // curves come across untouched (see docs/Lanes.md)
  const auto = project.components.auto
  const clip = auto.data.lanes[0].clips[0]
  check('a lane drawn before lanes had a length spans the song it was saved with',
    clip.bars == 16 && clip.len == 16 && clip.at == 0)
  check('...and `curves` is gone with it', auto.data.curves === undefined)
}


console.log('\nan Automation is a Lanes')
{
  // Every lane the old component COUNTED comes across, empty ones included:
  // the count is what its ports were built from, so an empty lane still had a
  // wire's worth of meaning.
  const project = {
    components: {
      a: {type: 'Automation', inputs: {}, outputs: {},
        data: {lanes: 3, labels: ['cut', '', 'amp'], snap: false, laneH: 80,
          clips: [[{at: 0, len: 4, bars: 4, points: [{t: 0, v: 0}]}], [],
            [{at: 2, len: 2, bars: 2, points: [{t: 0, v: 1}]}]]}},
    },
    connections: [
      {srcID: 'a', srcPort: 'out0', dstID: 'b', dstPort: 'in'},
      {srcID: 'a', srcPort: 'out2', dstID: 'b', dstPort: 'other'},
    ],
  }

  upgradeProject(project, 16)
  const d = project.components.a.data

  check('the class is retired', project.components.a.type == 'Lanes')
  check('every lane it counted comes across', d.lanes.length == 3)
  check('...in slot order, drawn in that order too', `${d.order}` == '0,1,2')
  check('a label becomes the lane`s name',
    d.lanes[0].name == 'cut' && d.lanes[2].name == 'amp')
  check('the clips come over untouched',
    d.lanes[0].clips[0].len == 4 && d.lanes[2].clips[0].at == 2)
  check('...and an empty lane stays empty', d.lanes[1].clips.length == 0)
  check('the editor prefs come with it', d.snap === false && d.laneH == 80)

  // The old keys are GONE, not merged over.  A bag that kept them would carry
  // them in every file from now on (see upgrade.retire).
  check('nothing of the old shape is left',
    d.clips === undefined && d.labels === undefined &&
    !Number.isFinite(d.lanes))

  // Lane i -> slot i, so every wire lands where it was
  same('every wire follows its lane',
    project.connections.map(c => c.srcPort), ['auto0', 'auto2'])

  // Idempotent, as every upgrade here is
  const again = JSON.parse(JSON.stringify(project))
  upgradeProject(again, 16)
  check('running it twice changes nothing',
    JSON.stringify(again.components.a) == JSON.stringify(project.components.a))
}


console.log('\nthe four shifters that became one')
{
  // As a project written with one holds it: same ports on all four, so the
  // only thing that has to survive is which engine it was
  const shifter = type => ({
    type, name: 'Shift', cat: 'fx', layout: {x: 7, y: 3, width: 1, height: 1},
    disabled: false,
    inputs: {
      audio: {type: 'audio', bypass: 'audio'},
      pitch: {type: 'signal', min: -60, max: 60, default: 0, value: -12,
        mod: 0.4, modMode: 'add'},
    },
    outputs: {audio: {type: 'audio'}},
  })

  for (const [was, mode] of
    [['PSOLAShift', 'psola'], ['STFTShift', 'stft'], ['PVDRShift', 'pvdr']]) {
    const got = upgradeConfig(shifter(was))

    check(`${was} becomes a Pitch Shift`, got.type == 'PitchShift')
    check(`...set to ${mode}`, got.inputs.mode.value == mode)
    check('...keeping the shift it was set to', got.inputs.pitch.value == -12)
    // Same ports and same ranges on all four, so a depth means what it meant
    check('...and what was modulating it, at the depth it had',
      got.inputs.pitch.mod == 0.4 && got.inputs.pitch.modMode == 'add')
    same('...and where it sat and what it was called',
      [got.name, got.layout?.x, got.layout?.y], ['Shift', 7, 3])
  }

  // The fourth was already called PitchShift, so it is recognized by SHAPE:
  // no `mode` port at all.  A new one arrives with one and must be left be.
  {
    const old = shifter('PitchShift')
    delete old.inputs.mode
    const got = upgradeConfig(old)

    check('a Pitch Shift older than the merge keeps the OLA head',
      got.inputs.mode.value == 'ola')

    const twice = JSON.stringify(upgradeConfig(got))
    check('...and a second pass changes nothing',
      twice == JSON.stringify(got))
  }

  {
    const now = shifter('PitchShift')
    now.inputs.mode =
      {type: 'enum', choices: ['ola', 'psola'], default: 'psola',
        value: 'psola'}

    const was = JSON.stringify(now)
    upgradeConfig(now)
    check('a Pitch Shift saved since is left exactly as it was',
      JSON.stringify(now) == was)
  }

  // A wire naming one keeps its ports, because none of them moved
  {
    const graph = {
      components: {sh: shifter('PSOLAShift')},
      connections: [
        {srcID: 'x', srcPort: 'audio', dstID: 'sh', dstPort: 'audio'},
        {srcID: 'sh', srcPort: 'audio', dstID: 'y', dstPort: 'audio'},
      ],
    }

    upgradeGraph(graph)
    same('the wires are untouched, no port having moved',
      graph.connections.map(c => c.srcPort + '>' + c.dstPort),
      ['audio>audio', 'audio>audio'])
  }
}


console.log('\nthe drive knobs that became a trim')
{
  // A linear 1..50 gain into a tanh that no longer exists, as dB.  The wires
  // that named it have to follow, or a modulated drive is silently unpatched.
  const project = {
    version: '1.0',
    components: {
      flt: {type: 'FilterSVF', x: 0, y: 0, inputs: {
        freq:  {value: 800},
        gain:  {value: 6},                       // the shelf gain, untouched
        drive: {value: 20, mod: 0.5, midi: {cc: 7}},
      }},
      eq:  {type: 'EQ', x: 4, y: 0, inputs: {drive: {value: 1}}},
      lfo: {type: 'Noise', x: 8, y: 0},
    },
    connections: [
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'drive'},
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'freq'},
    ],
  }

  upgradeProject(project, 4)
  const flt = project.components.flt.inputs
  const eq  = project.components.eq.inputs

  check('`drive` is gone', flt.drive === undefined)
  check('...and its gain is `trim`, in dB', flt.trim?.value == 26.02,
    `${flt.trim?.value}`)
  check('...the shelf `gain` is left alone', flt.gain?.value == 6)
  check('...the MIDI mapping rides along', flt.trim?.midi?.cc == 7)
  check('...and the depth is scaled to the new travel',
    Math.abs(flt.trim?.mod - 0.5 * 34 / 58) < 1e-9, `${flt.trim?.mod}`)

  same('the wire follows the rename',
    project.connections.map(c => c.dstPort), ['trim', 'freq'])

  check('the old default converts to the new one', eq.trim?.value === 0,
    `${eq.trim?.value}`)

  // Twice over the same file changes nothing, and a current file is untouched
  const once = JSON.stringify(project)
  upgradeProject(project, 4)
  check('idempotent', JSON.stringify(project) == once)
}


console.log('\nthe biquad filter that became the SVF')
{
  // Same ports, same ranges, so everything but two carries over by name.  The
  // SVF has ONE band-pass, and `drive` makes the same move to `trim` the SVF's
  // own did -- which is a RENAMED on a class RETIRED in the same pass, so this
  // is also the test that the two compose.
  const project = {
    version: '1.0',
    components: {
      flt: {type: 'Filter', x: 3, y: 5, name: 'lp', disabled: true, inputs: {
        freq:  {value: 800, mod: 0.7, modMode: 'add'},
        res:   {value: 2.5},
        gain:  {value: -6},
        type:  {value: 'bp24'},
        drive: {value: 20, mod: 0.5, midi: {cc: 7}},
      }},
      lfo: {type: 'Noise', x: 8, y: 0},
    },
    connections: [
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'drive'},
      {srcID: 'lfo', srcPort: 'signal', dstID: 'flt', dstPort: 'freq'},
    ],
  }

  upgradeProject(project, 4)
  const flt = project.components.flt
  const ins = flt.inputs

  check('the class is the SVF', flt.type == 'FilterSVF', flt.type)
  check('...and what the instance owned rides along',
    flt.name == 'lp' && flt.disabled === true &&
    flt.layout.x == 3 && flt.layout.y == 5)

  check('the ports that did not move keep their values',
    ins.freq?.value == 800 && ins.res?.value == 2.5 && ins.gain?.value == -6)

  // The biquad's two band-pass orders are one filter on the SVF: its pole pair
  // is what makes both skirts, so there is no 6dB-per-side version to keep
  check('both band-pass orders land on the one the SVF has',
    ins.type?.value == 'bp', `${ins.type?.value}`)

  check('`drive` is gone', ins.drive === undefined)
  check('...and its gain is `trim`, in dB', ins.trim?.value == 26.02,
    `${ins.trim?.value}`)
  check('...the MIDI mapping rides along', ins.trim?.midi?.cc == 7)

  same('the wire follows the rename',
    project.connections.map(c => c.dstPort), ['trim', 'freq'])

  // A depth is the port's own, so a retirement keeps it wherever it kept the
  // units -- and where the units moved, the rename that moved them scales it
  check('a modulation depth survives the retirement', ins.freq?.mod == 0.7,
    `${ins.freq?.mod}`)
  check('...with the mode it was in', ins.freq?.modMode == 'add')
  check('...and the depth on the renamed port is scaled to its new travel',
    Math.abs(ins.trim?.mod - 0.5 * 54 / 58) < 1e-9, `${ins.trim?.mod}`)

  const once = JSON.stringify(project)
  upgradeProject(project, 4)
  check('idempotent', JSON.stringify(project) == once)
}


console.log('\na project that is already current')
{
  const project = {
    components: {
      osc: {type: 'compound', ref: OSC, name: 'Oscillator',
        layout: {x: 0, y: 0},
        inputs: {mode: {value: 'sine'}}},
      ws:  {type: 'Waveshaper', layout: {x: 4, y: 0}},
    },
    connections: [
      {srcID: 'osc', srcPort: 'signal', dstID: 'ws', dstPort: 'phase'},
    ],
  }

  const was = JSON.stringify(project)
  upgradeProject(project, 4)
  check('nothing is touched', JSON.stringify(project) == was)

  check('a config with nothing to do comes back as it was',
    upgradeConfig(project.components.ws) === project.components.ws)
}


console.log('\nthe EQ mid/side that became a basis and a domain per band')
{
  // A whole-EQ setting is every band assigned the same way, so that is what it
  // has to convert to -- and `stereo` is the new default, so it converts to
  // nothing at all.
  const at = proc => upgradeConfig({type: 'EQ', x: 0, y: 0,
    inputs: {proc: {value: proc}, gain0: {value: 6}}})

  const mid = at('mid')
  check('mid becomes the M/S basis', mid.inputs.basis?.value == 'ms',
    `${mid.inputs.basis?.value}`)
  check('...with every band on the mid',
    Array.from({length: 8}, (_, i) => mid.inputs[`dom${i}`]?.value)
      .every(v => v == 'a'))
  check('...and `proc` is gone', !('proc' in mid.inputs))
  check('...and what the bands held rides along', mid.inputs.gain0.value == 6)

  const side = at('side')
  check('side becomes the M/S basis on the side',
    side.inputs.basis?.value == 'ms' && side.inputs.dom0?.value == 'b')

  // `stereo` was the default and is what every band on the pair already means
  const st = at('stereo')
  check('stereo needs no basis and no domains',
    !('proc' in st.inputs) && st.inputs.basis == undefined &&
    st.inputs.dom0 == undefined)

  // Idempotent: over what it just wrote, there is no `proc` to recognize
  const twice = upgradeConfig(at('mid'))
  check('running it again changes nothing',
    twice.inputs.basis.value == 'ms' && twice.inputs.dom0.value == 'a')

  // ...and an EQ that never had one is left alone
  const fresh = upgradeConfig({type: 'EQ', x: 0, y: 0,
    inputs: {basis: {value: 'lr'}, dom0: {value: 'b'}}})
  check('an EQ saved since is untouched',
    fresh.inputs.basis.value == 'lr' && fresh.inputs.dom0.value == 'b')
}


console.log('\nthe faces that grew')
{
  // An instance stores its own size, so a face given more controls than it
  // used to have has to be given the room for them -- upwards only, and never
  // over a size someone chose themselves.
  const at = (type, width, height) =>
    upgradeConfig({type, x: 0, y: 0, width, height})

  const ws = at('Waveshaper', 2, 2)
  check('a 2x2 Waveshaper grows to fit its unison row',
    ws.layout.width == 4 && ws.layout.height == 2, `${ws.layout.width}x${ws.layout.height}`)

  const sw = at('StereoWidener', 2, 1)
  check('a 2x1 Stereo Widener grows to fit its plot',
    sw.layout.width == 3 && sw.layout.height == 2, `${sw.layout.width}x${sw.layout.height}`)

  // ...and neither shrinks one that was dragged larger, nor moves one twice
  const big = at('Waveshaper', 8, 6)
  check('a face dragged larger is left alone',
    big.layout.width == 8 && big.layout.height == 6, `${big.layout.width}x${big.layout.height}`)

  const twice = upgradeConfig(at('Waveshaper', 2, 2))
  check('running it again changes nothing',
    twice.layout.width == 4 && twice.layout.height == 2, `${twice.layout.width}x${twice.layout.height}`)

  // A component with no size of its own has nothing to correct: the class
  // decides, and writing one here would freeze it at today's
  const bare = upgradeConfig({type: 'Waveshaper', x: 0, y: 0})
  check('an instance with no stored size keeps none',
    bare.layout?.width == undefined && bare.layout?.height == undefined)
}


// ---- an XY pad binds its axes -------------------------------------------
// It used to be a `state` element naming them as `x`/`y` -- siblings of the
// leaf its ref pointed at.  Nothing declared them, so neither could be wired,
// and deleting an unrelated knob orphaned them (see upgrade.fixXYPad).
console.log('\nan XY pad`s axes')
{
  const pad = () => ({type: 'compound', inputs: {}, outputs: {},
    state: {pad: {}}, ui: [{ui: 'xypad', state: 'pad', x: 'vowel',
      y: 'register', ref: {id: 'fof', port: 'wave'}, l: 4, t: 8}]})

  const c = pad()
  upgradeConfig(c)
  const el = c.ui[0]

  check('the X axis is the element`s own binding',
    el.input == 'vowel' && el.ref?.port == 'vowel', JSON.stringify(el.ref))
  check('...and the Y axis is its first extra one',
    el.more?.[0]?.input == 'register' &&
    el.more[0].ref?.port == 'register', JSON.stringify(el.more))
  check('both point at the leaf the old ref named', el.ref?.id == 'fof' &&
    el.more[0].ref?.id == 'fof')
  check('both are declared, which is what makes them wireable',
    !!c.inputs.vowel && !!c.inputs.register)
  check('the old naming is gone',
    el.x == undefined && el.y == undefined && el.state == undefined)
  check('its geometry is untouched', el.l == 4 && el.t == 8)

  // A class face binds by name alone -- there is no inner endpoint to point at
  const cls = {type: 'compound', inputs: {}, outputs: {}, state: {},
    ui: [{ui: 'xypad', state: 'pad', x: 'a', y: 'b'}]}
  upgradeConfig(cls)
  check('with no ref it binds by name and adds none',
    cls.ui[0].input == 'a' && cls.ui[0].more[0].input == 'b' &&
    !cls.ui[0].ref && !cls.ui[0].more[0].ref)

  const twice = JSON.stringify(c)
  upgradeConfig(c)
  check('running it again changes nothing', JSON.stringify(c) == twice)

  // ...and an element already in the new shape is not touched either
  const now = {type: 'compound', inputs: {}, outputs: {}, state: {},
    ui: [{ui: 'xypad', input: 'x1', more: [{input: 'y1'}]}]}
  const was = JSON.stringify(now)
  upgradeConfig(now)
  check('a pad that never had the old shape is left alone',
    JSON.stringify(now) == was)
}


console.log('\nthe ladder type that became a shape and a circuit')
{
  const moog = (value, rest = {}) => ({type: 'FilterMoog',
    inputs: {freq: {value: 800}, type: {value}, ...rest}})

  for (const [was, type, mode] of [['mgl6', 'lp6', 'norm'],
    ['mgl24', 'lp24', 'norm'], ['acid', 'lp24', 'acid'],
    ['ems', 'lp24', 'ems'], ['dirty', 'lp24', 'dirty']]) {
    const c = moog(was)
    upgradeConfig(c)
    check(`${was} is ${type} on ${mode}`,
      c.inputs.type.value == type && c.inputs.mode.value == mode,
      `${c.inputs.type.value} / ${c.inputs.mode.value}`)
  }

  // What the instance owned rides along: the split is a value, not a port move
  const kept = moog('acid', {freq: {value: 120, mod: 0.4}})
  upgradeConfig(kept)
  check('everything else on the component is untouched',
    kept.inputs.freq.value == 120 && kept.inputs.freq.mod == 0.4)

  const c = moog('ems')
  upgradeConfig(c)
  const twice = JSON.stringify(c)
  upgradeConfig(c)
  check('running it again changes nothing', JSON.stringify(c) == twice)

  // A current file names a shape, and no shape is in the old vocabulary
  const now = moog('hp12', {mode: {value: 'dirty'}})
  const was = JSON.stringify(now)
  upgradeConfig(now)
  check('a file saved since is left alone', JSON.stringify(now) == was)
}


console.log('\nthe piano roll whose loop was two inputs')
{
  const roll = () => ({type: 'PianoRoll',
    inputs: {start: {value: 0}, end: {value: 1}, gate: {}},
    data: {patterns: [{len: 8, notes: []}, {len: 12, notes: []}], pattern: 0}})

  const c = roll()
  upgradeConfig(c)
  same('each pattern loops over what it was long, from the top',
    c.data.patterns.map(p => p.play), [{from: 0, bars: 2}, {from: 0, bars: 3}])
  check('...with no `len` left', c.data.patterns.every(p => !('len' in p)))
  check('...and no start or end', !c.inputs.start && !c.inputs.end &&
    !!c.inputs.gate)

  const twice = JSON.stringify(c)
  upgradeConfig(c)
  check('running it again changes nothing', JSON.stringify(c) == twice)

  // A project knows how long its bar is
  const p = {timeSig: '3/4', components: {pr: roll()}, connections: []}
  upgradeProject(p, 16)
  same('...and in 3/4 a bar is three beats',
    p.components.pr.data.patterns.map(p => p.play.bars), [8 / 3, 4])
}


done('upgrade')
