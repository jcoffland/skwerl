// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Which help file a part of the UI answers out of, and how a ref into it is
// built.  A component's own refs are worked out from its config, which is a
// different question with its own file (see engine/helpRef.js).
//
// Pure, and separate from the directive that uses it: what a view publishes on
// a toolbar carries a `key` that becomes a ref, and a Node test of that
// registry must not drag the browser in behind it (see ui/panelTools.js).


// Its own name, so nothing is written down twice -- and `helpArea` where one
// area spans several components: the roll editor, the roll and the lanes
// inside it are one thing to explain.
export const helpArea = inst =>
  inst?.$options.helpArea ?? inst?.$options.name


// A ref as written: relative to the area, or absolute where it names its own
// file.  A component type or a library reference is absolute by nature -- both
// carry the colon.
export const uiRef = (area, key) =>
  key.includes(':') ? key : `ui/${area}:${key}`
