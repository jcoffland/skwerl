// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {freezing, fxOf, readOf, stretchOf, framesOf, playSecs} from './sampleDoc.js'
import {renderParams} from '../algo/sampleParams.js'
import SampleWindow from '../algo/SampleWindow.js'
import {SHARED}     from '../algo/SampleBuffer.js'
import SampleSource from './SampleSource.js'

// A region RENDERED, because it asks for something the audio thread cannot do.
//
// A stretch done by resampling is a step through the file and a gain is a
// multiply, so both happen where the sample is read.  A vocoder is an FFT per
// frame and a pitch shift that holds its length is a vocoder however the
// stretch is done -- those are rendered once, here, on the main thread, and
// what a player reads for that region is the result (see sampleDoc.needsFreeze,
// engine/SampleSource.js).
//
// What comes out is the region at its FINAL LENGTH, so a reader maps document
// time onto it one for one.  Only the resynthesis is baked in: the gain, the
// fades, the phase and the reverse stay where they were, at read time, so
// moving any of them costs nothing and a render is not thrown away (see
// sampleDoc.freezeKey).
//
// Keyed and cached, because the same region is rendered again on every fetch
// of the same document -- and a vocoder over a few seconds is not something to
// do twice for nothing.
//
// Capped rather than pruned to the document being fetched: every holder shares
// this, so throwing away what is not in THIS document would be one Sampler
// deleting another's renders and each of them doing the work again on the next
// command.  Oldest out, which for a knob being dragged is exactly the values it
// has already passed through.
const held = new Map()      // key -> window descriptor
const KEEP = 16


// Every frozen region of `doc`, as {key: descriptor}, from the file's channels.
// Anything the cache already has costs nothing.
export function freezeDoc(doc, chans, rate) {
  const want = freezing(doc)
  if (!want.length) return null

  const out = {}

  for (const {key, r} of want) {
    let desc = held.get(key)

    if (!desc) {
      desc = render(r, chans, rate)
      if (desc) held.set(key, desc)
    }

    if (!desc) continue

    // Touched, so what is in use is what survives the cap
    held.delete(key)
    held.set(key, desc)
    out[key] = desc
  }

  while (KEEP < held.size) held.delete(held.keys().next().value)

  return Object.keys(out).length ? out : null
}


// One region, through the same renderer the whole clip used to go through, so
// a stretch sounds the same as it always did (see sampleParams.renderParams)
function render(r, chans, rate) {
  const from = Math.max(0, framesOf(r.from, rate))
  const to   = Math.min(chans[0]?.length ?? 0, framesOf(r.to, rate))
  if (to <= from) return null

  const fx  = fxOf(r.fx)
  const cut = chans.map(ch => ch.slice(from, to))
  const out = renderParams(cut, rate, {stretch: fx.stretch, pitch: fx.pitch,
    algo: fx.algo})

  // Shared, so handing one to a worker is not a copy of it (see DocFeed)
  return SampleWindow.of(out, SHARED)
}


// How long that render came out, in frames.  The renderer decides -- a vocoder
// hands back what its hop count produced, which is near enough what was asked
// for and not exactly it, and a reader has to map onto what is there rather
// than onto what was asked for.
//
// AUDIO, so seconds: what was read times what the stretch made of it.  `lenOf`
// is the same number in BARS and the tempo has no business here.
export const frozenLen = (desc, r, rate) =>
  desc?.length || framesOf(readOf(r) * stretchOf(r), rate)


export const forgetFrozen = () => held.clear()


// One time round of a document's loop, RENDERED: what a lane plays each time it
// comes round, as audio -- which is what a Bounce writes (see
// LanesEditor.bounceClip).  Read through the same source the DSP reads a clip
// through, with its vocoder regions rendered as they are for playback, so the
// file is the clip and not a second opinion of it.
//
// `spb` is the tempo, because the loop's length is bars: at another tempo it is
// another amount of audio, which is the one thing a render has to be told.
export function renderLoop(doc, chans, rate, spb) {
  const len = Math.max(1, Math.round(playSecs(doc, spb) * rate))
  const src = new SampleSource(doc, new SampleWindow(SampleWindow.of(chans)),
    rate, freezeDoc(doc, chans, rate))
  const out = Array.from({length: _CHS_}, () => new Float32Array(len))

  src.read(out, len)

  return out.slice(0, chans.length)
}
