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
//   upgradeGraph(graph, song)      any graph on its own: a library entry's
//                                  internals (see Libraries.add)
//   upgradeConfig(config, song)    one component, wherever it was found
//
// `song` is `{bars, beats}` -- how long the song is and how many beats a bar --
// for the upgrades that need it.  Only a project can say, so everything else
// is upgraded against 4/4 and LANE_BARS.
//
// The one upgrade that is not here is normalizeCompound (see Compound.js): a
// compound's face model is brought up to date on every add rather than only on
// a load, since a compound also arrives from the library and from the face
// editor, and it has to be current whichever it came from.

import {fixLaneBars, LANE_BARS} from './transport.js'
import {clampClip, idClips} from './clips.js'
import {kindOf, CURVE} from './kinds/index.js'
import {groupOrder}  from './laneGroups.js'
import {BLANK_STEPS, nearestDiv, stepBeats, isSteps, stepsToEvents}
  from './seqSteps.js'
import {docPoints}   from './frameDoc.js'
import {pointsOf, scaleTimes} from '../algo/CurveShape.js'
import {portSpec, OWNED} from './portConfig.js'
import ComponentRegistry from './ComponentRegistry.js'
import {layoutOf} from './layout.js'
import {barBeats, beatsFor} from './MusicalTime.js'
import {fixRefs}  from './mediaRefs.js'


// A retired component class, and what a project holding one gets instead:
// `ref` for the library compound the class became, linked exactly as the
// palette would drop a new one in, or `type` for another class.
// `inputs`/`outputs` name the ports that moved, `drop` the inputs the
// replacement has no counterpart for (their values and their wires go),
// `values` what the replacement has to be told to keep sounding the same, and
// `choices` how an enum's values translate.  Anything not named keeps the name
// it had.
//
// Oscillator and UniversalOscillator both became `default:Oscillator`, which
// is PhaseGen + Waveshaper and does what either of them did.  The old
// Oscillator had no antialiasing, so what it drew is `smooth` off; its `esaw`
// and `psine` have no equivalent and fall back to the wave they are nearest.
//
// The three shifters became modes of Pitch Shift, which was the fourth.  They
// differed in the engine alone -- same ports, same names, same face -- so
// each keeps everything it had and is told which engine it was.
//
// The biquad Filter became Filter SVF, which had been its transparent sibling.
// Every port but two carries over untouched -- same name, same range, same
// default -- so an instance keeps its sound where its sound was the filter and
// not the drive.  The SVF has ONE band-pass, its pole pair being what makes
// both skirts, so the biquad's two orders of one both land on it; `drive` was a
// pre-gain into a saturating cascade and becomes `trim`, a linear output level
// in dB, which is the same move the SVF's own `drive` already made (see
// RENAMED).  A patch that leaned on that saturation wants a Harmonic Distortion
// after the filter, which is where saturation lives now.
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

  PSOLAShift: {type: 'PitchShift', values: {mode: 'psola'}},
  STFTShift:  {type: 'PitchShift', values: {mode: 'stft'}},
  PVDRShift:  {type: 'PitchShift', values: {mode: 'pvdr'}},

  Filter: {type: 'FilterSVF', choices: {type: {bp12: 'bp', bp24: 'bp'}}},

  // The first Reverb, retired for Freeverb.  Every port it had but one has a
  // namesake there -- size, decay, pre, damp, diff, mod, mix, and the audio
  // either side -- and a value outside Freeverb's range is held to it as the
  // component is built.  Its `mode` (ambient, hall, spring, plate, reverse)
  // has no counterpart and goes.
  Reverb: {type: 'Freeverb', drop: ['mode']},

  // Gain Pan and Mix Pan 4 were one mixer at a fixed one channel and a fixed
  // four.  Every port keeps its name, so nothing is rewired -- what they need
  // is a COUNT, since the port set is a function of it and the wires would
  // otherwise land on a mixer with a single channel (see engine/strips.js).
  //
  // Counted from what the old config declares rather than from the class, which
  // no longer exists to ask.  The count then settles like any other: a channel
  // nothing refers to -- no wire, no value -- collapses on the first pass.
  GainPan: {type: 'MixPan', data: c => ({...c.data, strips: 1})},
  MixPan4: {type: 'MixPan',
    data: c => ({...c.data, strips: audioCount(c)})},

  // Automation became Lanes, which is the same component for every kind of clip
  // rather than for curves alone (see docs/Lanes.md).  A curve clip is already a
  // Lanes clip -- no `kind` means curve -- so not one of them is rewritten; what
  // moves is the shape AROUND them.
  //
  // Automation kept a lane count, a list of labels and a list of clip lists, all
  // three indexed by position.  Lanes keeps one list of lane bags indexed by
  // SLOT and a separate order saying which row each is drawn on.  Lane `i`
  // becomes slot `i`, so `out<i>` becomes `auto<i>` and every wire lands where
  // it was.
  Automation: {type: 'Lanes', data: toLanes, outputs: AUTO_PORTS()},
}


// `out0` -> `auto0`, for as many lanes as an Automation could have.  A wire
// names a port, so the whole family has to be here whether or not a given
// project used it -- and it is generated rather than written out because it is
// 64 lines of nothing (see engine/strips.js for where the names come from).
function AUTO_PORTS() {
  const out = {}
  for (let i = 0; i < 64; i++) out[`out${i}`] = `auto${i}`

  return out
}


// An Automation's data as a Lanes'.  Lane `i` -> slot `i`, so the ports line up
// and no wire moves.
//
// Every lane the old component COUNTED comes across, including ones with
// nothing on them: the count is what its ports were built from, so a lane with
// no clips still had a wire's worth of meaning.  What it does not carry is the
// old keys -- `lanes` as a number, `labels`, `clips` -- which is why this
// states the whole bag rather than merging over it (see retire).
function toLanes(config) {
  const d = config?.data ?? {}
  const n = Math.max(1, Math.min(64, Math.round(d.lanes ?? 1)))

  const lanes = []
  for (let i = 0; i < n; i++)
    lanes.push({name: d.labels?.[i] ?? '',
      clips: (d.clips?.[i] ?? []).map(c => clampClip(curveInBars(c)))
        .filter(Boolean)})

  return {lanes, order: lanes.map((_, i) => i),
    snap: d.snap ?? true, laneH: d.laneH ?? 60}
}


