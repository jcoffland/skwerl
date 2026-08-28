// One help file, split into what it says about each element.
//
// The file opens with what the component itself is, then a section per element:
//
//   ## input.audio
//   The audio to tune.
//
// A heading only starts a section when it names an element and says nothing
// else on the line, so `## Why this warbles` inside the prose is prose.  The
// opening text is the empty key, which is the ref a component itself answers to
// (see engine/helpRef.js).
//
// Kept apart from the loader so it can be read outside a browser: test/help.js
// checks every section against the component it claims to document.

const SECTION = /^##[ \t]+((?:input|output|state)\.[\w#-]+)[ \t]*$/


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
