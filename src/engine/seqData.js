import {beatsFor, DIVISIONS} from './MusicalTime.js'

// What a step sequence is: a Beat Seq's pattern and a seq clip's content alike,
// one shape for both (see docs/BeatSeq_Clips.md).
//
//   {steps: 16, div: '1/16', vels: [], lens: []}
//
// `steps` and `div` are its loop: `steps` steps of `div` each, repeating.
// `vels` are 0-1, 0 a rest; `lens` are 0-1 of a step, default 1 -- held right
// up to the next onset.  Values past `steps` are kept, so shrinking a pattern
// and growing it again loses nothing.

export const BLANK_SEQ = () => ({steps: 16, div: '1/16', vels: [], lens: []})

export const MAX_STEPS = 1024

// The value arrays a sequence carries, and how each is drawn.  Velocity comes
// first, so it is what gates the rest: a step with no velocity is a rest, and a
// rest has no length.
export const SEQ_MODES = [
  {key: 'vels', label: 'Velocity', default: 0,
    color: '#4a9eff', cap: '#cfe6ff'},
  {key: 'lens', label: 'Length',   default: 1,
    color: '#4ad07a', cap: '#d2f0dd'},
]


// Beats a step.  A division this build does not know is a 16th, which is what
// a Beat Seq played with none at all.
export const stepBeats = seq => beatsFor(seq?.div) ?? 0.25

// ...and the loop, in beats
export const loopBeats = seq => Math.max(1, seq?.steps | 0) * stepBeats(seq)


// The division nearest a step of `beats`, for a step length that was never one
// of them.  Nearest by RATIO: a 16th is as far from a 32nd as from an 8th.
export function nearestDiv(beats) {
  const far = div => Math.abs(Math.log(beatsFor(div) / beats))

  return 0 < beats ? DIVISIONS.reduce((a, b) => far(b) < far(a) ? b : a)
    : '1/16'
}


const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// A value array read from a file: anything unreadable falls back to the default
const cleanVals = (a, def) => (Array.isArray(a) ? a : [])
  .map(v => Number.isFinite(+v) ? clamp(+v, 0, 1) : def)


// A `.skwerl-seq` file's sequences, each one whole and safe to play.  A file
// written before a sequence carried its own step size has one for the whole
// file, and one with neither was a 16th.
export function seqsOf(file) {
  const div = beatsFor(file?.div) ? file.div : '1/16'

  // ...or one bare sequence, which is what a file of one used to be
  const list = Array.isArray(file?.patterns) ? file.patterns
    : 0 < file?.steps ? [file] : []

  return list.map(p => ({
    steps: clamp(Math.round(+p?.steps || 1), 1, MAX_STEPS),
    div:   beatsFor(p?.div) ? p.div : div,
    vels:  cleanVals(p?.vels, 0),
    lens:  cleanVals(p?.lens, 1),
  }))
}