// How many channels an old mixer declared: `audio0`, `audio1`, ... in whatever
// order the file lists them
const audioCount = config =>
  Math.max(1, Object.keys(config?.inputs ?? {})
    .filter(name => /^audio\d+$/.test(name)).length)


// Pitch Shift was the OLA head alone before the four became one, and a new
// one defaults to `psola` -- so an instance that predates the merge has to be
// told what it was doing.  What marks one is having no `mode` port at all,
// not an unset value: a project stores the port map it was saved with, and a
// NEW component arrives with `mode` in it already.  Recognizing the old shape
// rather than the type is what keeps this idempotent -- run over a file that
// has been saved since, it has nothing to say.
// A modulation depth is a fraction of a port's TRAVEL, and the travel changed.
// A log-scaled port is linear in dB, so the old knob spanned 0..34dB and the
// new one spans -24..+34: the same sweep in dB is this fraction of the new one.
const MOD_DB = 34 / 58
// The biquad Filter's `drive` was the same kind of control over a different
// travel: 0.1..50 as a linear gain is -20..+34dB, so its sweep is this much of
// `trim`'s.
const FILT_DB = 54 / 58


// A port that MOVED on a class that is still here.  A rename needs the same two
// halves a retired class does -- the config's own entry, and every wire that
// named it -- but the component keeps its type, so RETIRED cannot carry it.
//
// `value` converts what was stored, since a rename is usually a change of units
// too.  Filter SVF and the EQ both had a `drive` that was a linear 1..50 gain
// into a post-filter tanh; the tanh is gone (a filter here is linear, and
// saturation is Shaper's job) and `trim` is that gain in dB.
//
// A stored 1 -- the old default, and what all but a handful of projects hold --
// converts to 0dB, the new default, so most files come through unchanged.
//
// `Filter` is here as well as in RETIRED, and needs both: the class changing is
// what RETIRED does, and the port moving with it is what this does.  They run in
// that order over one config and touch different things, so neither undoes the
// other -- this one converts the value and the depth, and `retire` then carries
// what it left onto the new class (see upgradeGraph).
// The Stereo Widener's `comb` was a delayed copy of the LEFT channel added to
// one side and subtracted from the other -- so its whole contribution was
// anti-phase, it cancelled on a mono sum, and raising it walked the image to
// the right.  `decorr` is the same knob's job done properly: an all-pass
// cascade on the side, flat in magnitude and balanced (see
// algo/Decorrelate.js).  Same 0..1 range, so a stored depth carries over as it
// stands; what it SOUNDS like changes, there being no honest conversion from a
// comb to a phase scatter.
//
// The Bit Crusher's `rate` was how many samples a value was held, so turning
// it up LOWERED the rate.  `freq` is the rate itself, in Hz, converted at
// 48kHz.  The knob runs the other way, so a depth changes sign as well as
// being scaled from one travel's octaves to the other's.
const CRUSH_MOD = -Math.log2(1025 / 2) / Math.log2(48001 / 21)

const RENAMED = {
  FilterSVF:     {drive: {to: 'trim', value: linDb, mod: MOD_DB}},
  EQ:            {drive: {to: 'trim', value: linDb, mod: MOD_DB}},
  Filter:        {drive: {to: 'trim', value: linDb, mod: FILT_DB}},
  StereoWidener: {comb: {to: 'decorr', value: v => v}},
  BitCrusher:    {rate: {to: 'freq', value: crushFreq, mod: CRUSH_MOD}},
}


// A linear gain as dB, over the range `trim` holds.  Guarded at the bottom
// because a stored 0 is -Infinity and a missing one is the old default.
function linDb(v) {
  const db = 20 * Math.log10(Math.max(1e-6, +v || 1))
  return Math.max(-24, Math.min(34, Math.round(db * 100) / 100))
}


// A hold in samples as the rate it resampled at, over the range `freq` holds
function crushFreq(v) {
  return Math.max(20, Math.min(48000, 48000 / Math.max(1, +v || 1)))
}


// The ports RENAMED moves on this config, applied in place.  Everything the
// instance owned rides along on the port's own entry -- its value, its
// modulation, its MIDI mapping -- so only the value and the depth are touched.
function renamePorts(config) {
  const spec   = RENAMED[config?.type]
  const inputs = config?.inputs
  if (!spec || !inputs) return

  for (const [from, rule] of Object.entries(spec)) {
    const cfg = inputs[from]
    if (!cfg) continue

    delete inputs[from]
    if (inputs[rule.to]) continue     // both present: neither old nor new, so
                                      // the current name is the one to keep
    if (cfg.value != undefined) cfg.value = rule.value(cfg.value)
    if (cfg.mod   != undefined) cfg.mod  *= rule.mod ?? 1

    inputs[rule.to] = cfg
  }
}


// Which of this component's ports are ABOUT to move, old name -> new, for the
// wires that name them.  Read before the config is upgraded, since upgrading is
// what takes the old names away.
function portMoves(config) {
  const spec = RENAMED[config?.type]
  if (!spec) return null

  const out = {}
  for (const [from, rule] of Object.entries(spec))
    if (config.inputs?.[from]) out[from] = rule.to

  return Object.keys(out).length ? out : null
}


