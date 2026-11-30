// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The help panel: whether it is open, how wide it is, and what the pointer is
// over.
//
// What the pointer is over is a question only the DOM can answer, so the DOM is
// where the answer is kept: an element declares where its help lives (see
// vHelp.js) and the nearest ANCESTOR that declares one answers for everything
// inside it.  A toolbar explains its own buttons, a component explains the gaps
// between its knobs, and neither needs anything said per item -- which is what
// keeps a declaration to one per area, and what makes the coarse answer the
// default rather than a fallback nobody wired.
//
// One listener on the document rather than a handler per element: `mouseover`
// bubbles where `mouseenter` does not, so `closest` from its target is the
// whole lookup.  It runs whether the panel is open or not, which is what lets
// F1 open onto whatever the pointer is already over.
//
// What it finds STAYS there rather than clearing on the way out -- reading
// about something means moving the pointer off it, and a panel that emptied as
// you left could not be read at all.  `follow` turns the pointer off
// altogether, for reading about something the pointer would have to travel
// through the rest of the UI to reach.

import {reactive}  from 'vue'
import {splitRef}  from '../engine/helpRef.js'


// How wide it opens, as a share of the editing area -- the bottom panel's
// arrangement, for the same reason: the divider between the two owns the size,
// and a fraction is what survives the window being resized (see
// components/panelState.js).
export const DEFAULT = 0.22

// Where the panel opens onto before anything has been hovered: the app's own
// overview, which is a front door rather than an empty box
export const HOME = [{ref: 'ui/App:'}]

// node -> {chain, label}, for an element whose candidates are worked out rather
// than written down: a face element's are resolved by the compound hoist, and
// the nearest of them may be TEXT and not a ref at all (see uiElement.elHelp).
// Keyed by the node and weak, so nothing has to be taken back out of it.
const chains = new WeakMap


// What to call the thing, where the DOM did not say: the name out of the ref --
// `tool.snap` is "snap", `input.gain` is "gain" -- else the area's own name.
const labelOf = ref => {
  if (!ref) return ''
  const {who, key} = splitRef(ref)
  return (key.split('.')[1] ?? who.split('/').pop() ?? '').replace(/-/g, ' ')
}


const num = (key, dflt) => {
  const v = parseFloat(localStorage.getItem(key))
  return isFinite(v) ? v : dflt
}


const store = reactive({
  // Open on a fresh install: help nobody knows is there is help nobody reads
  frac: num('helpFrac', DEFAULT),
  mid:  num('helpMid',  DEFAULT),

  // Whether the pointer drives it.  Off, it holds still and the search box is
  // what moves it -- which is the only way to read about something the pointer
  // would have to travel through the rest of the UI to reach (see HelpPanel).
  follow: localStorage.getItem('helpFollow') != '0',

  chain: HOME,     // candidates for what the pointer is over, nearest first
  label: '',       // ...and what to call it


  // Collapsed IS closed: the panel holds nothing -- what it says is worked out
  // from the ref it was given -- so there is nothing to keep it mounted for
  get open() {return 0 < this.frac},


  // Dragging the grip moves the middle stop with it, so the arrows are then
  // between where it was left and the two ends (see panelState.setFrac)
  setFrac(frac, drag = false) {
    this.frac = Math.max(0, Math.min(1, frac))
    localStorage.setItem('helpFrac', this.frac)
    if (drag) this.setMid(this.frac)
  },


  setMid(mid) {
    this.mid = Math.max(0.08, Math.min(0.9, mid))
    localStorage.setItem('helpMid', this.mid)
  },


  // One stop per press, in either direction: collapsed, where the grip was
  // last left, the whole pane
  up()   {this.setFrac(this.frac < this.mid ? this.mid : 1)},
  down() {this.setFrac(this.mid < this.frac ? this.mid : 0)},


  reset() {
    this.setMid(DEFAULT)
    this.setFrac(DEFAULT)
  },


  // F1: away, or back to the width it was left at
  toggle() {this.setFrac(this.frac ? 0 : this.mid)},
  close()  {this.setFrac(0)},


  setFollow(on) {
    this.follow = !!on
    localStorage.setItem('helpFollow', on ? '1' : '0')
  },


  // The primary ref of what is on show, which is the section an author would
  // have to write.  Shown by the panel itself in dev.
  get ref() {return this.chain?.find(c => c.ref)?.ref ?? null},


  show(chain, label) {
    if (!chain?.length) return
    this.chain = chain
    this.label = label ?? labelOf(chain.find(c => c.ref)?.ref)
  },
})


// The other half of a declaration, for candidates that cannot be written in an
// attribute (see vHelp.js).  Null takes the node out of it, which is what a
// declaration turned off at runtime does.
export const setChain = (node, at) =>
  at ? chains.set(node, at) : chains.delete(node)


// What the help says for `el`: the nearest declaration at or above it.  What a
// hover asks, and what a view that draws regions of its own asks when the
// pointer leaves one of them -- `mouseover` fires once on the way into an
// element, not again as the pointer moves about inside it (see LanesEditor).
export const helpAt = el => {
  if (!store.follow) return          // it holds what it was given (see show)

  const node = el?.closest?.('[data-help]')
  if (!node) return

  const at = chains.get(node)
  if (at) return store.show(at.chain, at.label)

  // A ref written straight into the markup, which is the contract the
  // directive itself writes to
  const ref = node.dataset.help
  if (ref) store.show([{ref}], node.dataset.helpLabel)
}


const onOver = e => helpAt(e.target)


export const installHover = () =>
  document.addEventListener('mouseover', onOver, {passive: true})


export default store
