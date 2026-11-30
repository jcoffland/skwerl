// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One help file, split into what it says about each element.
//
// The file opens with what the component itself is, then a section per element:
//
//   ## input.audio
//   The audio to tune.
//
// A heading only starts a section when it names one thing and says nothing else
// on the line, so `## Why this warbles` inside the prose is prose.  The opening
// text is the empty key, which is the ref the file's subject itself answers to
// (see engine/helpRef.js).
//
// A name is `<kind>.<name>`: `input`, `output` and `state` for a component's
// elements, and whatever a part of the UI calls its own -- `tool.snap`,
// `item.save-project`, `tab.palette` (see help/vHelp.js).  A kind is not
// checked against a list here: what kinds exist is decided by whoever declares
// the refs, and a section naming nothing is caught against them (test/help.js).
//
// Kept apart from the loader so it can be read outside a browser: test/help.js
// checks every section against the thing it claims to document.

const SECTION = /^##[ \t]+([a-z]+\.[\w#-]+)[ \t]*$/


export function parseHelp(src) {
  const out = {}
  let key   = ''
  let lines = []

  const end = () => {
    const text = lines.join('\n').trim()
    if (text) out[key] = text
    lines = []
  }

  for (const line of String(src).split('\n')) {
    const m = SECTION.exec(line)
    if (!m) {lines.push(line); continue}
    end()
    key = m[1]
  }

  end()
  return out
}