// Filter Moog's `type` carried the circuit and the shape in one value --
// `mgl24` for the Moog's fourth tap, `acid` for a diode ladder at the same
// tap -- before the two became `type` and `mode`.  They are orthogonal: a
// circuit is a saturator and a pole spread, a shape is which weights the
// cascade's nodes are summed with, and every combination of the two is a
// filter.  So the taps become the lowpass they always were and the three
// circuits all land on `lp24`, which is where each of them was taken.
//
// Recognized by the VALUE, which nothing current answers to: `type` holds
// `lp24` or `hp12` now, so this cannot fire a second time.
const MOOG_SPLIT = {
  mgl6:  ['lp6',  'norm'],
  mgl12: ['lp12', 'norm'],
  mgl18: ['lp18', 'norm'],
  mgl24: ['lp24', 'norm'],
  acid:  ['lp24', 'acid'],
  ems:   ['lp24', 'ems'],
  dirty: ['lp24', 'dirty'],
}


function fixMoogModes(config) {
  if (config?.type != 'FilterMoog') return

  const cfg = config.inputs?.type
  const was = MOOG_SPLIT[cfg?.value]
  if (!was) return

  cfg.value = was[0]
  config.inputs.mode = {...config.inputs.mode, value: was[1]}
}


// Where a component sits and how big it is used to be four fields folded in
// beside its ports.  They are one `layout` key now: layout is the front end's
// and the schema is the audio thread's, and mixing the two is what had the
// schema layer inventing a 3x2 box for anything that arrived without one (see
// engine/layout.js).
//
// Recognized by the old fields being there, and idempotent: they are deleted
// as they move, so a config that has been through this has nothing to move.
// A key already written wins -- a half-converted config keeps the new value.
function fixLayout(config) {
  if (!config) return

  const at = {}
  for (const key of ['x', 'y', 'width', 'height'])
    if (config[key] != undefined) {
      at[key] = config[key]
      delete config[key]
    }

  if (Object.keys(at).length) config.layout = {...at, ...config.layout}
}


// A class whose FACE grew, and the size it now needs.  An instance stores its
// own width and height -- that is what dragging one writes -- so a face given
// more controls than it used to have would otherwise be laid out into whatever
// box the project last saved, with the new row hanging outside it.
//
// The Waveshaper grew a unison stack (six controls and a second select) and the
// Stereo Widener grew its width plot.  Nothing clamps a stored size to a class's
// resize minimum on load, which is what makes this an upgrade and not a default.
//
// Piano Roll and Beat Seq grew a row above the pattern and one under it (see
// ui/FaceFrame.vue, docs/Face_Banks.md), which a face one grid row tall leaves
// no pattern between.
const GREW = {
  Waveshaper:    {width: 4, height: 2},
  StereoWidener: {width: 3, height: 2},
  PianoRoll:     {width: 2, height: 2},
  BeatSeq:       {width: 2, height: 2},
}


// Only ever UP: a stored size below the new minimum could not have been written
// by a build that had these faces, and one at or above it is either current or
// a component someone dragged larger on purpose.  Idempotent by the same test.
function fixGrownFaces(config) {
  const grew = GREW[config?.type]
  const at   = config?.layout
  if (!grew || !at) return

  if (at.width  < grew.width)  at.width  = grew.width
  if (at.height < grew.height) at.height = grew.height
}


// A sibling value set through a face element -- a scope's window, a keyboard's
// scale -- used to be recorded under `state[element].writes`, which is the key
// the hoist rebuilds from the leaf and an expansion replaces outright.  So it
// survived exactly one save: `expandRefs` pushed it onto the rebuilt leaf and
// dropped the record, and the next save had nothing left to write.
//
// It is `writes[element]` now -- the face's own key, which nothing derived
// touches (see CompoundMap.faceOwn).  Recognized by the old shape, and
// idempotent: an entry already moved leaves nothing under `state` to find.
function fixFaceWrites(config) {
  for (const [name, cfg] of Object.entries(config?.state || {})) {
    if (!cfg?.writes) continue

    ;(config.writes ??= {})[name] ??= cfg.writes
    delete cfg.writes
  }
}


// An XY pad used to be a `state` element bound to nothing, naming its two axes
// as `x`/`y` -- sibling ports of the leaf its `ref` pointed at.  It drew
// correctly and was a dead end everywhere else: neither axis was declared, so
// there was nothing to wire a modulator to and nothing behind them for a menu.
//
// It binds them now, the way every control binds its one (see elBinds): the X
// axis is the element's own `input`/`ref` and the Y is its first `more` entry,
// both pointing at the leaf's PORTS rather than at its view.
//
// Recognized by the old shape rather than a version, and idempotent: an element
// carrying `x`/`y` has not been converted, and one without them is left alone.
function fixXYPad(config) {
  for (const el of config?.ui || []) {
    if (el.ui != 'xypad' || el.x == undefined || el.y == undefined) continue

    // The ref read out by hand rather than with elRef: Compound.js reaches the
    // component registry, and this file is imported where that cannot be
    const ref  = Array.isArray(el.ref) ? el.ref[0] : el.ref
    const leaf = ref?.id
    const [x, y] = [el.x, el.y]

    delete el.x
    delete el.y
    delete el.state

    el.input = x
    el.more  = [{input: y}]

    // A class face binds by name alone; a compound's element also says which
    // inner endpoint it stands for, and both axes are ports of the same leaf
    if (leaf) {
      el.ref = {id: leaf, port: x}
      el.more[0].ref = {id: leaf, port: y}
    }

    // Declared, which is what makes them wireable.  The type is what the hoist
    // publishes over anyway, so it only has to be there.
    if (config.inputs)
      for (const name of [x, y]) config.inputs[name] ??= {type: 'signal'}
  }
}


// A Lanes lane was a `curve` element flagged `song`, which the curve face drew
// as a lane of clips.  It has a face of its own now, a `lanes` element (see
// ui/lanes/LanesFace.vue).  The class face is built in code; this is for a
// compound's stored face that shows one.
function fixLaneFaces(config) {
  for (const el of config?.ui || [])
    if (el.ui == 'curve' && el.song) {
      el.ui = 'lanes'
      delete el.song
    }
}


