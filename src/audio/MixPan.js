// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import MixPan, {GAIN} from '../algo/MixPan.js'
import {stripsFor}    from '../engine/grow.js'
import {cellH}        from '../engine/layout.js'
import {PORT_PX, PORT_TOP, PORT_EDGE} from '../engine/portConfig.js'

// Audio channels into one, each with its own gain, pan, mute and solo.  It
// starts as one strip and a spare input, and wiring the spare reveals the next
// -- see engine/grow.js for how, and components/makeRoom.js for what happens to
// whatever is in the way.
//
// This is the Console without the master: the same summing, the same strip, the
// same file (see audio/Console.js, which extends the same algo).  It replaced
// Gain Pan and Mix Pan 4, which were this at a fixed one channel and a fixed
// four (see engine/upgrade.js) -- a strip is CREATED when it is counted, so a
// mixer costs the channels it has rather than all 32 of them.

const STRIPS = 32


// How strip `i` is drawn.  `#` is the strip index and the strip is one cell
// tall, so every place on it steps a whole cell (see engine/faces.js, stripEl).
const STRIP_UI = [{
  // At the top of its own row, as the first port of any component is, so
  // which port feeds which channel is never in doubt.  In px like every other
  // port, so the row is converted: the box is `n` cells tall, one per channel.
  //
  // Past the count it is the SPARE, whose row does not exist yet, so it waits
  // at the bottom of the last one -- visible, and where the channel it would
  // add is about to appear.  Drawn on its own row it would be a cell below the
  // box, where the component clips it.
  ui: 'port', input: 'audio#', spare: true, units: 'px', l: PORT_EDGE,
  t: (i, n) => i < n ? PORT_TOP + i * cellH(n)
    : n * cellH(n) - PORT_TOP - PORT_PX,

}, {
  ui: 'knob', input: 'gain#', marker: 0, l: 0, t: i => i, h: 0.75,

}, {
  ui: 'knob', input: 'pan#', l: 1, t: i => i, h: 0.75,

}, {
  ui: 'button', input: 'enable#', icon: 'Volume',
  l: 0.95, t: i => i + 0.15, h: 0.25, w: 0.25,

}, {
  ui: 'button', input: 'solo#', label: 'S',
  l: 0.9, t: i => i + 0.55, h: 0.25, w: 0.25,
}]


export default class MixPanComp extends MixPan(STRIPS) {
  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      mix:  true,       // a mono input is added once (VoicePool.voiceMap)
      // How many channels there are, which is what decides the port set (see
      // engine/strips.js).  How big a channel IS, and which wire reveals the
      // next, are layout and live on the face below.
      grow: {count: 'strips', max: STRIPS},
      data: {strips: 1},

      // One channel per strip: `#` is the index, so `audio#` is `audio0`,
      // `audio1`, ... up to the count (see engine/strips.js).  `audio0` is
      // declared again to say what only IT does -- a disabled mixer passes its
      // first channel through, as the first operand of a Math is.
      inputs: {
        'audio#':  {type: 'audio'},
        audio0:    {bypass: 'audio'},
        'gain#':   {...GAIN},
        'pan#':    {type: 'signal', min: -1, max: 1, default: 0,
          format: 'percent'},
        'enable#': {type: 'scalar', default: 1},
        'solo#':   {type: 'scalar', default: 0},
      },

      outputs: {audio: {type: 'audio'}},

      // Its layout stays here rather than in a file: a channel's place is a
      // function of the index, which data cannot hold (see engine/faces.js).
      face: {
        name:   'Mix Pan',
        cat:    'mix',
        width:  2,
        height: 1,      // one channel; `grow` keeps this in step
        grow:   {port: 'audio', y: 1, noun: 'channel'},
        ui:     STRIP_UI,
      },
    }
  }


  // How many channels there are to mix: the count, and the spare whose ports
  // exist so it can be wired (see grow.js, stripsFor).  An unwired one is
  // skipped as it is summed, so the spare costs nothing.
  onEdit(config) {this.strips = stripsFor(config)}
}
