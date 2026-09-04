// The song timeline, shared by the transport bar and the Automation editor.
//
// Everything here works in the song's own unit -- beats when its end is set in
// bars, seconds when it is set in time.  That is what the transport counts and
// what a seek is given in, so nothing has to convert to talk to the engine.
// The other unit is derived at the tempo running now: exact while it holds, an
// estimate once the graph owns it, the same caveat a length in bars carries
// everywhere else (see renderSong.estimateFrames).
//
// A `view` is {timed, bpm, beats, pulses, start, end}: which unit, the tempo,
// how LONG a bar is in beats, how many pulses are COUNTED in it, and the range
// on show.  The last two differ for any signature that is not over 4 -- 6/8 is
// three beats and six pulses -- so measuring and counting take different
// fields (see MusicalTime.barBeats).

// Bars a song with no end shows at a time; it has no scale of its own, so the
// window pages as the head passes its edge.
export const WINDOW_BARS = 32

// How long a curve that has to have a length gets when the song cannot say --
// one drawn in a patch with no end (see fixLaneBars)
export const LANE_BARS = 32

// Where a bar's length and its count come from.  Re-exported so the timeline's
// callers have one import, and defined once in MusicalTime so the two cannot
// drift apart the way `sigTop` and this did.
export {barBeats, barPulses} from './MusicalTime.js'

export const unitsPerBeat = v => v.timed ? 60 / v.bpm : 1
export const unitsPerBar  = v => v.beats * unitsPerBeat(v)

export const secondsAt = (v, pos) => v.timed ? pos : pos * 60 / v.bpm
export const beatAt    = (v, pos) => v.timed ? pos * v.bpm / 60 : pos
export const spanOf    = v => v.end - v.start

// Position <-> x within a plot of width `w`
export const xOf  = (v, pos, w) => (pos - v.start) / spanOf(v) * w
export const posOf = (v, x, w) => v.start + x / w * spanOf(v)

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Nearest step, a bar unless the caller has a grid of its own -- an Automation
// editor snaps to whatever note division its bar is set to, in the song's unit.
// Callers pass the raw position through instead when Alt is held, which is how
// snap is dropped everywhere else (see the Curve editor).
export const snapPos = (v, pos, q = unitsPerBar(v)) => Math.round(pos / q) * q


// m:ss.mmm
export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)

  return `${m}:${(sec - m * 60).toFixed(3).padStart(6, '0')}`
}


// bar.beat, both counted from 1 as every sequencer shows them.  The beat is the
// signature's own pulse, not a quarter note: 7/8 counts 1 to 7, where counting
// the beats it LASTS would read 1 to 4 with a half-length last one.
export function fmtBar(v, pos) {
  const beats  = Math.max(0, beatAt(v, pos))
  const bar    = Math.floor(beats / v.beats)
  const pulses = v.pulses || v.beats

  return `${bar + 1}.${Math.floor((beats / v.beats - bar) * pulses) + 1}`
}


// What the ruler can fit: labels every `step` bars -- the smallest power of two
// that keeps them `minPx` apart -- plus bar and beat lines while those are far
// enough apart to read as lines rather than as fill.
export function ticks(v, w, minPx = 46) {
  const bar = unitsPerBar(v) / spanOf(v) * w      // px per bar
  let step  = 1
  while (bar * step < minPx) step *= 2

  // Beat lines are the counted pulses, so a bar of 6/8 gets six and not three
  return {step, bars: 8 <= bar, beats: 8 <= bar / (v.pulses || v.beats)}
}


// An Automation lane's curve is drawn over a length of its own, in bars, kept
// with the shape (see audio/Automation.js).  One drawn before they had one --
// or loaded from a file that does not say -- spanned the whole song instead, so
// that is the length its points cover and the length it is given here.  Walks
// compound internals, since an Automation can be inside one.
//
// Idempotent, and the only place a lane length appears from nowhere: everything
// after this reads what the curve itself holds.
export function fixLaneBars(components, bars) {
  for (const config of Object.values(components || {})) {
    if (config.data?.graph) fixLaneBars(config.data.graph.components, bars)
    if (config.type != 'Automation') continue

    for (const lane of config.data?.curves || [])
      if (lane?.points?.length && !(0 < lane.bars)) lane.bars = bars
  }
}


// Grow a lane's curve to `bars` without moving anything it holds.
//
// A point's `t` is a fraction of the lane's OWN length, so lengthening the lane
// and leaving the points alone stretches the shape over the new time -- which is
// what setting the length by hand deliberately does, and is the opposite of
// extending.  Each point is compensated instead:
//
//     t' = t * (oldBars / newBars)
//
// so every point stays on the bar it was drawn on and the new stretch is empty.
// Nothing is appended: sampleCurve holds the last point's value past it, so the
// extension comes out flat at whatever the lane used to end on -- which is
// exactly what it already put out there.
//
// So this cannot change the sound, only how much of the lane can be drawn on.
// That is what makes it safe to do automatically.  Growth only: shrinking to a
// shortened song would throw away whatever was drawn past the new end.
//
// Returns the new bag, or null when there is nothing to do -- a lane with no
// length of its own already follows the song.
export function extendLane(lane, bars) {
  if (!(0 < lane?.bars) || !(lane.bars < bars)) return null

  const scale = lane.bars / bars
  return {...lane, bars,
    points: (lane.points || []).map(p => ({...p, t: p.t * scale}))}
}


// The range to show for a song of `length` (0 for one with no end), with the
// head at `pos`.  A song with an end shows all of it; one without has no scale,
// so it pages through a fixed window rather than sliding under the cursor.
export function viewRange(v, pos, length) {
  if (length) return {start: 0, end: length}

  const win = WINDOW_BARS * unitsPerBar(v)
  const at  = Math.max(0, Math.floor(pos / win)) * win

  return {start: at, end: at + win}
}
