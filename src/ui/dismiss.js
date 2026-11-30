// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// How anything transient goes away: a menu, a popup, a picker.
//
// One implementation, because there were five and they disagreed.  Two of them
// swallowed the press that dismissed them and three let it through, so closing
// a context menu did nothing else while closing the hamburger also clicked
// whatever was behind it -- and Escape closed some and not others (see
// docs/Mouse_Input.md).
//
// The rule: a press outside closes it and is CONSUMED.  Getting rid of
// something is a whole gesture; it does not also pick the next thing, because
// the press that dismisses is aimed at the popup, not at what happens to be
// under it.

// Install the listeners.  `inside(target)` says whether a node belongs to the
// thing being dismissed; `close()` puts it away.  Answers the teardown.
export function dismissOn(inside, close) {
  // The press: capture, so this is told before anything it is covering
  const onDown = e => {
    if (inside(e.target)) return
    eat(e)
    close()
    // ...and the click that follows the press, which is a separate event and
    // would otherwise land on whatever the popup was covering.  One shot: the
    // listener is gone whether or not a click arrives.
    const onClick = ev => {
      eat(ev)
      document.removeEventListener('click', onClick, true)
    }
    document.addEventListener('click', onClick, true)
    setTimeout(() => document.removeEventListener('click', onClick, true), 0)
  }

  const onKey = e => {
    if (e.key != 'Escape') return
    eat(e)
    close()
  }

  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('contextmenu', onDown, true)
  document.addEventListener('keydown', onKey, true)

  return () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('contextmenu', onDown, true)
    document.removeEventListener('keydown', onKey, true)
  }
}


const eat = e => {
  e.preventDefault()
  e.stopPropagation()
}