// The Stereo Widener's `freq` set the comb's delay and now sets the corner of
// the highpass on its side, which is a different job over a different range:
// 200..8000 became 20..2000.  Anything above the new maximum could only have
// been written by the old range, which is what makes this recognizable -- and
// idempotent, since a clamped value is in range for good.  A stored 200..2000
// is left where it is: it is legal in both ranges, and there is no telling a
// converted one from a chosen one.
function fixWidenerFreq(config) {
  if (config?.type != 'StereoWidener') return

  const cfg = config.inputs?.freq
  if (cfg && 2000 < cfg.value) cfg.value = 2000
}


// A MIDI In's channel was a port and is a setting in data, reached in the
// inspector as a Piano Roll's is.  A wire into it fails to connect.
function fixMIDIInChannel(config) {
  const inputs = config?.type == 'MIDIIn' && config.inputs
  if (!inputs?.channel) return

  const data = config.data ??= {}
  data.channel ??= Math.round(inputs.channel.value ?? 0)
  delete inputs.channel
}


// The EQ's mid/side was one enum for the whole component -- `proc`, at
// `stereo`, `mid` or `side` -- and is now a `basis` switch with a domain per
// band.  A whole-EQ setting is every band assigned the same way, so that is
// what it converts to; `stereo` is the new default and needs nothing.
//
// Recognized by `proc` being there at all, which only the old shape has.
function fixEQProc(config) {
  const inputs = config?.type == 'EQ' && config.inputs
  const proc   = inputs?.proc?.value
  if (!inputs?.proc) return

  delete inputs.proc

  if (proc == 'mid' || proc == 'side') {
    inputs.basis = {...inputs.basis, value: 'ms'}

    for (let i = 0; i < 8; i++)
      inputs[`dom${i}`] =
        {...inputs[`dom${i}`], value: proc == 'mid' ? 'a' : 'b'}
  }
}


// A component that held one file holds BANKS of them now, each that same bag,
// and `bank` the one on show (see audio/Wavetable.js, docs/Face_Banks.md).
// What it held becomes the bank on show -- over the one there, where a linked
// instance's own has just been merged onto its library entry's banks (see
// Libraries.pushData).
//
// By class: the keys of the old bag, and the ones only it has -- which is how
// the old shape is recognized on the component's own data.  A Wavetable's is
// `src`, or a base64 `table` or a frame document's `frames` held inline, with
// `name` and `frameSize` beside it; a sample's is a sample document (see
// ui/kinds/sample/sampleBag.sampleFields); a Harmonic Distortion's is a frame
// document held inline, with the frame being edited and the editor's settings.
const SAMPLE_BAG = ['src', 'name', 'regions', 'play', 'slip', 'seq', 'edits',
  'params']

const BANK_BAGS = {
  Wavetable:         [['src', 'name', 'frameSize', 'table', 'frames'],
    ['src', 'table', 'frames']],
  Sampler:           [SAMPLE_BAG, ['src']],
  ConvolutionReverb: [SAMPLE_BAG, ['src']],
  Distortion:        [['name', 'frames', 'frame', 'eq', 'basis'], ['frames']],
}

export function fixBanks(config) {
  const [keys, marks] = BANK_BAGS[config?.type] ?? []
  const d = keys && config.data
  if (!d || !marks.some(k => k in d)) return

  const bank = keys.includes('src') ? {src: null} : {}
  for (const k of keys) {
    if (d[k] != null) bank[k] = d[k]
    delete d[k]
  }

  d.bank  ??= 0
  d.banks ??= []
  d.banks[d.bank] = bank
}


function fixPitchShift(config) {
  if (config?.type != 'PitchShift') return

  const inputs = config.inputs ??= {}
  if (!('mode' in inputs)) inputs.mode = {value: 'ola'}
}


// The Sampler's grain knobs were fractions of nothing in particular and now
// carry units: `density` is a count of grains 1..8 where it was 0..1 of the
// eight, and `pitchjit` is semitones where it was a playback rate an octave
// either way at 1.  Both old ranges sit inside the new ones, so recognizing the
// old shape means recognizing a value that could only have been written by the
// old scale -- which is why this is idempotent only where it needs to be: a
// `density` of 1 means one grain now and meant all eight before, and there is
// no way to tell those apart.  One grain is taken, since that is what the file
// says and a patch that reads wrong is better than one that quietly reallocates
// eight times the work.
function fixSamplerGrains(config) {
  if (config?.type != 'Sampler') return

  const inputs = config.inputs
  const at     = port => inputs?.[port]?.value

  // A fraction: everything below 1 was the old scale, and only the old scale
  // could write it.  `mod` travels with the value, being the same units.
  if (0 < at('density') && at('density') < 1) {
    inputs.density.value = Math.max(1, Math.round(inputs.density.value * 8))
    if (inputs.density.mod) inputs.density.mod *= 8
  }

  if (0 < at('pitchjit') && at('pitchjit') <= 1) {
    inputs.pitchjit.value *= 12
    if (inputs.pitchjit.mod) inputs.pitchjit.mod *= 12
  }
}


