// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import MixPan, {GAIN, flat} from '../algo/MixPan.js'
import {smooth}     from '../algo/util.js'
import {hold}       from '../algo/meter.js'
import {stripsFor}  from '../engine/grow.js'
import {PORT_TOP, PORT_PITCH, PORT_EDGE} from '../engine/portConfig.js'

// A mixing console: one strip per source, each a fader over its own meter, with
// pan, mute, solo and a name.  It starts as one strip and a spare input, and
// wiring the spare reveals the next -- see engine/grow.js for how, and
// components/makeRoom.js for what happens to whatever is in the way.
//
// A strip is CREATED when it is counted, plus one spare whose audio port is the
// reach for the next (see engine/strips.js), so a console costs the channels it
// has rather than all 32 of them.
//
// The summing is MixPan's, unchanged, so a console mixes exactly as the Mix Pan
// it grew out of does -- what is added is the master the whole sum leaves
// through.  A strip's meter reads what it sends into that sum, which is only
// ever a sample at a time, so the mixer fills it as it mixes: see the `meter`
// flag in MixPan.

const STRIPS = 32

// Face geometry, in cells of the strip's own column
const TOP    = 0.05   // above the fader
const FADER  = 3.1    // ...and how tall it is
const PAN    = 0.85
const BUTTON = 0.4


// How strip `i` is drawn.  `#` is the strip index; its port steps 12px down the
// left edge while the strip itself steps a whole cell across, so the two
// pitches are per element rather than one for the component (see
// engine/faces.js, stripEl).
const STRIP_UI = [{
  // The audio port reveals the next strip, so it is the spare.  Down the left
  // edge in px, as every other component's are; the rest of the strip is in
  // cells of its own column, which is what lets a strip keep its layout as the
  // box grows.
  ui: 'port', input: 'audio#', spare: true,
  units: 'px', l: PORT_EDGE, t: i => PORT_TOP + i * PORT_PITCH,

}, {
  ui: 'meter', state: 'level#',
  l: i => i + 0.15, t: TOP, w: 0.7, h: FADER,

}, {
  // Over its meter, so the fader reads against what it is riding
  ui: 'fader', input: 'gain#', marker: 0,
  l: i => i + 0.15, t: TOP, w: 0.7, h: FADER,

}, {
  ui: 'knob', input: 'pan#',
  l: i => i + 0.1, t: TOP + FADER + 0.05, w: 0.8, h: PAN,

}, {
  ui: 'button', input: 'enable#', icon: 'Volume',
  l: i => i + 0.04, t: TOP + FADER + PAN + 0.1, w: 0.45, h: BUTTON,

}, {
  ui: 'button', input: 'solo#', label: 'S',
  l: i => i + 0.51, t: TOP + FADER + PAN + 0.1, w: 0.45, h: BUTTON,

}, {
  // Typed in the panel; the face only shows it (see ui/TextCtrl.vue)
  state: 'label', ui: 'text', data: 'labels', index: i => i, readonly: true,
  placeholder: i => `${i + 1}`,
  l: i => i + 0.04, t: TOP + FADER + PAN + BUTTON + 0.15, w: 0.92, h: 0.4,
}]


export default class Console extends MixPan(STRIPS) {
  constructor(ctx) {
    super(ctx, true)   // the strips' meters are the mixer's own, post fader

    // The master's goes after them, so all of them are laid out as the Meter
    // component's own state is (see Meter.js) and the same view draws each with
    // nothing added to it
    this.levels.push(new Float32Array(_CHS_))
    this.bytes  = this.levels.map(l => new Uint8Array(l.buffer))
    this.master = new Float32Array(ctx.voices.length)   // its smoothed gain
    this.masterBlk = new Float32Array(_CHS_)   // its level for this block
  }


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      mix:  true,        // a mono strip is added once (VoicePool.voiceMap)
      // How many channels there are, which is what decides the port set (see
      // engine/strips.js).  How wide a channel IS, and which wire reveals the
      // next, are layout and live on the face below.
      // A channel is held by its wire alone: unwired, it goes, and its fader,
      // pan, buttons and name go with it (see engine/strips.js).
      grow: {count: 'strips', max: STRIPS, hold: 'wires'},
      data: {strips: 1, labels: []},
      // The master's fader, and one channel per strip: `#` is the strip index,
      // so `audio#` is `audio0`, `audio1`, ... up to the count (see
      // engine/strips.js)
      inputs: {
        gain:      {...GAIN},
        'audio#':  {type: 'audio'},
        'gain#':   {...GAIN},
        'pan#':    {type: 'signal', min: -1, max: 1, default: 0,
          format: 'percent'},
        'enable#': {type: 'scalar', default: 1},
        'solo#':   {type: 'scalar', default: 0},
      },

