// What a selection of notes can be transformed BY, as the toolbar that drives
// it and the keys that reach it.  One list, so a command is stated once: the
// glyph, the two words beside it, the key that runs it, and the method on the
// editor that applies it (see components/PianoRollEditor.vue).
//
// Every one of them acts on THE SELECTION, ELSE THE WHOLE PATTERN, which is
// Live's rule and worth copying: none of these needs a target chosen first,
// and there is no per-command scope UI to explain.
//
// `label` is the glyph, `name` the words: a menu of sentences is a menu nobody
// reads, and a menu of glyphs alone is a puzzle (see ui/barTools.js).
const TOOLS = [
  {label: 'Q', name: 'Quantize',  key: 'q', fn: 'quantize',
    hint: 'note starts onto the snap grid'},
  // Ctrl-T and not the obvious Ctrl-L, which sets the loop from a time
  // selection -- a tie is near enough to what legato does to carry the key
  {label: '⇥', name: 'Legato',    key: 't', fn: 'legato',
    hint: 'each note runs to the next'},
  // Not `⧉`, which the bank cluster already uses for duplicating a BANK
  {label: '»', name: 'Duplicate', key: 'd', fn: 'duplicate',
    hint: 'again, after itself'},
  {label: '⋈', name: 'Join',      key: 'j', fn: 'join',
    hint: 'notes of one pitch into one'},
  {label: '✂', name: 'Chop',      key: 'e', fn: 'chop',
    hint: 'split at every grid line'},
  {sep: true},
  {label: '↕', name: 'Invert',   fn: 'invert',
    hint: 'mirror the pitches about the middle'},
  {label: '↔', name: 'Reverse',  fn: 'reverse',  hint: 'mirror the timing'},
  {label: '≈', name: 'Humanize', fn: 'humanize',
    hint: 'nudge timing and velocity a little'},
]

export default TOOLS


// The same commands by the key that runs them, for the editor's keyboard.
// Ctrl carries them, so this is only asked once Ctrl is down.
export const BY_KEY =
  Object.fromEntries(TOOLS.filter(t => t.key).map(t => [t.key, t]))


// ...and what the LEFT BUTTON does, which is a mode and not a command: picking
// one changes what a drag IS rather than doing anything (see
// docs/Mouse_Input.md, Tools).  Its place in this list is the digit that picks
// it, so the label carries the number and the key needs no table of its own.
//
// Only the roll itself reads the mode: the ruler still zooms, the keys still
// audition, the lane still writes values, and every modifier means what it
// means everywhere -- middle pans, right removes, Alt ignores the snap.
export const MODES = [
  {id: 'point', name: 'Pointer', cursor: 'default', icon: 'mouse-pointer',
    hint: 'drag selects, double-click writes a note'},
  {id: 'time',  name: 'Time',    cursor: 'col-resize', icon: 'arrows-h',
    hint: 'drag a span of time across every pitch'},
  {id: 'draw',  name: 'Draw',    cursor: 'crosshair', icon: 'pencil',
    hint: 'click writes a note, drag either way sizes it'},
  {id: 'erase', name: 'Erase',   cursor: 'cell', icon: 'eraser',
    hint: 'click deletes, drag sweeps'},
  {id: 'cut',   name: 'Cut',     cursor: 'col-resize', icon: 'scissors',
    hint: 'click splits at the snap, Alt where the pointer is'},
]


// The same five on an AUTOMATION lane, where the material is CLIPS.  Same
// digits, same glyphs, same verbs -- what changes is only what they are aimed
// at, so nothing about the roll has to be learned twice (Joseph, 2026-09-19).
//
// `time` has no meaning on a lane of clips and is not dropped for it: the
// digit that picks a tool is its PLACE in the list, so leaving a hole would
// move every tool after it and the two editors would answer different keys.
// It selects across lanes instead, which is what a time range is here.
export const CLIP_MODES = [
  {id: 'point', name: 'Pointer', cursor: 'default', icon: 'mouse-pointer',
    hint: 'drag selects, double-click writes a clip'},
  {id: 'time',  name: 'Time',    cursor: 'col-resize', icon: 'arrows-h',
    hint: 'drag a span of time across every lane'},
  {id: 'draw',  name: 'Draw',    cursor: 'crosshair', icon: 'pencil',
    hint: 'click writes a clip'},
  {id: 'erase', name: 'Erase',   cursor: 'cell', icon: 'eraser',
    hint: 'click deletes the clip under it'},
  {id: 'cut',   name: 'Cut',     cursor: 'col-resize', icon: 'scissors',
    hint: 'click splits a clip at the snap, Alt where the pointer is'},
]


