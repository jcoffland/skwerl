// The song timeline, shared by the transport bar and the Automation editor.
//
// Everything here works in the song's own unit -- beats when its end is set in
// bars, seconds when it is set in time.  That is what the transport counts and
// what a seek is given in, so nothing has to convert to talk to the engine.
// The other unit is derived at the tempo running now: exact while it holds, an
// estimate once the graph owns it, the same caveat a length in bars carries
// everywhere else (see renderSong.estimateFrames).
//
// A `view` is {timed, bpm, beats, start, end}: which unit, the tempo, beats per
// bar, and the range on show.

// Bars a song with no end shows at a time; it has no scale of its own, so the
// window pages as the head passes its edge.
export const WINDOW_BARS = 32

// What something spanning the whole song spans when the song has no end.  There
// is nothing to measure against, so the number itself means little -- what
// matters is that the DSP, the face and the editor all use the same one, and so
// agree on where a lane's 0 and 1 are.  In the song's own unit, as everything
// here is.
export const NO_END = 128

// Beats in a bar, from the project's time signature
export const barBeats = timeSig => parseInt(timeSig) || 4

export const unitsPerBeat = v => v.timed ? 60 / v.bpm : 1
export const unitsPerBar  = v => v.beats * unitsPerBeat(v)

export const secondsAt = (v, pos) => v.timed ? pos : pos * 60 / v.bpm
export const beatAt    = (v, pos) => v.timed ? pos * v.bpm / 60 : pos
export const spanOf    = v => v.end - v.start

// Position <-> x within a plot of width `w`
export const xOf  = (v, pos, w) => (pos - v.start) / spanOf(v) * w
export const posOf = (v, x, w) => v.start + x / w * spanOf(v)

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Nearest bar.  Callers pass the raw position through instead when Shift is
// held, which is how snap is dropped everywhere else (see the Curve editor).
export const snapPos = (v, pos) => {
  const q = unitsPerBar(v)
  return Math.round(pos / q) * q
}


// m:ss.mmm
export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)

  return `${m}:${(sec - m * 60).toFixed(3).padStart(6, '0')}`
}


// bar.beat, both counted from 1 as every sequencer shows them
export function fmtBar(v, pos) {
  const beats = Math.max(0, beatAt(v, pos))
  const bar   = Math.floor(beats / v.beats)

  return `${bar + 1}.${Math.floor(beats - bar * v.beats) + 1}`
}


// What the ruler can fit: labels every `step` bars -- the smallest power of two
// that keeps them `minPx` apart -- plus bar and beat lines while those are far
// enough apart to read as lines rather than as fill.
export function ticks(v, w, minPx = 46) {
  const bar = unitsPerBar(v) / spanOf(v) * w      // px per bar
  let step  = 1
  while (bar * step < minPx) step *= 2

  return {step, bars: 8 <= bar, beats: 8 <= bar / v.beats}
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
