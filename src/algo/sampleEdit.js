// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FastResample     from './FastResample.js'
import STFTStretch      from './STFTStretch.js'
import PYIN             from './PYIN.js'
import {nextPowerOf2}   from './util.js'

// What the editor's buttons do, as ops a SampleBuffer can apply.  Pure: given a
// document and a range these hand back the op, so the same call is testable
// without a canvas and undoable without a special case.
//
// A region op that cannot be worked out backwards (a fade, a reverse, a
// resample) produces the samples it wants and lets the splice carry the old
// ones away.  One that can (gain) says so in a number -- see SampleBuffer.

const clampRange = (doc, at, len) => {
  const start = Math.max(0, Math.min(Math.round(at), doc.length))
  return [start, Math.max(0, Math.min(Math.round(len), doc.length - start))]
}


// Per channel, over a range, into new arrays
const mapRegion = (doc, at, len, fn) =>
  doc.chans.map(ch => fn(ch.subarray(at, at + len)))


export const deleteOp = (at, len) => ({op: 'splice', at, del: len, audio: null})
export const insertOp = (at, audio) => ({op: 'splice', at, del: 0, audio})

export const replaceOp = (at, len, audio) =>
  ({op: 'splice', at, del: len, audio})

export const gainOp = (at, len, db) => ({op: 'gain', at, len, db})

// Upside down: every sample negated, which is a phase flip.  Nothing about how
// it sounds on its own changes -- what changes is how it sits against anything
// it is summed with, which is what it is for.
export const invertOp = (at, len) => ({op: 'invert', at, len})


export function silenceOp(doc, at, len) {
  [at, len] = clampRange(doc, at, len)
  return replaceOp(at, len, doc.chans.map(() => new Float32Array(len)))
}


export function reverseOp(doc, at, len) {
  [at, len] = clampRange(doc, at, len)
  return replaceOp(at, len, mapRegion(doc, at, len, part => part.slice()
    .reverse()))
}


// `dir` is 'in' or 'out'; `shape` is the exponent -- 1 is a straight line, 2
// the equal-power-ish curve a fade usually wants
export function fadeOp(doc, at, len, dir, shape = 2) {
  [at, len] = clampRange(doc, at, len)

  return replaceOp(at, len, mapRegion(doc, at, len, part => {
    const out = part.slice()

    for (let i = 0; i < out.length; i++) {
      const t = out.length < 2 ? 1 : i / (out.length - 1)
      out[i] *= Math.pow(dir == 'out' ? 1 - t : t, shape)
    }

    return out
  }))
}


// Keep [at, at + len) and drop what is either side.  The tail goes first, so
// the head's indexes are still the ones measured here.
export function trimOps(doc, at, len) {
  [at, len] = clampRange(doc, at, len)
  const ops = []

  if (at + len < doc.length) ops.push(deleteOp(at + len, doc.length - at - len))
  if (at) ops.push(deleteOp(0, at))

  return ops
}


// Lift [at, at + len) out and put it back down at `to`, which is a position in
// the buffer as it stands now -- so a move to the right lands `len` earlier
// once the hole has closed
export function moveOps(doc, at, len, to) {
  [at, len] = clampRange(doc, at, len)
  const audio = doc.slice(at, len)
  const dest  = Math.max(0, Math.min(Math.round(to), doc.length))

  return [deleteOp(at, len),
    insertOp(at < dest ? Math.max(at, dest - len) : dest, audio)]
}


// --- Replaying --------------------------------------------------------------
// A stored edit is a DESCRIPTION and not the samples it produced: `fade 100
// long at 4800`, not the 100 samples that came out.  That is what lets a
// component carry its edits in a project -- they are a few bytes of JSON, they
// undo through the ordinary command system, and the audio they were made from
// is never copied into the file twice.
//
// The cost is that they only mean anything against the buffer they were made
// against, so they are replayed in order, from the base, every time (see
// MediaResolve).  Paste is the one edit not on this list: it carries audio from
// somewhere else, and there is nothing to recompute it from.
export function compile(doc, e) {
  switch (e.op) {
  case 'delete':    return deleteOp(e.at, e.len)
  case 'silence':   return silenceOp(doc, e.at, e.len)
  case 'reverse':   return reverseOp(doc, e.at, e.len)
  case 'fade':      return fadeOp(doc, e.at, e.len, e.dir, e.shape)
  case 'gain':      return gainOp(e.at, e.len, e.db)
  case 'invert':    return invertOp(e.at, e.len)
  case 'normalize': return normalizeOp(doc, e.at, e.len, e.db)
  case 'trim':      return trimOps(doc, e.at, e.len)
  case 'resample':  return resampleOp(doc, e.at, e.len, e.ratio)
  case 'stretch':   return stretchOp(doc, e.at, e.len, e.ratio, e.opts)
  case 'pitch':     return pitchOp(doc, e.at, e.len, e.semis, e.opts)
  }

  throw new Error(`Unknown edit: ${e.op}`)
}


