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
  {label: '⇥', name: 'Legato',    key: 'l', fn: 'legato',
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
