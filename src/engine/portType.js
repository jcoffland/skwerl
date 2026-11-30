// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a port actually is, as against what it declared.
//
// An `auto` port takes the type of whatever it is wired to, which is not known
// until the graph is (see AudioGraph.resolveTypes).  The resolution lands in
// `_type`, and everything that switches on a port's type reads it through here
// -- allocation, the transfers, the debug checks, the domain analysis.  Every
// other port answers with what it declared, so this costs one `??` and never
// lies about a port that was never auto.
export const portType = cfg => cfg._type ?? cfg.type
