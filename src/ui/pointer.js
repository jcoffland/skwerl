// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a mouse gesture MEANS, in one place.
//
// A handler asks `mouseAct(e)` what the press is FOR rather than testing
// `e.button` and three modifier flags itself.  That is the whole point: every
// surface that read those flags directly decided policy locally, and the app
// ended up with right-drag meaning erase, delete, pan, context menu and
// nothing, depending on which file you were in (see docs/Mouse_Input.md).
//
// This is a vocabulary, not a framework.  It says what a gesture is called; it
// does not capture pointers, track drags or own any state -- a surface still
// runs its own drag, because what a drag DOES is the surface's business.

// The act a press begins.  One of:
//
//   'primary'   left      -- create, move, select: the surface's main verb
//   'remove'    right     -- delete an object, erase a value, or open a menu
//   'pan'       middle    -- pan the view, on any surface that scrolls or zooms
//   null                  -- a chord or a button with no meaning; ignore it
//
// `e.button` and not `e.buttons`: the former says which button caused THIS
// event, the latter which are currently down.  Testing `buttons != 1` rejects a
// left press made while another button happens to be held -- a real case with
// a tablet's barrel button, and with an emulated right-click.
export function mouseAct(e) {
  if (e.button == 0) return 'primary'
  if (e.button == 2) return 'remove'
  if (e.button == 1) return 'pan'
  return null
}


// ...and the shorthands, for a handler that only cares about one of them
export const isPrimary = e => e.button == 0
export const isRemove  = e => e.button == 2
export const isPan     = e => e.button == 1


// Ctrl (Cmd on a Mac).  Its own helper because every site that tests it has to
// remember `metaKey`, and half of them did not.
export const ctrlKey = e => e.ctrlKey || e.metaKey


// What the modifiers ask for, by the name docs/Mouse_Input.md gives it.  These
// read as the intent rather than as the key, so a handler says what it is
// doing -- `if (copies(e))` -- and the page and the code cannot drift apart
// without the name becoming a lie.

// Shift: extend a selection, or lock a drag to one axis
export const extend   = e => e.shiftKey
export const lockAxis = e => e.shiftKey

// Ctrl: toggle one item (a click), or copy (a drag).  Which of the two it is
// depends on travel, so the caller decides -- both are Ctrl.
export const toggles = e => ctrlKey(e)
export const copies  = e => ctrlKey(e)

// Alt: ignore the snap for this gesture
export const freeform = e => e.altKey


// What a wheel event is asking for, as one of:
//
//   'scroll'  plain            -- the primary axis
//   'scrollX' shift            -- the cross axis
//   'zoom'    ctrl             -- about the pointer
//   'zoomY'   ctrl+shift       -- the cross axis: row height, lane height
//   'value'   alt              -- the value under the pointer (shift = fine)
//
// Alt is tested first: adjusting a value is about what is UNDER the pointer,
// and a surface that also zooms would otherwise swallow it.
export function wheelAct(e) {
  if (e.altKey)   return 'value'
  if (ctrlKey(e)) return e.shiftKey ? 'zoomY' : 'zoom'
  return e.shiftKey ? 'scrollX' : 'scroll'
}


// Whether a wheel adjusting a value should do it finely
export const fine = e => e.shiftKey


// How far a wheel event asks to go, in pixels, positive DOWN.  `deltaY` is in
// lines or pages depending on `deltaMode`, so a raw reading moves by wildly
// different amounts on different hardware.
//
// Here rather than in each editor: four files carried an identical private
// copy of this, which is three chances for them to drift.
export const wheelPx = e =>
  e.deltaMode ? e.deltaY * (e.deltaMode == 1 ? LINE : PAGE) : e.deltaY


// One wheel notch, in those pixels: what a surface scales its own step by
export const NOTCH = 100

const LINE = 33.33
const PAGE = 400


// A wheel over a menu is the menu's: it scrolls the list where the list has
// more to show that way, and otherwise nothing -- never what is behind it,
// which went on scrolling under a menu that stayed where it was, nor anyone
// listening further up (a lane view's zoom).  `el` is what scrolls.
export function keepWheel(e, el) {
  e.stopPropagation()
  const room = e.deltaY < 0 ? 0 < el.scrollTop
    : el.scrollTop + el.clientHeight < el.scrollHeight
  if (!room || e.deltaX) e.preventDefault()
}
