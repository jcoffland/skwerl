// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What travels down the ring between the worker reading a clip off disk and
// the worklet playing it (see PagedFeed, SamplePreview).
//
// Blocks, not a stream of samples, and each one says what it is: which run of
// the transport made it, how many frames it holds, where in the clip it starts
// and whether it is the last.  That header is what makes a seek free of races
// -- nothing is drained and nothing is acknowledged, the run number is bumped
// and whatever is already in the ring belongs to a run that is over, so the
// worklet drops it as it comes past.  It is also where the playhead comes
// from: the block says where it is, so no counter has to be kept in step
// across three threads.

// Frames per block.  43ms at 48k: long enough that the per-block work is
// nothing, short enough that the tail of a run that has been abandoned is not
// something you can hear.
export const BLOCK = 2048

// gen, frames, pos, end
export const HEAD = 4

export const blockLen = channels => HEAD + BLOCK * channels

// How much of the ring is audio.  A second and a bit at 48k stereo: deep
// enough that a slow read is absorbed rather than heard.
export const RING = 1 << 17
