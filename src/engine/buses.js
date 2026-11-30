// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The two buses a component drives by writing them, rather than by being wired
// to anything: a Groove Out's offset and a BPM Out's tempo.  Both are read by
// the transport, which runs before the graph, so the writer and the reader
// never meet -- the component just fills a buffer that outlives it.
//
// That is the whole problem.  Nothing tells the engine a Groove Out has stopped
// running: cutting its `phase` wire, disabling it and deleting it all end the
// same way, with the component simply absent from the plan and the quarter beat
// it last wrote still shifting every song-locked sequencer in the patch.  Only
// a page reload cleared it.  A BPM Out is the same shape, and worse for being
// invisible -- the title bar shows the effective tempo, so a project quietly
// adopts the tempo of a component that is no longer in it and saves it.
//
// So a writer HOLDS its bus, one block at a time, and the block after the last
// one anybody held it is where it goes back.  That is off the claim rather than
// off a plan version because an unrelated edit recompiles too, and a groove
// that blinked to zero for a block on every edit would be worse than the bug.
//
// Shared with test/lib/harness.js, which keeps its own transport loop: this is the
// kind of rule that a second copy gets wrong later.
export function releaseBuses(ctx, bpm) {
  const back = ctx.bpmWas && !ctx.bpmHeld

  if (ctx.grooveWas && !ctx.grooveHeld) ctx.grooveOut.fill(0)
  if (back) ctx.bpmOut.fill(bpm)

  ctx.grooveWas  = ctx.grooveHeld
  ctx.bpmWas     = ctx.bpmHeld
  ctx.grooveHeld = ctx.bpmHeld = false

  return back            // the caller re-reports the tempo it went back to
}