// Straight onto the document, leaving no undo entries: this is how the buffer
// is arrived at, not something done to it
export function replay(doc, edits) {
  for (const e of edits ?? [])
    for (const op of [compile(doc, e)].flat())
      if (op) doc.apply(op)

  return doc
}


// --- Measuring --------------------------------------------------------------
export function peakRMS(doc, at = 0, len = doc.length) {
  [at, len] = clampRange(doc, at, len)
  let peak = 0
  let sum  = 0

  for (const ch of doc.chans)
    for (let i = at; i < at + len; i++) {
      const v = ch[i]
      if (peak < Math.abs(v)) peak = Math.abs(v)
      sum += v * v
    }

  const n = len * doc.channels

  return {peak, rms: n ? Math.sqrt(sum / n) : 0}
}


export const dbOf = level => level <= 1e-7 ? -Infinity : 20 * Math.log10(level)


// The gain that puts the loudest sample in the range at `targetDb`.  Silence
// has no level to bring up, so it stays where it is.
export function normalizeOp(doc, at, len, targetDb = -0.3) {
  [at, len] = clampRange(doc, at, len)
  const {peak} = peakRMS(doc, at, len)
  if (!peak) return null

  return gainOp(at, len, targetDb - dbOf(peak))
}


// --- Rate -------------------------------------------------------------------
// Resample a range by `ratio` -- length times ratio, pitch divided by it.  The
// region is copied into a masked buffer padded with silence, so the reads that
// run off either end read silence rather than wrapping into the far side.
export function resampleRegion(chans, len, ratio) {
  const out  = Math.max(1, Math.round(len * ratio))
  const size = nextPowerOf2(Math.max(16, len + 8))
  const rs   = new FastResample(size)
  const pad  = new Float32Array(size)
  const step = len / out

  return chans.map(part => {
    pad.fill(0)
    pad.set(part.subarray(0, len))

    const dst = new Float32Array(out)
    for (let i = 0; i < out; i++) dst[i] = rs.lagrange6(pad, i * step)

    return dst
  })
}


export function resampleOp(doc, at, len, ratio) {
  [at, len] = clampRange(doc, at, len)
  if (!len || ratio <= 0) return null

  return replaceOp(at, len,
    resampleRegion(doc.chans.map(ch => ch.subarray(at, at + len)), len, ratio))
}


