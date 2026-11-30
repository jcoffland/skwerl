// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The compound a wire was drawn INSIDE: the path its two ends share.  `''` at
// the top, `'v'` for a wire between two of `v`'s own components.
//
// It is what keeps a compound's own wiring apart from a wire onto its face.
// Both resolve to the same leaf input -- the patch drew `v.freq`, the compound
// drew `v/lfo -> v/k.freq` -- and one port takes one source, so without a level
// the second would displace the first.  With one, a port takes one source PER
// LEVEL and the levels compose where the port is read (see
// AudioComponent.connect, BufferEngine._fold).
//
// A component's own level is the path of whatever encloses it, so an ordinary
// wire between two ordinary components comes out at `''` -- which is what every
// non-compound patch depends on.
export const levelOf = id => id.slice(0, Math.max(0, id.lastIndexOf('/')))