// What a retired component's instance keeps: where it sat, what it was called,
// and everything each port held under the name the replacement uses.  The rest
// -- its face, its ports, its size -- comes from the library entry, the way it
// does for any other linked instance (see Libraries.refConfig, INSTANCE_KEYS),
// or from the class named by `type`, which builds its own ports on load.
// `shared` travels with them: pinning a component mono is the instance's own,
// the same way `disabled` is.
//
// A port carries its DEPTH as well as its value, on the same grounds a rename
// does (see renamePorts): `mod` and `modMode` are the port's own, so a retired
// class that keeps a port's units keeps what was modulating it.  Where the units
// moved, the spec that moved them scales the depth -- which is why a RENAMED
// running first is what a retirement composes with rather than something it
// has to redo.
function retire(config, spec) {
  const out    = spec.ref
    ? {type: 'compound', ref: spec.ref} : {type: spec.type}
  const inputs = {}

  for (const key of ['name', 'disabled', 'shared'])
    if (config[key] != undefined) out[key] = config[key]

  // Where it SAT, and not how big it was: a size describes the face it was
  // laid out for, and the replacement has a face of its own -- one that may
  // grow with a strip count the old class never had (see faces.buildFace,
  // which gives a component with no size the one its face was designed at).
  const {x, y} = layoutOf(config)
  if (x != undefined || y != undefined) out.layout = {x, y}

  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    if (spec.drop?.includes(name)) continue

    const to  = spec.inputs?.[name] ?? name
    const val = spec.choices?.[to]?.[cfg.value] ?? cfg.value

    if (val != undefined) (inputs[to] ??= {}).value = val

    // OWNED less `value`, which is remapped through `spec.choices` above
    for (const key of OWNED)
      if (key != 'value' && cfg[key] != undefined)
        (inputs[to] ??= {})[key] = cfg[key]
  }

  for (const [name, value] of Object.entries(spec.values || {}))
    (inputs[name] ??= {}).value = value

  // The REPLACEMENT's declaration under each value that came across.  A stored
  // config carries the declaration beside the value, and whatever reads one
  // without building it needs it there -- a compound's face publishes what its
  // elements stand for straight out of the leaf (see CompoundMap.hoistFace), so
  // a leaf left holding bare values hoists a knob that resolves to nothing.
  //
  // From the new class, not the old one: what comes out has to be the shape a
  // freshly built component has, and a retired class's ports are what they were
  // retired for.  A library compound has no class to ask and needs none -- its
  // face is its store, and expandRefs puts that back (see Libraries.refConfig).
  const klass = spec.ref ? null : ComponentRegistry[spec.type]

  for (const [name, cfg] of Object.entries(inputs))
    inputs[name] = {...portSpec(klass, 'inputs', name), ...cfg}

  if (Object.keys(inputs).length) out.inputs = inputs

  // What the replacement holds, which the hook states WHOLE.  It used to be
  // merged over the old data here, which is right where a replacement is the
  // same component with one more field -- a strip count, so the port set can be
  // built before anything reads it (see strips.buildConfig) -- and wrong where
  // it is not: Automation stored its lanes under keys Lanes does not have, and
  // a merge left them in the file for ever.  A hook that wants the old data
  // spreads it, which is what the two mixers above do.
  if (spec.data) out.data = spec.data(config)

  return out
}


// A Curve and a Map used to store their shape TWICE: `data.points`, which the
// DSP and the face read, and `data.frames`, the document the panel laid down
// beside it the first time one was opened.  Only the panel wrote both, so a drag
// on the face moved the polyline alone and the two drifted -- and an undo put
// back whichever of them the edit had touched (Joseph, 2026-09-05).
//
// The document is the user's input and the polyline is a render of it, so the
// polyline is not stored at all now (see engine/frameDoc.docPoints).  Here that
// means: keep whichever shape is the LATER one, as `frames`, and drop `points`.
//
// The polyline wins where the two disagree.  A panel edit always wrote both, so
// it cannot be what left them apart; only a drag on the face or a curve dropped
// on it can, and that write is necessarily the newer of the two.  Where they
// agree the document is kept whole, so a curve authored as an expression or as
// bars stays authored that way rather than becoming a fit of itself.
function fixCurveDoc(config) {
  const d = config?.data
  if (!d || (config.type != 'Curve' && config.type != 'Map')) return
  if (d.points == undefined) return

  const points = pointsOf(d.points)
  delete d.points
  if (!points) return

  const same = d.frames?.length &&
    JSON.stringify(docPoints(d)) == JSON.stringify(points)

  if (!same) d.frames = [{kind: 'spline', points}]
}


// An Automation lane was ONE curve with a length of its own -- {points, bars}
// under `curves` -- and is a list of CLIPS now, each placed on the lane and as
// long as it was made (see docs/Automation_Clips.md).
//
// The old lane started at the song's zero and ran for its own `bars`, so it
// becomes exactly one clip at 0 of that length.  Same shape, same place, same
// sound: what the old lane held past its end is what the gap after the clip
// holds now, by the same rule and to the same value.
//
// A lane that was never drawn on becomes an empty list rather than a flat clip.
// It put out nothing before and puts out nothing now, and a clip nobody made is
// a clip in the way of making one.
//
// `bars` is already filled in by the time this runs where a song could say (see
// transport.fixLaneBars); LANE_BARS is for a lane reached without one at all --
// a library entry's internals, or a config off the undo stack.
function fixLaneClips(config) {
  const d = config?.data
  if (config?.type != 'Automation') return

  if (d?.curves) {
    const lanes = d.curves
    delete d.curves

    if (!d.clips) d.clips = lanes.map(lane => {       // already converted?
      if (!lane?.points?.length) return []
      const bars = 0 < lane.bars ? lane.bars : LANE_BARS

      return [{at: 0, len: bars, bars, points: lane.points}]
    })
  }

  // ...and every clip held to what a clip may hold, however it got here.  This
  // is the repair as well as the rule: a file written while a trim could walk
  // `off` outside its own curve has clips in it that no gesture can straighten,
  // and they come back viable rather than needing to be found and fixed by hand
  // (see clips.clampClip).
  if (Array.isArray(d?.clips))
    d.clips = d.clips.map(list => Array.isArray(list)
      ? list.map(c => clampClip(curveInBars(c))).filter(Boolean) : [])
}


