import registry, {parse, baseName, stemName} from './MediaRegistry.js'
import MIDIFile    from '../algo/MIDIFile.js'
import {SeqKind}  from './kinds/SeqKind.js'
import {eqPorts, eqDefaults, eqMerge} from './eqFile.js'
import {banksOf}  from './pm6File.js'
import {nesBanks} from './nesFile.js'
import {dmcPreset} from '../algo/dpcm.js'
import {carry} from './carry.js'

// Turning a library item into something a component can hold.  Both ends of a
// drop need this: dropping on empty grid builds a whole component around it,
// dropping on an element replaces just that element's data.
//
// A wavetable travels as its uri -- the samples are fetched by MediaResolve and
// never enter the undo history.  A curve and a MIDI pattern are small, so they
// are read in and stored inline, which is how those components already work.

// What a kind lands on when dropped on empty grid
export const DROP_COMP = {
  wavetable: 'Wavetable',
  sample:    'Sampler',
  recording: 'Sampler',
  curve:     'Curve',
  seq:       'BeatSeq',
  midi:      'PianoRoll',
  eq:        'EQ',
  pm6:       'PM6',
  nes:       'NESInstrument',
  dmc:       'NESInstrument',
}

// Kinds a drop does something with.  A project is not a component but replaces
// what is loaded.  An item no target accepts is not draggable at all -- one
// that can be picked up and never put down is worse than one that cannot be
// picked up.
//
// Libraries are absent on purpose: every library file is loaded at startup, so
// there is never one sitting in the tree waiting to be dropped.
export const DROPPABLE = new Set([...Object.keys(DROP_COMP), 'project'])


// Port VALUES a kind lands as, applied to a config that has just been built.
// The one kind whose settings are ports rather than `config.data` (see
// eqFile.js), so `mediaData` -- which answers with data -- has nothing to say
// about it.
//
// Over the config's own defaults, exactly as a drop on the component itself
// lands (see ui/eqApply.js), so a file and a preset behave the same wherever
// they are dropped.
export async function mediaValues(uri, config) {
  if (parse(uri).kind != 'eq') return

  const file = await registry.json(uri)

  for (const [port, value] of eqPorts(eqMerge(eqDefaults(config), file), config))
    if (config.inputs[port]) config.inputs[port].value = value
}


// Notes are in beats; a pattern is a whole number of bars
export function patternLen(notes, beats = 4) {
  let end = 0
  for (const n of notes) end = Math.max(end, n.t + n.dur)

  return Math.max(beats, Math.ceil(end / beats) * beats)
}


// A pattern of loaded notes: looping over all of them, from the top
export const notePattern = (notes, beats = 4) =>
  ({notes, play: {from: 0, bars: patternLen(notes, beats) / beats}})


// Every track flattened into one pattern, as a drop has nowhere to ask
export async function midiPattern(uri, beats = 4) {
  return notePattern(MIDIFile.parse(await registry.bytes(uri))
    .tracks.flatMap(t => t.notes), beats)
}


// config.data for a component built around this item, or null if the kind has
// no component to hold it
export async function mediaData(uri) {
  const {kind, path} = parse(uri)

  switch (kind) {
  // Either wavetable format, and by its URI rather than inline: the samples are
  // fetched by MediaResolve, which is also what renders a frame document into
  // them, so nothing here has to know which of the two it got.
  case 'wavetable':
    return {banks: [{src: await carry(uri), name: stemName(path)}], bank: 0}

  case 'sample': case 'recording':
    return {src: await carry(uri), name: baseName(path)}

  // A bank per preset in the file, each by its uri, like a sample: the presets
  // themselves are read by MediaResolve
  case 'pm6':
    return {banks: await banksOf(uri), bank: 0}

  case 'nes':
    return {banks: await nesBanks(uri), bank: 0}

  case 'dmc':
    return {banks: [dmcPreset(stemName(path), await registry.bytes(uri))],
      bank: 0}

  case 'curve':
    return {points: (await registry.json(uri)).points ?? []}

  // A file is a list of sequences: dropped on the grid they are a Beat Seq's
  // patterns, the first on show
  case 'seq': {
    const seqs = SeqKind.patternsOf(await registry.json(uri))
    return {patterns: seqs.length ? seqs : [SeqKind.blank()], pattern: 0}
  }

  case 'midi':
    return {patterns: [await midiPattern(uri)], pattern: 0}

  }

  return null
}