// The expression lanes the strip under the roll offers, in the order it offers
// them: what each is called, its glyph, and what a note that has never been
// given one rests at.  `chance` is 1 -- a note plays unless you say otherwise
// -- and everything else is 0 but velocity.
export const LANES = [
  {id: '',       name: 'None',      icon: 'ban'},
  {id: 'vel',    name: 'Vel',       icon: 'signal',         def: 0.8},
  {id: 'pres',   name: 'Press',     icon: 'hand-pointer-o', def: 0},
  {id: 'glide',  name: 'Glide',     icon: 'line-chart',     def: 0},
  {id: 'chance', name: 'Chance',    icon: 'random',         def: 1},
  {id: 'range',  name: 'Vel range', icon: 'arrows-v',       def: 0},
]

export const LANE_DEF = Object.fromEntries(LANES.map(l => [l.id, l.def ?? 0]))


// A list of {id, name, icon} as the tables a Select wants (see
// components/Select.vue).  Two of these sit on the roll's bar and the play
// mode's is a third, so the four lines are written once.
export const selTables = (list, hint) => ({
  choices: list.map(m => m.id),
  labels:  Object.fromEntries(list.map(m => [m.id, m.name])),
  icons:   Object.fromEntries(list.map(m => [m.id, m.icon])),
  hints:   hint && Object.fromEntries(list.map((m, i) => [m.id, hint(m, i)])),
})


// The tool dropdown, where a mode's PLACE in the list is the digit that picks
// it -- stated here and nowhere else
export const MODE_SEL = selTables(MODES, (m, i) => i + 1)
export const CLIP_SEL = selTables(CLIP_MODES, (m, i) => i + 1)


// What the pointer does in the WAVE editor.  Here rather than in that file for
// the same reason every other tool list is: one statement of the glyph, the
// name and the digit that picks it, and one dropdown drawn from it (see
// components/WaveEditor.vue).
export const WAVE_MODES = [
  {id: 'pointer', name: 'Pointer', icon: 'mouse-pointer',
    hint: 'move a region by its header, drag its edges, click to select'},
  // Marking a stretch of time out is a TOOL and not the thing the pointer does
  // when it is doing nothing else: it has its own set of commands, and while it
  // is in hand a drag cannot also mean "move that region" (Joseph, 2026-09-22).
  {id: 'range',   name: 'Select',  icon: 'i-cursor',
    hint: 'drag out a stretch of time, then act on it from the toolbar'},
  {id: 'cut',     name: 'Cut',     icon: 'scissors',
    hint: 'click splits a region where the pointer is, Alt off the snap'},
  {id: 'fade',    name: 'Fade',    icon: 'sort-amount-asc',
    hint: 'drag an end for its length, a middle to bend it'},
  {id: 'gain',    name: 'Gain',    icon: 'arrows-v',
    hint: 'drag the wave up or down'},
  {id: 'pitch',   name: 'Pitch',   icon: 'music',
    hint: 'drag up or down to shift it'},
  {id: 'stretch', name: 'Stretch', icon: 'arrows-h',
    hint: 'drag an edge to stretch it, the middle to slide the audio under it'},
]


// What the pointer IS in each of them, which is three answers and not a
// boolean: a VALUE tool takes the whole drag for its own parameter, RANGE marks
// a stretch of time out, and the rest leave the drag to the regions themselves.
// Stated here so the view and the editor cannot disagree about it.
export const WAVE_VALUE = new Set(['gain', 'pitch', 'stretch'])
export const WAVE_GRIP  = new Set(['', 'pointer', 'stretch'])

export const WAVE_SEL = selTables(WAVE_MODES, (m, i) => i + 1)
export const LANE_SEL = selTables(LANES)