// A curve clip's points were 0..1 of a `bars` it carried, and what it played
// was a region of that, `off` and `span`.  The points are in bars now and the
// loop is the clip's own, `play` (see CurveKind), so `play` is what marks the
// new shape.  Before any `clampClip`, which reads the loop.
//
// Exactly what it played: a last point short of the end held to it; a region
// of the whole curve no loop of its own, its `off` the phase it was; a region
// inside the curve a loop starting where it did; and one that WRAPPED -- off
// the end of the curve and round to its start -- given the curve again to
// read on into, so nothing is cut and a bend comes over whole (Joseph,
// 2026-10-04).
export function curveInBars(c) {
  if (!c || kindOf(c) !== CURVE || c.play) return c

  const {bars: b, span, ...out} = c
  const pts = c.points ?? []

  // ...and the shape it had for an afternoon, already in bars, its length
  // the furthest point or the region's end
  if (!('bars' in c)) {
    if (!(0 < span)) return {...out, play: {from: 0,
      bars: pts[pts.length - 1]?.t || c.len || 1}}

    delete out.off
    return {...out, play: {from: c.off || 0, bars: span}}
  }

  const bars = 0 < b ? b : 0 < c.len ? c.len : 1
  const laid  = scaleTimes(pts, bars)
  const last = laid[laid.length - 1]
  if (last && last.t < bars - 1e-9) laid.push({t: bars, v: last.v})

  const off = ((c.off || 0) % bars + bars) % bars
  out.points = laid
  delete out.off

  if (!(0 < span) || bars - 1e-9 <= span)
    return {...out, ...(off ? {off} : {}), play: {from: 0, bars}}

  if (off + span <= bars + 1e-9) return {...out, play: {from: off, bars: span}}

  const again = laid.map(p => ({...p, t: p.t + bars}))
  return {...out, points: [...laid, ...again], play: {from: off, bars: span}}
}


// ...over every curve clip of a Lanes
function fixCurveClips(config) {
  if (config?.type != 'Lanes') return

  for (const lane of config.data?.lanes ?? [])
    if (Array.isArray(lane?.clips)) lane.clips = lane.clips.map(curveInBars)
}


// A Piano Roll's pattern was {len, notes}, `len` in beats, looping over a span
// its `start` and `end` inputs set as fractions of it.  A pattern is a note
// clip's content now and plays its own loop (see NoteKind), so `len`
// becomes that loop, from the top, and the two inputs go.  No saved project
// wired them or moved them off 0 and 1.
//
// `beats` is the song's bar, which only a project can say: a roll reached
// without one -- a library entry, the undo stack -- is taken as 4/4 (see
// upgradeProject, which gets there first with the real one).
function fixRollLoops(config, beats = 4) {
  if (config?.type != 'PianoRoll') return

  delete config.inputs?.start
  delete config.inputs?.end

  for (const p of config.data?.patterns ?? [])
    if (p && !p.play) {
      p.play = {from: 0, bars: (0 < p.len ? p.len : 16) / beats}
      delete p.len
    }
}


// A seq clip's step size was its clip's: `steps` spread over the content's
// `bars`, the play region repeating whatever part of that `off` and `span`
// marked out.  A sequence carries its own step size now and repeats all of it
// (see SeqKind), so it gets the division nearest the step it had,
// and loses the region.
function fixSeqClips(config, beats = 4) {
  if (config?.type != 'Lanes') return

  for (const lane of config.data?.lanes ?? [])
    for (const c of lane?.clips ?? []) {
      if (c?.kind != 'seq' || !c.seq || c.seq.div) continue

      const bars = 0 < c.bars ? c.bars : c.len
      c.seq.div  = nearestDiv(bars * beats / Math.max(1, c.seq.steps | 0))
      delete c.off
      delete c.span
      delete c.bars
    }
}


// A Beat Seq was a stack of lanes, `{lanes, labels, div, bank, banks}` with a
// bank holding one sequence per lane, `{seqs}`, and before that one lane,
// `{patterns, pattern, div}`.  Either way the step size was the component's.
// It is one lane now, its patterns each carrying their own step size (see
// docs/BeatSeq_Clips.md), and what marks the old shape is the step size on the
// component -- or a pattern of steps without one, or the banks.  A pattern of
// events has none and is the newest shape of all (see fixSeqEvents).
const oldSeq = d => !!d && (Array.isArray(d.banks) || d.div != undefined ||
  !!d.patterns?.some(p => isSteps(p) && !p.div))


// ...as {banks, bank, lanes, div}, whichever of the two it was.  No step size
// at all is what a Beat Seq played without one: a 16th.
function seqStack(d) {
  const stack = Array.isArray(d.banks)
  const banks = stack ? d.banks : (d.patterns ?? []).map(p => ({seqs: [p]}))
  const bank  = Math.round((stack ? d.bank : d.pattern) || 0)

  return {
    banks: banks.length ? banks : [{seqs: []}],
    bank:  Math.max(0, Math.min(banks.length - 1, bank)),
    lanes: stack ? Math.max(1, Math.round(d.lanes ?? 1)) : 1,
    div:   beatsFor(d.div) ? d.div : '1/16',
  }
}


// One old lane's sequence with the component's step size in it, where it has
// none of its own.  A lane never written to had no bag, and played a blank
// pattern.
const seqIn = (s, div) => s ? {steps: s.steps ?? 16, div: s.div ?? div,
  vels: s.vels ?? [], lens: s.lens ?? []} : {...BLANK_STEPS(), div}


// What a saved Beat Seq's WIRES become, read before its data is upgraded.  One
// lane's `note0` is its `note` -- as are the gate and velocity outputs it had
// before lanes -- and `rate` went with the knob.  One that becomes a Lanes
// keeps `note#`, which is the same name on a lane of the same slot, and loses
// every input: a Lanes has none.
function seqMoves(config) {
  const d = config?.type == 'BeatSeq' && config.data
  if (!oldSeq(d)) return null

  return seqStack(d).lanes < 2
    ? {outputs: {note0: 'note', gate: 'note', vel: 'note'}, drop: ['rate']}
    : {drop: ['gate', 'phase', 'play', 'rate']}
}


// A saved Beat Seq in the one-lane shape, or -- where it had more lanes than
// one -- the Lanes it becomes, in place.
//
// One lane keeps its banks: each bank's first sequence is a pattern, and the
// bank on show is the pattern on show.  Its label goes, having no lane to name.
//
// More than one is a Lanes with a lane per lane, each named by its label and
// holding ONE seq clip that spans the song -- a Beat Seq looped for ever, so
// that is how it played.  Only the bank on show comes across.  Each lane is
// one voice wide, as a Beat Seq was, because a lane of sequences is (see
// Lanes.laneVoices).
const OPEN_BARS = 1024

