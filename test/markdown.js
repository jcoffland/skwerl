// The Markdown renderer: what a comment box relies on (line breaks kept as
// written) and what source-embedded help relies on (the code's indentation is
// not part of the text, and prose wrapped to fit its source flows).  Both read
// the same string, so one of them regressing is invisible until it is rendered.
//
//   node test/markdown.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, WORK} from './harness.js'

await installGlobals()

const {renderMarkdown} = await import(join(WORK, 'algo/markdown.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const is = (name, got, want) => check(name, got === want,
  got === want ? '' : `\n    got  ${got}\n    want ${want}`)


console.log('\nMarkdown: a paragraph, hard and soft')
{
  const src = 'one\ntwo'
  is('hard keeps the break', renderMarkdown(src), '<p>one<br>two</p>')
  is('soft wraps it', renderMarkdown(src, true), '<p>one two</p>')
  // A line is trimmed before anything looks at it, so Markdown's two-space
  // break has never reached `inline`'s rule for it.  Soft mode has no way to
  // force a break inside a paragraph; a blank line is the only one there is.
  is('two spaces do not break', renderMarkdown('one  \ntwo', true),
    '<p>one two</p>')
  is('a blank line is still a paragraph', renderMarkdown('one\n\ntwo', true),
    '<p>one</p><p>two</p>')
}


console.log('\nMarkdown: the code\'s indent is not the text\'s')
{
  // What a port's `help` looks like, written inside a config
  const help = `
      A knob.

      - one
      - two
    `

  is('dedented to one list', renderMarkdown(help, true),
    '<p>A knob.</p><ul><li>one</li><li>two</li></ul>')

  // Only the COMMON indent comes off, so what is indented past it still nests
  is('a nested list survives it',
    renderMarkdown('    - one\n      - two', true),
    '<ul><li>one</li><ul><li>two</li></ul></ul>')

  is('flush left is unchanged', renderMarkdown('- one\n- two', true),
    '<ul><li>one</li><li>two</li></ul>')
  is('all blank lines survive', renderMarkdown('\n\n'), '')
}


console.log('\nMarkdown: what the help text uses')
{
  is('bold', renderMarkdown('**20c** of it', true),
    '<p><strong>20c</strong> of it</p>')
  is('code', renderMarkdown('the `psola` mode', true),
    '<p>the <code>psola</code> mode</p>')
  is('em', renderMarkdown('a *detected* note', true),
    '<p>a <em>detected</em> note</p>')

  // Escaped up front: a project file is untrusted, and so is a library entry
  is('no raw HTML', renderMarkdown('<img src=x onerror=alert(1)>', true),
    '<p>&lt;img src=x onerror=alert(1)&gt;</p>')
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
