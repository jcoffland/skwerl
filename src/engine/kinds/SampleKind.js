import SampleWindow from '../../algo/SampleWindow.js'
import {sourceFor}  from '../SampleSource.js'
import {ClipKind}   from './ClipKind.js'

// A sample: a REFERENCE to a file, plus how to play it.  The audio itself is
// never in the clip -- the worker's copy is fetched and written on as
// `_window`, exactly as a Sampler's is (see audio/Lanes.mediaBags,
// engine/MediaResolve.js), and the UI draws the library's own envelope of the
// same file (see ui/kinds/sample/SampleUI.clipArt).
//
// Basic playback: a rate, a gain and an optional loop.  No grain train and no
// stretch -- those are Sampler's, and a clip that needs them is a Sampler wired
// to a note lane.
export class SampleKind extends ClipKind {
  static kind    = 'sample'
  static key     = 'src'
  static out     = 'audio'
  static media   = 'sample'
  static takes   = ['sample', 'recording']
  static label   = 'Sample'
  static canChop = false
  static canBounce = true

  static blank() {return {src: null, rate: 1, gain: 1, loop: false}}


  // ...and its content length is its DOCUMENT's loop, which is already in bars
  // and is the only musical number a sample document has (see sampleDoc's
  // header).  Nothing is stored on the clip and nothing keeps anything in step:
  // setting the loop in the editor IS setting how often the lane repeats.
  //
  // A `bars` left on an older clip is ignored rather than read, so a stale one
  // cannot come back and win.
  static contentBars(clip) {return 0 < clip?.play?.bars ? clip.play.bars : 0}

  // No `units`.  That is how a clip's own `off`/`span` are turned into an
  // editor's units and back, and a sample clip has neither: its loop is its
  // document's, and the wave editor is already showing that document (see
  // clips.regionOf, ui/kinds/sample/SampleClipEditor.loopRange).


  // How much BAR a stretch of audio covers at a given tempo.  Used to decide
  // how long one time round of a NEW clip should be -- the file, once -- and
  // for nothing after that: from then on the loop is the document's and moving
  // it is the only thing that changes it (see contentBars, Lanes.settleBags).
  //
  // The one place this arithmetic is written, so the block a drop makes and the
  // loop the settle writes cannot disagree about it (see
  // SampleUI.barsOf, which asks).
  static barsOfAudio(frames, {rate = 48000, bpm = 120, beats = 4} = {}) {
    const secs = frames / (0 < rate ? rate : 48000)

    return secs * (bpm / 60) / (0 < beats ? beats : 4)
  }


  // --- how it sounds ---------------------------------------------------------
  // A file the main thread decoded and handed over.  One with nothing in it
  // yet is kept out: the fetch lands as an edit, and until it does there is
  // nothing to read (see audio/Lanes.mediaBags).
  static ready(clip) {return !!clip._window?.length}

  // Each in a SampleWindow, which is what a Sampler plays out of -- so a clip
  // is READ by exactly the code a Sampler reads by, cubic Lagrange and all,
  // rather than by a second interpolator written here (see
  // algo/SampleWindow.js, audio/Sampler.js).
  //
  // Built per clip and per edit, which costs nothing: a window WRAPS the memory
  // it was handed rather than copying it, so two clips on one file share the
  // audio and an edit to a clip's gain rebuilds a header (see
  // algo/SampleWindow.of).
  //
  // ...and read through the clip's own DOCUMENT, which says which stretches of
  // that file to play and what is done to each.  A clip that says nothing a
  // window does not reads the window itself (see engine/SampleSource.js).
  static prepare(clip, {rate}) {
    return {src: sourceFor(clip, new SampleWindow(clip._window), rate,
      clip._frozen)}
  }

  static lane() {return {buf: new Float32Array(8)}}

  // An audio buffer is [voice][channel][sample].  Clearing it is per CHANNEL:
  // `out[vo].fill(0)` replaces the channel arrays themselves with zeroes and
  // destroys the port (Joseph, 2026-09-20 -- and the first version of this did
  // exactly that, behind a test that modelled the wrong shape).
  static begin(out) {
    for (let vo = 0; vo < out.length; vo++)
      for (let ch = 0; ch < out[vo].length; ch++) out[vo][ch].fill(0)
  }


  // HOW FAR THROUGH one time round this sample is, in bars, and then in frames
  // of audio at the tempo THIS SAMPLE is being played at.
  //
  // This is the only place the two units meet, and it is here rather than
  // anywhere it could be cached because the tempo is a signal: it can move
  // inside a block, and a source built against one tempo plays every other at
  // the wrong length.  One was cached, and every tempo but 120 came out wrong
  // (Joseph, 2026-09-23).
  //
  // `at` is the clip's own reckoning -- the lane trim, the repeat, and how far
  // in the playhead is -- as 0..1 of one time round, so a trimmed clip and a
  // repeating one come through the same arithmetic as a curve does (see
  // clips.phaseOf, clips.barsOf).  Past the end of the audio it reads as
  // silence, which is what a loop longer than its audio should sound like (see
  // SampleSource).
  //
  // Read straight: no rate and no level of its own.  What a sample plays and
  // how loud it is are the DOCUMENT's, one region at a time, and a clip-wide
  // pair of knobs was a second way to set `stretch` and `gain` (see
  // engine/sampleDoc.FX, and audio/Sampler.js for the component that has pitch
  // and grains too).
  static play(e, at, out, s, st, c) {
    const src = e.prep.src
    const buf = st.buf
    const spb = c.beats / (c.bpm[s] / 60)

    src.sampleAll(at * e.bars * spb * c.rate, buf)

    // ...and out to every channel the PORT has, from the ones the FILE has.
    // `sampleAll` writes as many as the window holds and no more, so a mono
    // clip left `buf[1]` untouched -- and `buf` was one scratch array for every
    // lane, so what stayed there was the last stereo clip's right channel.
    // One lane's audio came out of another's, which is the cross-talk Joseph
    // heard (2026-09-21); with nothing else playing the same clip was simply
    // silent on the right.
    //
    // Fanned rather than zero-filled: a mono file is CENTRED, which is what it
    // means, and what the Sampler does by holding its window at the port's
    // width (see audio/Sampler._load).  Held at the file's here, so a mono
    // sample costs half the memory.
    const nch = src.chans

    for (let vo = 0; vo < out.length; vo++)
      for (let ch = 0; ch < out[vo].length; ch++)
        out[vo][ch][s] = buf[ch < nch ? ch : nch - 1]
  }
}