function fixBeatSeq(config, song) {
  const d = config?.type == 'BeatSeq' && config.data
  if (!oldSeq(d)) return config

  const {banks, bank, lanes, div} = seqStack(d)

  if (lanes < 2) {
    const keep = {...d}
    for (const key of ['lanes', 'labels', 'div', 'bank', 'banks', 'patterns',
      'pattern', 'laneH', 'numer', 'denom', 'mod'])
      delete keep[key]

    config.data = {...keep, pattern: bank,
      patterns: banks.map(b => seqIn(b?.seqs?.[0], div))}
    delete config.inputs?.rate      // its wires went with it (see seqMoves)

    return config
  }

  // A song with no end -- or none to go by, a library entry -- gets a clip far
  // longer than any song: the Beat Seq it replaces never stopped
  const len = song?.open || !(0 < song?.bars) ? OPEN_BARS : Math.ceil(song.bars)
  const out = retire(config, {type: 'Lanes', data: () => ({
    lanes: Array.from({length: lanes}, (_, i) => ({
      name:  d.labels?.[i] ?? '',
      clips: [{kind: 'seq', at: 0, len,
        seq: seqIn(banks[bank].seqs?.[i], div)}],
    })),
    order: Array.from({length: lanes}, (_, i) => i),
    snap: true, laneH: 60,
  })})

  delete out.inputs      // a Lanes has none, and a Beat Seq's are not its

  return out
}


// A sequence was a row of steps, {steps, div, vels, lens}: a Beat Seq's
// patterns, and a seq clip's `seq`.  It is events now, a one-row piano roll's
// pattern on the clip itself, as a note clip's is (see engine/kinds/SeqKind.js):
// each step with a velocity an event as long as its length, the loop the steps
// at their size (see engine/seqSteps.js).  What stays is what is HEARD.
//
// The step size becomes the editor's snap -- the pattern on show's, or the
// first clip's -- and a clip's view mode and the step editor's sweep go, there
// being one view and no sweep.  `beats` is the song's bar, which says how many
// bars the steps loop over.
function fixSeqEvents(config, beats = 4) {
  const d = config?.data
  if (!d) return

  const snap = p => ((d.prefs ??= {}).seq ??= {}).snap ??= stepBeats(p)

  if (config.type == 'BeatSeq' && Array.isArray(d.patterns)) {
    const on = d.patterns[d.pattern ?? 0] ?? d.patterns[0]
    if (isSteps(on)) snap(on)

    d.patterns = d.patterns.map(p => isSteps(p) ? stepsToEvents(p, beats) : p)
  }

  if (config.type == 'Lanes')
    for (const lane of d.lanes ?? [])
      for (const c of lane?.clips ?? []) {
        if (c?.kind != 'seq') continue

        if (isSteps(c.seq)) {
          snap(c.seq)
          Object.assign(c, stepsToEvents(c.seq, beats))
        }

        delete c.seq
        delete c.mode
      }

  if (d.prefs?.seq) delete d.prefs.seq.sweep
}


// A compound's face element on a Beat Seq the upgrade reshapes is REPORTED, not
// rewritten: none is known, and what it should become depends on what it
// showed.  Read before the compound's own graph is upgraded, as the old shape
// is what says which leaves those are.
function reportSeqFaces(config) {
  const leaves = config?.data?.graph?.components ?? {}
  const ids    = new Set(Object.keys(leaves).filter(id => seqMoves(leaves[id])))
  if (!ids.size) return

  for (const el of config.ui ?? [])
    for (const ref of [el.ref ?? []].flat())
      if (ids.has(ref?.id))
        console.warn(`Upgrade: ${config.name || 'a compound'} shows Beat Seq ` +
          `${ref.id} on its face (${el.ui ?? 'port'}), and a Beat Seq is one ` +
          'lane now: check it')
}


// `order` and `lanes` back in step, on the way in.
//
// They are two halves of one fact -- `order` is row -> slot and `lanes` is what
// each slot holds -- and everything that writes them writes both (see
// Lanes.stripData).  A file that has them apart is a file where the count and
// the KEYS disagree: the count reads `order.length` and the keys are the slots
// that really exist, so one extra entry draws one more row than there are
// ports and its port element asks for a port that was never built (Joseph,
// 2026-09-21: `audio8` on a component with eight lanes).
//
// The face defends itself too (see faces.expandStrips), but a project carrying
// the disagreement would go on carrying it.  Idempotent, like every other
// repair here.
function fixLaneOrder(config) {
  const d = config?.data
  if (config?.type != 'Lanes' || !Array.isArray(d?.lanes)) return

  const order = (Array.isArray(d.order) ? d.order : [])
    .filter(s => Number.isInteger(s) && d.lanes[s])

  // ...and a lane nothing names is drawn at the end rather than lost: it holds
  // its slot's ports, so dropping it would take wires with it
  const seen = new Set(order)
  d.lanes.forEach((lane, s) => {if (lane && !seen.has(s)) order.push(s)})

  d.order = order.length ? order : d.lanes.map((_, i) => i).filter(i => d.lanes[i])

  // ...and its groups: a lane in a group that is not there is in none, a group
  // with no lanes goes, and each one's members are drawn together
  const used = new Set
  for (const lane of d.lanes) {
    if (lane?.group == undefined) continue
    if (d.groups?.[lane.group]) used.add(String(lane.group))
    else delete lane.group
  }

  for (const g of Object.keys(d.groups ?? {})) if (!used.has(g)) delete d.groups[g]
  if (d.groups && !Object.keys(d.groups).length) delete d.groups

  d.order = groupOrder(d.order, d.lanes)
}


