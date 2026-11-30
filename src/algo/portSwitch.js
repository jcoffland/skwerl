// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {PORT_PX, PORT_TOP, PORT_PITCH, PORT_EDGE} from '../engine/portConfig.js'
import {GRID_SIZE, CHROME} from '../engine/layout.js'

// What every port switch is made of: a column of dots at a fixed pitch with a
// lamp beside each and the fade knob in the middle of the first block, the gate
// the two-way ones are driven by, how long they take to cross, and how a port
// of unresolved shape is read.
//
// Four components wear this face -- Input Select, Output Select, Input Switch
// and Output Switch -- and they differ only in what a slot is worth and what
// says it.  All four place them in px, the column every other component's
// ports are in (see portConfig.PORT_PITCH), and a selector GROWS a block at a
// time as its ports fill one (see stackGrow).


// The column in px, where the dot's size is the one the renderer uses.  The
// lamps sit close to their edge so the knob fits between the two columns.
export const PX_STACK = {units: 'px', top: PORT_TOP, pitch: PORT_PITCH,
  dot: PORT_PX, lamp: 7, edge: -PORT_EDGE, inset: 2, knob: 32}

// How a selector's box grows, in cells.  A box `h` tall has `h * GRID_SIZE`
// less the chrome to draw in, so a pitch per port and a base holding the
// `fixed` ports above the spare and the spare's own dot add a block only when
// the spare would hang off the bottom.
export const stackGrow = fixed => ({y: PORT_PITCH / GRID_SIZE,
  base: (PORT_TOP + fixed * PORT_PITCH + PORT_PX + CHROME.h) / GRID_SIZE})


// The two element builders for a geometry.  `k` is the slot down the column;
// `extra` is whatever the caller has to say about that dot alone.
//
// On a SELECTOR a slot belongs to a strip, so `k` and the lamp's index are
// functions of the strip index and the face carries them through unevaluated
// (see engine/faces.js, stripEl).
export function portStack({units, top, pitch, dot, lamp, edge, inset, knob}) {
  const near = side => side == 'input' ? 'l' : 'r'

  // The slot's offset, which follows whichever `k` is: a number, or a strip's
  const at = (k, of) => typeof k == 'function' ? (i, n) => of(k(i, n)) : of(k)

  return {
    // A port's dot, at the top of its own slot
    dot: (side, name, k, extra) => ({
      ui: 'port', [side]: name, units,
      [near(side)]: -edge,
      t: at(k, v => top + v * pitch), ...extra,
    }),

    // ...and its lamp, just inside the edge beside it and centred on it: lit
    // while that port is the one the switch is on (see ui/PortLED.vue)
    led: (side, index, k) => ({
      ui: 'led', state: 'sel', index, units,
      [near(side)]: inset,
      t: at(k, v => top + v * pitch + (dot - lamp) / 2), w: lamp, h: lamp,
    }),

    // The fade knob, centred in a one block box.  A wire dropped on it
    // modulates it, so it needs no dot of its own.
    knob: () => ({
      ui: 'knob', input: 'fade', noLabel: true, units,
      l: (GRID_SIZE - CHROME.w - knob) / 2,
      t: (GRID_SIZE - CHROME.h - knob) / 2, w: knob, h: knob,
    }),
  }
}


// The gate the two-way switches are driven by: a LEVEL, not an edge.  0 is the
// first path and anything above it the second, so there is no state to carry
// and no order to arrive in -- unlike the selectors, which step a round robin
// (see algo/PortSelect.js).
//
// A fresh object per call: a port config is written on -- its resolved type,
// its value -- so two components sharing one would share those too.
export const gatePort = () =>
  ({type: 'signal', label: 'Gate', note: 'gate', min: 0, max: 1, default: 0})


// How long a switch takes to cross from one port to the next, 0 a cut -- what
// every switch was before it could fade (see PortFade).  In ms, where a `log`
// knob is geometric down to a millisecond (see formatters/MsFormat.js).
export const fadePort = () => ({type: 'scalar', label: 'Fade', scale: 'log',
  min: 0, max: 5000, default: 0, format: 'ms'})


// Which path a sample is on
export const pathAt = g => 0 < g ? 1 : 0


// One sample of a port, whatever shape it resolved to: a channel of an audio
// pair, a signal's own sample, or a scalar's one value -- which is read into
// every channel, so a mono source through a stereo switch arrives centred
// rather than left-only.
//
// A switch's inputs resolve one by one, so it may hold a mix of shapes and has
// to read each as it finds it (see AudioComponent, AutoBuffer).
export const sample = (buf, ch, s) => typeof buf == 'number' ? buf
  : Array.isArray(buf) ? buf[ch][s] : buf[s]