      outputs: {audio: {type: 'audio'}},
      // The master's meter, and what a channel's name field is called -- one
      // name for every channel, since they are the same thing repeated and
      // which one a field shows is its `data` path's business (see the strip
      // below).  The meters are the other way round: each is its own live
      // signal from the worker, so each needs an address of its own.
      state:   {level: {}, label: {}, 'level#': {}},

      // Its layout stays here rather than in a file: a strip's place is a
      // function of the index, which data cannot hold (see engine/faces.js).
      face: {
        name:   'Console',
        cat:    'mix',
        width:  2,      // a strip and the master; `grow` keeps this in step
        height: 5,
        grow:   {port: 'audio', x: 1, base: 1, noun: 'channel'},

      // The master.  It is not a strip, so it is shown whatever the count is,
      // and every offset is from the RIGHT edge rather than the left: that way
      // it sits past the last channel at any count, with no geometry to keep up
      // to date.  `grow.base` is the cell it occupies.
        ui: [{
        ui: 'panel', color: 'rgba(120, 150, 210, 0.13)',
        border: 'rgba(150, 180, 240, 0.25)',
        r: 0.02, t: 0, b: 0, w: 0.96,

      }, {
        ui: 'meter', state: 'level',
        r: 0.15, t: TOP, w: 0.7, h: FADER,

      }, {
        ui: 'fader', input: 'gain', marker: 0,
        r: 0.15, t: TOP, w: 0.7, h: FADER,

      }, {
        ui: 'label', text: 'MAIN', align: 'center', fontSize: '8pt',
        r: 0.04, t: TOP + FADER + PAN + BUTTON + 0.15, w: 0.92, h: 0.4,

        }, ...STRIP_UI],
      },
    }
  }


  // The config.data arrays holding one entry per strip (see engine/strips.js)
  static get stripLists() {
    return [{at: ['labels'], blank: () => ''}]
  }


  // How many strips there are to mix and to meter: the count, and the spare
  // whose ports exist so it can be wired (see grow.js, stripsFor)
  onEdit(config) {this.strips = stripsFor(config)}


  update(config, ctx) {
    for (let i = 0; i < this.strips; i++)
      ctx.update(config.state[`level${i}`]._index, this.bytes[i])

    ctx.update(config.state.level._index, this.bytes[STRIPS])
  }


  process(inputs, outputs, ctx) {
    super.process(inputs, outputs, ctx)

    const scale = 1 / Math.sqrt(ctx.voices.length)

    // The master trims the sum on its way out, smoothed as every gain here is
    // (see MixPan), and its meter reads what actually leaves
    const master = this.levels[STRIPS]
    const blk    = this.masterBlk
    blk.fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const audio = outputs.audio[vo]
      const gain  = inputs.gain[vo]
      let held    = this.master[vo]
      const sums  = [0, 0]
      const gain0 = this.dbLUT.get(gain[0])

      // Settled and held, as a strip's is (see MixPan): one gain all block
      if (flat(gain) && smooth(held, gain0) === gain0) {
        held = gain0

        for (let ch = 0; ch < _CHS_; ch++) {
          const a = audio[ch]
          for (let s = 0; s < _BLOCK_; s++) {
            const v = a[s] *= held
            sums[ch] += v * v
          }
        }

      } else for (let s = 0; s < _BLOCK_; s++) {
        held = smooth(held, this.dbLUT.get(gain[s]))

        for (let ch = 0; ch < _CHS_; ch++) {
          const v = audio[ch][s] *= held
          sums[ch] += v * v
        }
      }

      this.master[vo] = held

      for (let ch = 0; ch < _CHS_; ch++)
        blk[ch] += Math.sqrt(sums[ch] / _BLOCK_) * scale
    }

    // Released like every strip's, so the two still read alike
    for (let ch = 0; ch < _CHS_; ch++)
      master[ch] = hold(master[ch], blk[ch])
  }
}
