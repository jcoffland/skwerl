// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Minimal Markdown to HTML, for comment boxes on the patch.  Hand rolled to
// stay dependency free and, more to the point, safe: a project file is
// untrusted input, so the source is escaped up front and no raw HTML is ever
// passed through.  Covers headings, emphasis, code, links, lists, quotes,
// tables and rules -- the subset a note on a patch needs.

const escapeHTML = s => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')


// Only schemes that can't execute; anything else renders as plain text
const safeURL = url => /^(https?:\/\/|mailto:|#)/i.test(url) ? url : null


// Inline spans, applied to already-escaped text.  Code first, and its content
// is held out of the later passes so `**x**` inside backticks stays literal.
// The NUL delimited placeholder can't collide with the text itself.
const inline = text => {
  const code = []
  text = text.replace(/`([^`]+)`/g, (_, c) =>
    `\x00${code.push(`<code>${c}</code>`) - 1}\x00`)

  text = text
    .replace(/!?\[([^\]]*)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const href = safeURL(url)
      return href ? `<a href="${href}" target="_blank" rel="noopener">` +
        `${label || href}</a>` : m
    })
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g,     '<strong>$1</strong>')
    .replace(/__([^_]+)__/g,         '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g,         '<em>$1</em>')
    .replace(/(^|\s)_([^_]+)_/g,     '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g,         '<del>$1</del>')
    .replace(/ {2}$/, '<br>')

  return text.replace(/\x00(\d+)\x00/g, (_, i) => code[i])
}


// Markdown written inside source carries the indentation of the code holding
// it, which is the code's and not the text's -- so the COMMON indent comes off
// (a port's `help`, see AutoTune).  Blank lines don't count towards it, and
// what is indented past it keeps the difference, so a nested list still nests.
const dedent = lines => {
  let min = Infinity

  for (const line of lines)
    if (line.trim()) min = Math.min(min, line.length - line.trimStart().length)

  return min && isFinite(min) ? lines.map(line => line.slice(min)) : lines
}


// Table cells, with the outer pipes optional
const cells = row =>
  row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())


// A delimiter row is all dashes; leading and trailing colons set the alignment
const isDelim = line => line.includes('|') &&
  cells(line).every(c => /^:?-+:?$/.test(c))

const ALIGN = {':-': 'left', ':-:': 'center', '-:': 'right'}


// Block structure.  Lists nest by indent (2 spaces per level); a run of plain
// lines is one paragraph, its line breaks kept so the text reads as written.
// Plain lines right after a list item continue that item, as a paragraph's do.
//
// `soft` wraps that run instead, which is Markdown's own rule and what prose
// wants: a paragraph wrapped to fit the SOURCE should not come out broken at
// the same places in a box of another width (see Inspector's help).  A break
// inside one is then a blank line's job -- trailing spaces are trimmed off a
// line before anything looks at them, in either mode.
export const renderMarkdown = (src, soft = false) => {
  const lines = dedent(escapeHTML(src ?? '').split('\n'))
  const out   = []
  const lists = []                    // open list tags, outermost first
  let para    = []
  let item    = null                  // the open list item's lines
  const join  = lines => lines.join(soft ? ' ' : '<br>')

  const closeItem = () => {
    if (item) out.push(`<li>${join(item)}</li>`)
    item = null
  }

  const closeLists = (depth = 0) => {
    closeItem()
    while (depth < lists.length) out.push(`</${lists.pop()}>`)
  }

  const closePara = () => {
    if (!para.length) return
    out.push(`<p>${join(para)}</p>`)
    para = []
  }

  const endBlock = () => {closePara(); closeLists()}

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Fenced code: raw until the closing fence (or the end)
    const fence = line.match(/^\s*```(\S*)/)
    if (fence) {
      endBlock()
      const body = []
      while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i])
      const cls = fence[1] ? ` class="lang-${fence[1]}"` : ''
      out.push(`<pre><code${cls}>${body.join('\n')}</code></pre>`)
      continue
    }

    if (!line.trim()) {endBlock(); continue}

    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      endBlock()
      out.push('<hr>')
      continue
    }

    let m
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      endBlock()
      out.push(`<h${m[1].length}>${inline(m[2].trim())}</h${m[1].length}>`)
      continue
    }

    // Tables: a header row, a delimiter row that sets the column alignment,
    // then body rows up to the first line without a pipe.  A header and
    // delimiter that disagree on the column count is not a table.
    if (line.includes('|') && isDelim(lines[i + 1] ?? '')) {
      const head = cells(line)
      const spec = cells(lines[i + 1])

      if (head.length == spec.length) {
        endBlock()

        const cell = (tag, text, j) => {
          const align = ALIGN[spec[j].replace(/-+/g, '-')]
          return `<${tag}${align ? ` style="text-align:${align}"` : ''}>` +
            `${inline(text)}</${tag}>`
        }

        const row = (tag, vals) => '<tr>' +
          head.map((_, j) => cell(tag, vals[j] ?? '', j)).join('') + '</tr>'

        out.push(`<table><thead>${row('th', head)}</thead><tbody>`)

        i++                                 // the delimiter row
        while (++i < lines.length && lines[i].includes('|'))
          out.push(row('td', cells(lines[i])))
        i--                                 // the line that ended the table

        out.push('</tbody></table>')
        continue
      }
    }

    if ((m = line.match(/^\s*&gt;\s?(.*)$/))) {
      endBlock()
      out.push(`<blockquote>${inline(m[1])}</blockquote>`)
      continue
    }

    if ((m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      closePara()
      const depth = (m[1].length >> 1) + 1
      const tag   = /\d/.test(m[2]) ? 'ol' : 'ul'

      closeLists(depth)
      // Same depth but a different kind starts a new list
      if (lists.length == depth && lists[depth - 1] != tag) closeLists(depth - 1)
      while (lists.length < depth) {
        lists.push(tag)
        out.push(`<${tag}>`)
      }

      item = [inline(m[3])]
      continue
    }

    if (item) {item.push(inline(line.trim())); continue}

    closeLists()
    para.push(inline(line.trim()))
  }

  endBlock()

  return out.join('')
}