// --- Stretch ----------------------------------------------------------------
// Phase-vocoder time stretch: the length moves and the pitch does not.
//
// STFTStretch is built to be fed a frame at a time from a live block, so the
// two things an offline run has to get right are its ends.  The head is padded
// with a window of silence because the overlap-add divides by the window energy
// that has landed so far -- with one frame in, that is w²/w on a window opening
// from zero, which is a spike where the clip is supposed to start.  Priming on
// silence builds the same sum out of nothing.  The tail is padded for the same
// reason at the other end, and the output is cut back to length.
//
// The synthesis hop has to be a whole number of samples, so a ratio that is not
// a clean multiple of it is carried frame to frame as a fraction rather than
// rounded every time -- rounding each hop drifts the length by up to a hop per
// frame, which over a bar is audible as the wrong tempo.
//
// `ipl` and not `pvdr`: measured against a 440Hz tone the damped-rotation
// vocoder comes back 1.2% sharp at every ratio and every overlap, which is a
// fifth of a semitone -- see test/samplebuffer.js.  A stretch that moves the pitch
// is not a stretch.
// Where the clip lands in the ring, and it is not simply `size * ratio`.
//
// Two things delay it and they do not scale alike.  The head padding is input,
// so it comes out stretched -- times ratio.  The vocoder's own hold is not: a
// centred phase gradient needs the frame after the one it describes, so two
// frames are held back (see PhaseVocoderDR.framesSeen) and that delay is
// already in the ring, in output samples, whatever the ratio.
//
// Reading from the wrong place does not sound like a shift, because a clip's
// own length is still what comes out -- it sounds like a fade at one end.  Get
// it late and the tail is missing; get it early and the head is.  Measured
// against a steady tone, energy at both ends matches the middle up to about
// 1.5x; past that the vocoder's own ramp is inside the clip and both ends come
// back a little soft, which no lead or padding moves (see test/samplebuffer.js).
//
// The overlap follows the ratio for a separate reason.  The synthesis hop is
// the analysis hop times the ratio, so a big stretch walks the window further
// each frame; once it reaches the window length the overlap-add is dividing a
// single frame's contribution by its own window, which near the window's edges
// is a division by almost nothing.  Measured at 4x on a steady tone that put
// samples 35x over full scale -- the spikes, not a thinning.  Four windows deep
// at synthesis, whatever is asked for, holds the peak at 1.0.
export function stretchRegion(chans, len, ratio, opts = {}) {
  const size = opts.size ?? 2048
  const over = opts.overlap ??
    Math.max(4, 1 << Math.ceil(Math.log2(4 * Math.max(1, ratio))))
  const hopA = size / over
  // In output samples, and so not tied to the hop: the same half-window
  // whatever the overlap turned out to be
  const held = size / 2
  const want = Math.max(1, Math.round(len * ratio))
  const skip = Math.max(0, Math.round((size - held) * ratio + held))
  const need = skip + want

  return chans.map(part => {
    const st  = new STFTStretch(size, opts.vocoder ?? 'ipl', opts.win ?? 'hann')
    // Padded at both ends: the head so the overlap-add builds its window sum
    // on silence rather than on the first sample, the tail so there are frames
    // left to push the real ones out through the hold
    const src = new Float32Array(size + len + size + held + size)
    const out = new Float32Array(need + size)
    const buf = new Float32Array(size)
    let owed  = 0                             // the fraction not yet emitted
    let at    = 0

    src.set(part.subarray(0, len), size)
    st.ola.output.consume(st.ola.output.fill)  // drop the reset's own priming

    const last = src.length - size

    for (let pos = 0; pos <= last && at < need; pos += hopA) {
      const exact = hopA * ratio + owed
      const hopS  = Math.max(1, Math.round(exact))
      owed        = exact - hopS

      buf.set(src.subarray(pos, pos + size))
      st.start(buf, hopA, hopS)
      while (st.next());

      at += st.ola.output.read(out.subarray(at), hopS)
    }

    return out.slice(skip, need)
  })
}


export function stretchOp(doc, at, len, ratio, opts) {
  [at, len] = clampRange(doc, at, len)
  if (!len || ratio <= 0) return null

  return replaceOp(at, len, stretchRegion(
    doc.chans.map(ch => ch.subarray(at, at + len)), len, ratio, opts))
}


// --- Pitch ------------------------------------------------------------------
// Pitch without length: stretch by the interval, then play that back at the
// interval, which puts the length back where it started
export function pitchRegion(chans, len, semis, opts) {
  const factor = Math.pow(2, semis / 12)
  const wide   = stretchRegion(chans, len, factor, opts)

  return resampleRegion(wide, wide[0].length, 1 / factor)
}


export function pitchOp(doc, at, len, semis, opts) {
  [at, len] = clampRange(doc, at, len)
  if (!len || !semis) return null

  return replaceOp(at, len, pitchRegion(
    doc.chans.map(ch => ch.subarray(at, at + len)), len, semis, opts))
}



// What note the range is, as a MIDI number, or null where pYIN finds no pitch
// worth naming.  Mono-summed: a sample is one note however it was recorded.
//
// pYIN's Viterbi pass already refuses the octave jumps a bare YIN frame falls
// into, so what is left to do is throw away the frames it called silent and
// take the MEDIAN of the rest.  A mean is dragged off by the attack, which on
// anything plucked or struck is not the pitch of the note.
export function rootKey(doc, at = 0, len = doc.length, opts = {}) {
  [at, len] = clampRange(doc, at, len)

  const yin  = new PYIN(doc.rate, opts.min ?? 40, opts.max ?? 1500)
  const size = yin.fft.size
  if (len < size * 2) return null

  const mono = new Float32Array(len)
  for (const ch of doc.chans)
    for (let i = 0; i < len; i++) mono[i] += ch[at + i] / doc.channels

  // A frame the analysis can read is a whole FFT, so the last hop that fits is
  // the last one worth handing it
  const hop   = Math.max(1, size >> 1)
  const path  = yin.analyze(mono.subarray(0, len - len % hop), hop)
  const heard = [...path].filter(hz => 0 < hz && isFinite(hz))
    .map(hz => 69 + 12 * Math.log2(hz / 440))

  if (!heard.length) return null
  heard.sort((a, b) => a - b)

  const note  = heard[heard.length >> 1]
  const round = Math.round(note)

  return {note: round, cents: Math.round((note - round) * 100),
    frames: heard.length, of: path.length}
}