// Editor settings live under the kind they are for, on whichever component
// hosts the editor: `data.prefs.<kind>` (see ui/editor/prefs.js).  They were
// loose in `data`, where a Lanes' own `snap` was also its clip editors' -- the
// roll read the stack's `true` as a snap of one beat.  Moved where they are
// set, and never over one already there.
const PREFS = {
  PianoRoll: {note: ['scale', 'root', 'scaleLock', 'channel', 'snap', 'lane',
    'fold']},
  BeatSeq:   {seq: ['sweep']},
  Curve:     {curve: ['logTime', 'snap', 'gridDiv']},
  Map:       {curve: ['logTime', 'snap', 'gridDiv']},
  // ...and the curve clip editor's, less the `snap` it shared with the stack
  Lanes:     {curve: [['curveGrid', 'gridDiv'], 'logTime']},
}

function fixEditorPrefs(config) {
  const d    = config?.data
  const want = PREFS[config?.type]
  if (!d || !want) return

  for (const [kind, keys] of Object.entries(want))
    for (const k of keys) {
      const [from, key] = Array.isArray(k) ? k : [k, k]
      if (!(from in d)) continue

      const to = (d.prefs ??= {})[kind] ??= {}
      to[key] ??= d[from]
      delete d[from]
    }
}


// One component, wherever it was found -- a graph, or a command on the undo
// stack.  Gives back what belongs in its place, which is the config itself
// where there is nothing to do.
export function upgradeConfig(config, song) {
  // A reference by path to the user's own, which a move breaks, as its id
  // (see docs/Storage.md).  Short-lived: Joseph's files are the only ones.
  fixRefs(config)
  fixLayout(config)
  reportSeqFaces(config)
  upgradeGraph(config?.data?.graph, song)
  dropHistory(config)
  fixPitchShift(config)
  fixSamplerGrains(config)
  fixWidenerFreq(config)
  fixMIDIInChannel(config)
  fixEQProc(config)
  fixBanks(config)
  fixGrownFaces(config)
  fixFaceWrites(config)
  fixXYPad(config)
  fixLaneFaces(config)
  fixCurveDoc(config)
  fixLaneClips(config)
  fixLaneOrder(config)
  fixRollLoops(config, song?.beats)
  fixSeqClips(config, song?.beats)
  fixCurveClips(config)
  fixEditorPrefs(config)
  fixMoogModes(config)
  renamePorts(config)

  const spec = RETIRED[config?.type]
  const out  = spec ? retire(config, spec) : fixBeatSeq(config, song)

  // After the Beat Seq's own: one of several lanes has just become a Lanes of
  // seq clips, still in steps
  fixSeqEvents(out, song?.beats)

  // ...and every clip of a Lanes named, which none was before 2026-10-01 (see
  // clips.withIds).  Last, so a clip the upgrades above made is named too.
  if (out?.type == 'Lanes' && out.data) idClips(out.data)
  return out
}


// The session's undo, as it comes back after an update: what a step would put
// back is a config like any other, and one saved before a class was retired
// would add a component that no longer exists (see engine/History.js)
export function upgradeSteps(undo) {
  for (const e of undo?.entries ?? [])
    for (const cmd of [...e.undo, ...e.redo ?? []])
      if (cmd[0] == 'add-comp' && cmd[1]?.config)
        cmd[1].config = upgradeConfig(cmd[1].config)
      else if (cmd[0] == 'load') upgradeGraph(cmd[1])

  return undo
}


// Undo stacks, where a file was saved with them: the project's, a compound's
// for its sub-editor, a panel editor's session.  Undo is the session's now and
// no file carries it (see docs/Undo_and_Versions.md), so what an old one holds
// is dropped rather than upgraded -- it was most of the file.
function dropHistory(config) {
  if (config?.data) delete config.data.history
}


// Every retired component in `graph`, and in the graphs nested inside it,
// replaced by what took its place -- with the wires that name a moved port
// renamed to follow.  A wire naming a port that went nowhere is left alone and
// simply fails to connect (see ComponentGraph.addConnection).
//
// A Beat Seq in an old shape moves its ports the same way, retired or not, and
// may DROP a wire outright (see seqMoves).
export function upgradeGraph(graph, song) {
  if (!graph) return

  const retired = new Map
  const moved   = new Map

  for (const [id, config] of Object.entries(graph.components || {})) {
    const ports = portMoves(config)
    if (ports) moved.set(id, ports)

    // Before the upgrade, which is what takes the old shape away
    const seq = seqMoves(config)
    if (seq) retired.set(id, seq)

    const next = upgradeConfig(config, song)
    if (next == config) continue

    graph.components[id] = next
    retired.set(id, seq ?? RETIRED[config.type])
  }

  if (!retired.size && !moved.size) return

  // Two wires renamed onto one port are one: the second would replace the
  // first anyway, so it is dropped rather than kept (see engine/note.js)
  const seen = new Set()

  graph.connections = (graph.connections || []).filter(con => {
    const src = retired.get(con.srcID)
    const dst = retired.get(con.dstID)

    if (dst?.drop?.includes(con.dstPort)) return false
    if (src) con.srcPort = src.outputs?.[con.srcPort] ?? con.srcPort
    if (dst) con.dstPort = dst.inputs?.[con.dstPort] ?? con.dstPort

    // ...and a port renamed on a class that stayed (see RENAMED).  Inputs
    // only, which is all that has moved.
    const to = moved.get(con.dstID)
    if (to) con.dstPort = to[con.dstPort] ?? con.dstPort

    const key = `${con.srcID}.${con.srcPort}>${con.dstID}.${con.dstPort}`
    if (seen.has(key)) return false
    seen.add(key)

    return true
  })
}


// A loaded project, in the order the upgrades have to run: the ones that need
// the project itself before the graph is walked.  `bars` is the song length
// the project was saved with, which only the caller knows.
export function upgradeProject(project, bars) {
  // An Automation lane drawn before lanes had a length of their own spanned
  // the song, so the song it was saved with is the length its points cover
  // (see transport.js, fixLaneBars)
  fixLaneBars(project.components, bars)

  // `open`: no end at all, which a length in bars cannot say
  upgradeGraph(project, {bars, beats: barBeats(project.timeSig ?? '4/4'),
    open: !project.length})
  delete project.history
}
