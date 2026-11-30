// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A file holding several things -- wavetables, sample documents, PM-6 and NES
// presets, sequences -- has one shape (Joseph, 2026-11-07):
//
//   {<tag>: <version>, items: [...]}
//
// and is always a set, even of one.  The tag says which format and which
// version of it; `items` says what is in it.  A reference into another file is
// `{name, src, item?}`, `item` its index there; audio carried inline is
// `audio: {ext, data}`, base64.  Each format's reader still takes its older
// single forms, which are its own (see docs/Banks_Dialog.md).

export const setOf = (tag, version, items) => ({[tag]: version, items})

export const setFile = (tag, version, items, indent = 2) =>
  JSON.stringify(setOf(tag, version, items), null, indent) + '\n'


// A file's items: its list, or what `single` makes of an older file of one
export const itemsIn = (file, single) =>
  Array.isArray(file?.items) ? file.items : single(file)


// ...each with a name: where it has none, the file's -- numbered, where there
// are several
export const named = (items, stem) => items.map((it, i) => ({...it,
  name: it?.name || (items.length == 1 ? stem : `${stem} ${i + 1}`)}))
